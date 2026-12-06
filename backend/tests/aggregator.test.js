import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from '../src/logger.js';
import { createReportStore } from '../src/reportStore.js';
import { createOverpassClient, normalizeOverpassElement } from '../src/sources/overpass.js';
import {
  haversineDistanceMeters,
  deduplicateStations,
  createAggregator
} from '../src/sources/aggregator.js';

const silentLogger = createLogger({ consoleOutput: false, fileOutput: false });

describe('haversineDistanceMeters', () => {
  it('computes 0 for identical coordinates and accurate distance for nearby points', () => {
    assert.equal(haversineDistanceMeters(55.7558, 37.6173, 55.7558, 37.6173), 0);
    // ~111m per 0.001 degree latitude
    const dist = haversineDistanceMeters(55.7558, 37.6173, 55.7568, 37.6173);
    assert.ok(dist >= 105 && dist <= 115, `Expected ~111m, got ${dist}`);
  });
});

describe('deduplicateStations', () => {
  it('merges nearby stations within 50m with matching names and enriches fields', () => {
    const merged = deduplicateStations([
      {
        id: 'osm:node:1',
        source: 'osm',
        name: 'АЗС Лукойл',
        lat: 55.7558,
        lon: 37.6173,
        openingHours: '24/7',
        fuels: ['diesel', 'octane_95']
      },
      {
        id: 'google:abc',
        source: 'google_places',
        name: 'Лукойл',
        lat: 55.7559, // ~11m away
        lon: 37.6173,
        address: 'ул. Тверская, 1',
        externalStatus: 'OPERATIONAL',
        fuels: ['octane_92']
      }
    ]);

    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, 'osm:node:1');
    assert.deepEqual(merged[0].sources, ['osm', 'google_places']);
    assert.equal(merged[0].externalStatus, 'OPERATIONAL');
    assert.equal(merged[0].address, 'ул. Тверская, 1');
    assert.deepEqual(merged[0].fuels, ['diesel', 'octane_92', 'octane_95']);
  });

  it('does not merge stations farther than 50m apart', () => {
    const merged = deduplicateStations([
      { id: 'osm:node:1', source: 'osm', name: 'Лукойл', lat: 55.7558, lon: 37.6173 },
      { id: 'osm:node:2', source: 'osm', name: 'Лукойл', lat: 55.7570, lon: 37.6173 } // ~133m
    ]);
    assert.equal(merged.length, 2);
  });
});

describe('Overpass client & Aggregator', () => {
  it('normalizes Overpass nodes and ways correctly', () => {
    const node = normalizeOverpassElement({
      type: 'node',
      id: 101,
      lat: 55.75,
      lon: 37.61,
      tags: {
        amenity: 'fuel',
        name: 'Газпромнефть',
        brand: 'Gazpromneft',
        opening_hours: '24/7',
        'fuel:diesel': 'yes',
        'fuel:octane_95': 'yes',
        'fuel:lpg': 'no',
        'addr:street': 'Ленинский проспект',
        'addr:housenumber': '10'
      }
    });

    assert.equal(node.id, 'osm:node:101');
    assert.equal(node.name, 'Газпромнефть');
    assert.equal(node.brand, 'Gazpromneft');
    assert.equal(node.openingHours, '24/7');
    assert.deepEqual(node.fuels, ['diesel', 'octane_95']);
    assert.equal(node.address, 'Ленинский проспект, 10');

    const way = normalizeOverpassElement({
      type: 'way',
      id: 202,
      center: { lat: 55.76, lon: 37.62 },
      tags: { amenity: 'fuel', brand: 'Shell' }
    });
    assert.equal(way.id, 'osm:way:202');
    assert.equal(way.name, 'Shell');
    assert.equal(way.lat, 55.76);
  });

  it('parses mocked Overpass response, caches it, and filters by onlyWorking & fuel', async () => {
    let fetchCalls = 0;
    const mockFetch = async () => {
      fetchCalls += 1;
      return {
        ok: true,
        json: async () => ({
          elements: [
            {
              type: 'node',
              id: 1,
              lat: 55.7558,
              lon: 37.6173,
              tags: {
                name: 'Working Station',
                opening_hours: '24/7',
                'fuel:diesel': 'yes',
                'fuel:octane_95': 'yes'
              }
            },
            {
              type: 'node',
              id: 2,
              lat: 55.7590,
              lon: 37.6173,
              tags: {
                name: 'Closed Night Station',
                opening_hours: 'Mo-Su 08:00-18:00',
                'fuel:octane_92': 'yes'
              }
            }
          ]
        })
      };
    };

    const overpassClient = createOverpassClient({ fetchFn: mockFetch, logger: silentLogger });
    const reportStore = createReportStore();
    const aggregator = createAggregator({
      overpassClient,
      externalAdapters: [],
      reportStore,
      logger: silentLogger
    });

    const nightTime = new Date('2026-12-06T23:00:00');

    // First call: all stations
    const allRes = await aggregator.findNearbyStations({
      lat: 55.7558,
      lon: 37.6173,
      radius: 5000,
      now: nightTime,
      requestLogger: silentLogger
    });
    assert.equal(fetchCalls, 1);
    assert.equal(allRes.meta.cacheHit, false);
    assert.equal(allRes.stations.length, 2);
    assert.equal(allRes.stations[0].id, 'osm:node:1');
    assert.equal(allRes.stations[0].isWorking, true);
    assert.equal(allRes.stations[1].isWorking, false);

    // Second call: cache hit + onlyWorking=true + fuel=95
    const filteredRes = await aggregator.findNearbyStations({
      lat: 55.7558,
      lon: 37.6173,
      radius: 5000,
      onlyWorking: true,
      fuel: '95',
      now: nightTime,
      requestLogger: silentLogger
    });
    assert.equal(fetchCalls, 1);
    assert.equal(filteredRes.meta.cacheHit, true);
    assert.equal(filteredRes.stations.length, 1);
    assert.equal(filteredRes.stations[0].id, 'osm:node:1');
  });

  it('falls back gracefully to empty array when Overpass fails', async () => {
    const failingClient = createOverpassClient({
      fetchFn: async () => {
        throw new Error('Network error');
      },
      logger: silentLogger
    });

    const stations = await failingClient.fetchStations({
      lat: 55.75,
      lon: 37.61,
      requestLogger: silentLogger
    });
    assert.deepEqual(stations, []);
  });
});

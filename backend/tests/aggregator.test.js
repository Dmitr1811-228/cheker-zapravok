import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from '../src/logger.js';
import { createReportStore } from '../src/reportStore.js';
import {
  SAMARA_OBLAST_BOUNDS,
  SAMARA_CITIES,
  isInsideSamaraOblast
} from '../src/samaraRegion.js';
import {
  DEFAULT_OVERPASS_MIRRORS,
  createOverpassClient,
  normalizeOverpassElement
} from '../src/sources/overpass.js';
import {
  haversineDistanceMeters,
  deduplicateStations,
  combineStationRatings,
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
              lat: 53.1959,
              lon: 50.1002,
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
              lat: 53.1990,
              lon: 50.1002,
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
      logger: silentLogger,
      disableExternalEnrichment: true
    });

    const nightTime = new Date('2026-12-06T23:00:00');

    // First call: all stations
    const allRes = await aggregator.findNearbyStations({
      lat: 53.1959,
      lon: 50.1002,
      radius: 5000,
      now: nightTime,
      requestLogger: silentLogger
    });
    assert.equal(fetchCalls, 1);
    assert.equal(allRes.meta.cacheHit, false);
    assert.equal(allRes.stations.length, 2);
    assert.equal(allRes.stations[0].id, 'osm:node:1');
    assert.equal(allRes.stations[0].isWorking, true);
    assert.equal(allRes.stations[0].rating, null);
    assert.equal(allRes.stations[0].ratingCount, 0);
    assert.equal(allRes.stations[1].isWorking, false);

    // Second call: cache hit + onlyWorking=true + fuel=95
    const filteredRes = await aggregator.findNearbyStations({
      lat: 53.1959,
      lon: 50.1002,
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
      lat: 53.1959,
      lon: 50.1002,
      requestLogger: silentLogger
    });
    assert.deepEqual(stations, []);
  });

  it('tries Russian Overpass mirror first and falls back sequentially on error/non-JSON', async () => {
    const calledUrls = [];
    const capturedHeaders = [];

    const mockFetch = async (url, init) => {
      calledUrls.push(url);
      capturedHeaders.push(init.headers);

      if (url === DEFAULT_OVERPASS_MIRRORS[0]) {
        return { ok: false, status: 503, statusText: 'Service Unavailable' };
      }
      if (url === DEFAULT_OVERPASS_MIRRORS[1]) {
        return {
          ok: true,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON');
          }
        };
      }
      return {
        ok: true,
        json: async () => ({
          elements: [
            { type: 'node', id: 77, lat: 53.2, lon: 50.1, tags: { name: 'Татнефть' } }
          ]
        })
      };
    };

    const client = createOverpassClient({ fetchFn: mockFetch, logger: silentLogger });
    const stations = await client.fetchStations({ lat: 53.2, lon: 50.1, requestLogger: silentLogger });

    assert.deepEqual(calledUrls, DEFAULT_OVERPASS_MIRRORS);
    assert.equal(capturedHeaders[0]['User-Agent'], 'SamaraFuelChecker/1.0');
    assert.equal(capturedHeaders[0].Accept, 'application/json');
    assert.equal(stations.length, 1);
    assert.equal(stations[0].name, 'Татнефть');
  });

  it('filters out stations outside Samara Oblast bounds in aggregator', async () => {
    const mockOverpass = createOverpassClient({
      logger: silentLogger,
      fetchFn: async () => ({
        ok: true,
        json: async () => ({
          elements: [
            { type: 'node', id: 1, lat: 53.1959, lon: 50.1002, tags: { name: 'Самара АЗС' } },
            { type: 'node', id: 2, lat: 55.7558, lon: 37.6173, tags: { name: 'Москва АЗС' } }
          ]
        })
      })
    });

    const aggregator = createAggregator({
      overpassClient: mockOverpass,
      externalAdapters: [],
      reportStore: createReportStore(),
      logger: silentLogger,
      disableExternalEnrichment: true
    });

    const res = await aggregator.findNearbyStations({
      lat: 53.1959,
      lon: 50.1002,
      radius: 5000,
      requestLogger: silentLogger
    });

    assert.equal(res.stations.length, 1);
    assert.equal(res.stations[0].name, 'Самара АЗС');
    assert.ok(res.stations[0].yandexMapsUrl.startsWith('https://yandex.ru/maps/?ll=50.1002,53.1959'));
    assert.ok(res.stations[0].twoGisUrl.startsWith('https://2gis.ru/search/'));
  });

  it('keeps stations without OSM fuel tags as fuelUnverified when fuelFilter is set and sorts verified first', async () => {
    const mockOverpass = createOverpassClient({
      logger: silentLogger,
      fetchFn: async () => ({
        ok: true,
        json: async () => ({
          elements: [
            {
              type: 'node',
              id: 1,
              lat: 53.1959,
              lon: 50.1002,
              tags: { name: 'АЗС Центр без тегов топлива', brand: 'Лукойл' }
            },
            {
              type: 'node',
              id: 2,
              lat: 53.1980,
              lon: 50.1002,
              tags: { name: 'АЗС с АИ-95', 'fuel:octane_95': 'yes' }
            },
            {
              type: 'node',
              id: 3,
              lat: 53.1965,
              lon: 50.1002,
              tags: { name: 'АЗС только Дизель', 'fuel:diesel': 'yes' }
            }
          ]
        })
      })
    });

    const aggregator = createAggregator({
      overpassClient: mockOverpass,
      externalAdapters: [],
      reportStore: createReportStore(),
      logger: silentLogger,
      disableExternalEnrichment: true
    });

    const res = await aggregator.findNearbyStations({
      lat: 53.1959,
      lon: 50.1002,
      radius: 5000,
      fuel: '95',
      requestLogger: silentLogger
    });

    assert.equal(res.stations.length, 2);
    // Verified match comes first even though station 1 is closer
    assert.equal(res.stations[0].name, 'АЗС с АИ-95');
    assert.equal(res.stations[0].fuelUnverified, false);
    assert.equal(res.stations[1].name, 'АЗС Центр без тегов топлива');
    assert.equal(res.stations[1].fuelUnverified, true);
  });
});

describe('Samara Oblast region bounds', () => {
  it('accepts all 7 Samara Oblast cities and rejects coordinates outside bounds', () => {
    assert.equal(SAMARA_CITIES.length, 7);
    for (const city of SAMARA_CITIES) {
      assert.equal(isInsideSamaraOblast(city.lat, city.lon), true, `${city.name} should be inside bounds`);
    }

    assert.equal(isInsideSamaraOblast(SAMARA_OBLAST_BOUNDS.minLat, SAMARA_OBLAST_BOUNDS.minLon), true);
    assert.equal(isInsideSamaraOblast(55.7558, 37.6173), false); // Moscow
    assert.equal(isInsideSamaraOblast(55.7961, 49.1064), false); // Kazan
    assert.equal(isInsideSamaraOblast(NaN, 50.1), false);
  });
});

describe('Station ratings (reportStore & aggregator)', () => {
  it('stores ratings, computes average, and combines with external rating', () => {
    const store = createReportStore();
    assert.deepEqual(store.getStationRating('osm:node:1'), {
      rating: null,
      ratingCount: 0,
      ratingSource: 'none'
    });

    store.addReport('osm:node:1', { status: 'working', rating: 5 });
    store.addReport('osm:node:1', { status: 'queue', rating: 4 });
    store.addReport('osm:node:1', { status: 'working' }); // no rating

    assert.deepEqual(store.getStationRating('osm:node:1'), {
      rating: 4.5,
      ratingCount: 2,
      ratingSource: 'users'
    });

    assert.throws(
      () => store.addReport('osm:node:1', { status: 'working', rating: 6 }),
      /Invalid rating/
    );

    const combined = combineStationRatings(
      { source: '2gis', rating: 3.5, ratingCount: 2, ratingSource: '2gis' },
      store.getStationRating('osm:node:1')
    );
    assert.equal(combined.rating, 4);
    assert.equal(combined.ratingCount, 4);
    assert.equal(combined.ratingSource, '2gis+users');
  });
});

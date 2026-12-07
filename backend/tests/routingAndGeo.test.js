import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from '../src/logger.js';
import { createReportStore } from '../src/reportStore.js';
import { createOverpassClient } from '../src/sources/overpass.js';
import { createAggregator } from '../src/sources/aggregator.js';
import {
  enrichDrivingMetrics,
  enrichAddresses,
  clearAddressCache,
  formatNominatimAddress
} from '../src/sources/routingAndGeo.js';

const silentLogger = createLogger({ consoleOutput: false, fileOutput: false });

describe('routingAndGeo: enrichDrivingMetrics', () => {
  it('parses OSRM Table API response, sets driving metrics and fallback streetHint', async () => {
    let requestedUrl = '';
    const mockFetch = async (url) => {
      requestedUrl = url;
      return {
        ok: true,
        json: async () => ({
          code: 'Ok',
          durations: [[0, 25, 420]], // 25s -> 1 min (min 1), 420s -> 7 min
          distances: [[0, 310.4, 5432.8]],
          destinations: [
            { name: 'Origin Street' },
            { name: 'Московское шоссе' },
            { name: 'ул. Ново-Садовая' }
          ]
        })
      };
    };

    const stations = [
      { id: 's1', lat: 53.2, lon: 50.11, distanceMeters: 300, address: null },
      { id: 's2', lat: 53.22, lon: 50.15, distanceMeters: 4000, address: 'ул. Гагарина, 5' }
    ];

    const enriched = await enrichDrivingMetrics({
      originLat: 53.1959,
      originLon: 50.1002,
      stations,
      fetchFn: mockFetch,
      logger: silentLogger
    });

    assert.ok(
      requestedUrl.startsWith(
        'https://router.project-osrm.org/table/v1/driving/50.1002,53.1959;50.11,53.2;50.15,53.22?sources=0&annotations=duration,distance'
      )
    );

    assert.equal(enriched[0].driveTimeMinutes, 1);
    assert.equal(enriched[0].routeDistanceMeters, 310);
    assert.equal(enriched[0].trafficMode, 'osrm_roads');
    assert.equal(enriched[0].trafficNote, 'по дорогам (без учёта пробок)');
    assert.equal(enriched[0].streetHint, 'Московское шоссе');

    assert.equal(enriched[1].driveTimeMinutes, 7);
    assert.equal(enriched[1].routeDistanceMeters, 5433);
    assert.equal(enriched[1].address, 'ул. Гагарина, 5');
    assert.equal(enriched[1].streetHint, undefined);
  });

  it('batches only the top 40 nearest stations in a single OSRM request', async () => {
    let fetchCalls = 0;
    const mockFetch = async () => {
      fetchCalls += 1;
      const durations = [0, ...Array(40).fill(180)];
      const distances = [0, ...Array(40).fill(1500)];
      const destinations = [{ name: '' }, ...Array(40).fill({ name: 'Улица' })];
      return {
        ok: true,
        json: async () => ({
          code: 'Ok',
          durations: [durations],
          distances: [distances],
          destinations
        })
      };
    };

    const stations = Array.from({ length: 45 }, (_, idx) => ({
      id: `s${idx}`,
      lat: 53.19 + idx * 0.001,
      lon: 50.1,
      distanceMeters: (idx + 1) * 100,
      address: null
    }));

    const enriched = await enrichDrivingMetrics({
      originLat: 53.19,
      originLon: 50.1,
      stations,
      fetchFn: mockFetch,
      logger: silentLogger
    });

    assert.equal(fetchCalls, 1);
    assert.equal(enriched[0].driveTimeMinutes, 3);
    assert.equal(enriched[39].driveTimeMinutes, 3);
    assert.equal(enriched[40].driveTimeMinutes, null);
    assert.equal(enriched[44].driveTimeMinutes, null);
  });

  it('fails gracefully on network error or timeout and leaves driveTimeMinutes null', async () => {
    const stations = [{ id: 's1', lat: 53.2, lon: 50.11, distanceMeters: 300, address: null }];

    const errRes = await enrichDrivingMetrics({
      originLat: 53.1959,
      originLon: 50.1002,
      stations,
      fetchFn: async () => {
        throw new Error('ECONNREFUSED');
      },
      logger: silentLogger
    });
    assert.equal(errRes[0].driveTimeMinutes, null);

    const timeoutRes = await enrichDrivingMetrics({
      originLat: 53.1959,
      originLon: 50.1002,
      stations,
      timeoutMs: 20,
      fetchFn: (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Aborted')));
        }),
      logger: silentLogger
    });
    assert.equal(timeoutRes[0].driveTimeMinutes, null);
  });
});

describe('routingAndGeo: formatNominatimAddress & enrichAddresses', () => {
  beforeEach(() => {
    clearAddressCache();
  });

  it('formats Russian addresses cleanly from Nominatim address components', () => {
    assert.equal(
      formatNominatimAddress({ road: 'Московское шоссе', house_number: '18', city: 'Самара' }),
      'Московское шоссе, 18'
    );
    assert.equal(
      formatNominatimAddress({ road: 'ул. Победы', suburb: 'Советский район' }),
      'ул. Победы, Советский район'
    );
    assert.equal(
      formatNominatimAddress({ suburb: 'Крутые Ключи', city: 'Самара' }),
      'Крутые Ключи, Самара'
    );
    assert.equal(formatNominatimAddress({ city: 'Самара' }), 'Самара');
    assert.equal(formatNominatimAddress({}), null);
  });

  it('fetches Nominatim with required headers, caches for 24h, and respects maxLookups', async () => {
    const calls = [];
    const mockFetch = async (url, opts) => {
      calls.push({ url, headers: opts.headers });
      return {
        ok: true,
        json: async () => ({
          address: { road: 'ул. Демократическая', house_number: '45' }
        })
      };
    };

    const stations = [
      { id: 'st-1', lat: 53.25, lon: 50.2, distanceMeters: 100, address: null },
      { id: 'st-2', lat: 53.26, lon: 50.21, distanceMeters: 200, address: 'Уже есть адрес' },
      { id: 'st-3', lat: 53.27, lon: 50.22, distanceMeters: 300, address: null, streetHint: 'Запасная ул.' }
    ];

    const t0 = 1_700_000_000_000;
    const first = await enrichAddresses({
      stations,
      fetchFn: mockFetch,
      maxLookups: 1,
      logger: silentLogger,
      nowMs: t0
    });

    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes('accept-language=ru'));
    assert.equal(calls[0].headers['User-Agent'], 'SamaraFuelChecker/1.0');
    assert.equal(first[0].address, 'ул. Демократическая, 45');
    assert.equal(first[1].address, 'Уже есть адрес');
    // st-3 was beyond maxLookups=1, so it falls back to streetHint
    assert.equal(first[2].address, 'Запасная ул.');

    // Second call within 24h uses cache for st-1 without hitting Nominatim
    const second = await enrichAddresses({
      stations: [{ id: 'st-1', lat: 53.25, lon: 50.2, distanceMeters: 100, address: null }],
      fetchFn: mockFetch,
      maxLookups: 12,
      logger: silentLogger,
      nowMs: t0 + 60 * 60 * 1000
    });

    assert.equal(calls.length, 1);
    assert.equal(second[0].address, 'ул. Демократическая, 45');

    // After 24h TTL expires, Nominatim is queried again
    await enrichAddresses({
      stations: [{ id: 'st-1', lat: 53.25, lon: 50.2, distanceMeters: 100, address: null }],
      fetchFn: mockFetch,
      maxLookups: 12,
      logger: silentLogger,
      nowMs: t0 + 25 * 60 * 60 * 1000
    });
    assert.equal(calls.length, 2);
  });

  it('falls back to OSRM streetHint when Nominatim fails or returns non-OK', async () => {
    const stations = [
      { id: 'st-err', lat: 53.2, lon: 50.1, distanceMeters: 100, address: null, streetHint: 'ул. Кирова' },
      { id: 'st-500', lat: 53.21, lon: 50.11, distanceMeters: 200, address: null, streetHint: 'просп. Металлургов' }
    ];

    let idx = 0;
    const mockFetch = async () => {
      idx += 1;
      if (idx === 1) throw new Error('Network failure');
      return { ok: false, status: 503 };
    };

    const enriched = await enrichAddresses({
      stations,
      fetchFn: mockFetch,
      logger: silentLogger
    });

    assert.equal(enriched[0].address, 'ул. Кирова');
    assert.equal(enriched[1].address, 'просп. Металлургов');
  });
});

describe('Aggregator wiring with routingGeo', () => {
  it('runs enrichDrivingMetrics and enrichAddresses when disableExternalEnrichment is false', async () => {
    const mockOverpass = createOverpassClient({
      logger: silentLogger,
      fetchFn: async () => ({
        ok: true,
        json: async () => ({
          elements: [
            { type: 'node', id: 77, lat: 53.196, lon: 50.101, tags: { name: 'АЗС Тест' } }
          ]
        })
      })
    });

    const callOrder = [];
    const aggregator = createAggregator({
      overpassClient: mockOverpass,
      externalAdapters: [],
      reportStore: createReportStore(),
      logger: silentLogger,
      routingGeo: {
        enrichDrivingMetrics: async ({ stations }) => {
          callOrder.push('driving');
          return stations.map((s) => ({
            ...s,
            driveTimeMinutes: 4,
            routeDistanceMeters: 1200,
            streetHint: 'ул. Куйбышева'
          }));
        },
        enrichAddresses: async ({ stations }) => {
          callOrder.push('address');
          return stations.map((s) => ({
            ...s,
            address: 'ул. Куйбышева, 100'
          }));
        }
      }
    });

    const res = await aggregator.findNearbyStations({
      lat: 53.1959,
      lon: 50.1002,
      radius: 5000,
      requestLogger: silentLogger
    });

    assert.deepEqual(callOrder, ['driving', 'address']);
    assert.equal(res.stations.length, 1);
    assert.equal(res.stations[0].driveTimeMinutes, 4);
    assert.equal(res.stations[0].routeDistanceMeters, 1200);
    assert.equal(res.stations[0].address, 'ул. Куйбышева, 100');
  });
});

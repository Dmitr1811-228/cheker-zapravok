import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { createLogger } from '../src/logger.js';
import { createReportStore } from '../src/reportStore.js';
import { createAggregator } from '../src/sources/aggregator.js';
import { createOverpassClient } from '../src/sources/overpass.js';

describe('HTTP Server integration tests', () => {
  let server;
  let baseUrl;
  let logger;

  beforeEach(async () => {
    logger = createLogger({ consoleOutput: false, fileOutput: false });
    const reportStore = createReportStore();

    const mockOverpassClient = createOverpassClient({
      logger,
      fetchFn: async () => ({
        ok: true,
        json: async () => ({
          elements: [
            {
              type: 'node',
              id: 555,
              lat: 53.1959,
              lon: 50.1002,
              tags: {
                name: 'Тест АЗС Самара',
                opening_hours: '24/7',
                'fuel:diesel': 'yes',
                'fuel:octane_95': 'yes'
              }
            }
          ]
        })
      })
    });

    const aggregator = createAggregator({
      overpassClient: mockOverpassClient,
      externalAdapters: [],
      reportStore,
      logger,
      disableExternalEnrichment: true
    });

    server = createServer({ logger, reportStore, aggregator });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('GET /health returns 200 and CORS headers', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.ok(body.timestamp);
  });

  it('GET / serves built-in Russian Web UI HTML', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    const html = await res.text();
    assert.ok(html.includes('Самарская область'));
  });

  it('GET /api/stations/nearby validates query parameters and Samara Oblast bounds with 400', async () => {
    const missingRes = await fetch(`${baseUrl}/api/stations/nearby`);
    assert.equal(missingRes.status, 400);

    const badLatRes = await fetch(`${baseUrl}/api/stations/nearby?lat=999&lon=50.1`);
    assert.equal(badLatRes.status, 400);

    const badRadiusRes = await fetch(`${baseUrl}/api/stations/nearby?lat=53.1959&lon=50.1002&radius=10`);
    assert.equal(badRadiusRes.status, 400);

    // Moscow coordinates -> rejected with 400 and Samara Oblast message
    const outsideRes = await fetch(`${baseUrl}/api/stations/nearby?lat=55.7558&lon=37.6173`);
    assert.equal(outsideRes.status, 400);
    const outsideBody = await outsideRes.json();
    assert.equal(outsideBody.error, 'Сервис работает только по Самарской области');
  });

  it('GET /api/stations/nearby returns stations and POST /api/stations/:id/report updates status and rating', async () => {
    const initialRes = await fetch(`${baseUrl}/api/stations/nearby?lat=53.1959&lon=50.1002&radius=5000`);
    assert.equal(initialRes.status, 200);
    const initialBody = await initialRes.json();
    assert.equal(initialBody.count, 1);
    assert.equal(initialBody.stations[0].id, 'osm:node:555');
    assert.equal(initialBody.stations[0].isWorking, true);
    assert.equal(initialBody.stations[0].rating, null);

    // Invalid report type -> 400
    const badReportRes = await fetch(`${baseUrl}/api/stations/osm%3Anode%3A555/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'invalid_type' })
    });
    assert.equal(badReportRes.status, 400);

    // Invalid rating -> 400
    const badRatingRes = await fetch(`${baseUrl}/api/stations/osm%3Anode%3A555/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'working', rating: 6 })
    });
    assert.equal(badRatingRes.status, 400);

    // Submit two closed reports with ratings -> overrides 24/7 schedule and updates rating
    const ratings = [4, 5];
    for (let i = 0; i < 2; i++) {
      const reportRes = await fetch(`${baseUrl}/api/stations/osm%3Anode%3A555/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'closed', rating: ratings[i], comment: 'Power outage' })
      });
      assert.equal(reportRes.status, 201);
      const reportBody = await reportRes.json();
      assert.equal(reportBody.report.stationId, 'osm:node:555');
      assert.equal(reportBody.report.type, 'closed');
      assert.ok(reportBody.stationStatus);
      assert.equal(reportBody.ratingCount, i + 1);
    }

    // Verify nearby endpoint reflects updated status & rating
    const updatedRes = await fetch(`${baseUrl}/api/stations/nearby?lat=53.1959&lon=50.1002&radius=5000`);
    assert.equal(updatedRes.status, 200);
    const updatedBody = await updatedRes.json();
    assert.equal(updatedBody.stations[0].isWorking, false);
    assert.equal(updatedBody.stations[0].reportCount, 2);
    assert.equal(updatedBody.stations[0].rating, 4.5);
    assert.equal(updatedBody.stations[0].ratingCount, 2);
  });

  it('GET /api/sources/status returns Russia availability status for all sources', async () => {
    const res = await fetch(`${baseUrl}/api/sources/status`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.region.name, 'Самарская область');
    assert.equal(body.region.cities.length, 7);
    assert.ok(Array.isArray(body.sources));

    const osm = body.sources.find((s) => s.id === 'osm_overpass');
    const twogis = body.sources.find((s) => s.id === '2gis');
    const yandex = body.sources.find((s) => s.id === 'yandex');
    const google = body.sources.find((s) => s.id === 'google_places');
    const tomtom = body.sources.find((s) => s.id === 'tomtom_here');

    assert.equal(osm.availableInRussia, true);
    assert.equal(twogis.availableInRussia, true);
    assert.equal(yandex.availableInRussia, true);
    assert.equal(google.availableInRussia, false);
    assert.equal(tomtom.availableInRussia, false);
  });

  it('GET /api/logs/recent returns recent structured logs', async () => {
    await fetch(`${baseUrl}/health`, {
      headers: { 'X-Request-Id': 'test-req-123' }
    });

    // Small delay to ensure finish event logged
    await new Promise((r) => setTimeout(r, 20));

    const logsRes = await fetch(`${baseUrl}/api/logs/recent?limit=10`);
    assert.equal(logsRes.status, 200);
    const logsBody = await logsRes.json();
    assert.ok(logsBody.count >= 1);
    assert.ok(logsBody.logs.some((entry) => entry.requestId === 'test-req-123'));
  });
});

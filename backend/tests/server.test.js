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
              lat: 55.7558,
              lon: 37.6173,
              tags: {
                name: 'Тест АЗС',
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
      logger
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

  it('GET /api/stations/nearby validates query parameters with 400', async () => {
    const missingRes = await fetch(`${baseUrl}/api/stations/nearby`);
    assert.equal(missingRes.status, 400);

    const badLatRes = await fetch(`${baseUrl}/api/stations/nearby?lat=999&lon=37.6`);
    assert.equal(badLatRes.status, 400);

    const badRadiusRes = await fetch(`${baseUrl}/api/stations/nearby?lat=55.75&lon=37.61&radius=10`);
    assert.equal(badRadiusRes.status, 400);
  });

  it('GET /api/stations/nearby returns stations and POST /api/stations/:id/report updates status', async () => {
    const initialRes = await fetch(`${baseUrl}/api/stations/nearby?lat=55.7558&lon=37.6173&radius=5000`);
    assert.equal(initialRes.status, 200);
    const initialBody = await initialRes.json();
    assert.equal(initialBody.count, 1);
    assert.equal(initialBody.stations[0].id, 'osm:node:555');
    assert.equal(initialBody.stations[0].isWorking, true);

    // Invalid report type -> 400
    const badReportRes = await fetch(`${baseUrl}/api/stations/osm%3Anode%3A555/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'invalid_type' })
    });
    assert.equal(badReportRes.status, 400);

    // Submit two closed reports -> overrides 24/7 schedule
    for (let i = 0; i < 2; i++) {
      const reportRes = await fetch(`${baseUrl}/api/stations/osm%3Anode%3A555/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'closed', comment: 'Power outage' })
      });
      assert.equal(reportRes.status, 201);
      const reportBody = await reportRes.json();
      assert.equal(reportBody.report.stationId, 'osm:node:555');
      assert.equal(reportBody.report.type, 'closed');
    }

    // Verify nearby endpoint reflects updated status
    const updatedRes = await fetch(`${baseUrl}/api/stations/nearby?lat=55.7558&lon=37.6173&radius=5000`);
    assert.equal(updatedRes.status, 200);
    const updatedBody = await updatedRes.json();
    assert.equal(updatedBody.stations[0].isWorking, false);
    assert.equal(updatedBody.stations[0].reportCount, 2);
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

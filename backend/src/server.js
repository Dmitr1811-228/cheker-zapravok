import http from 'node:http';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { logger as defaultLogger } from './logger.js';
import { createReportStore, VALID_REPORT_TYPES } from './reportStore.js';
import { createAggregator } from './sources/aggregator.js';
import { evaluateOperationalStatus } from './statusEngine.js';

const MAX_BODY_BYTES = 64 * 1024;

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Request-Id');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });

    req.on('error', (err) => reject(err));
  });
}

/**
 * Creates the HTTP server instance (exported for integration tests).
 */
export function createServer(options = {}) {
  const logger = options.logger || defaultLogger;
  const reportStore = options.reportStore || createReportStore();
  const aggregator =
    options.aggregator ||
    createAggregator({
      reportStore,
      logger
    });

  const server = http.createServer(async (req, res) => {
    const startNs = process.hrtime.bigint();
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    const reqLogger = logger.withRequestId(String(requestId));

    setCorsHeaders(res);
    res.setHeader('X-Request-Id', String(requestId));

    res.on('finish', () => {
      const latencyMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      reqLogger.info('HTTP request completed', {
        method: req.method,
        url: req.url,
        statusCode: res.statusCode,
        latencyMs: Number(latencyMs.toFixed(2))
      });
    });

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      // GET /health
      if (req.method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          status: 'ok',
          timestamp: new Date().toISOString(),
          uptimeSeconds: Math.round(process.uptime())
        });
        return;
      }

      // GET /api/stations/nearby
      if (req.method === 'GET' && pathname === '/api/stations/nearby') {
        const latRaw = url.searchParams.get('lat');
        const lonRaw = url.searchParams.get('lon');
        const radiusRaw = url.searchParams.get('radius') ?? '5000';
        const onlyWorkingRaw = url.searchParams.get('onlyWorking') ?? 'false';
        const fuel = url.searchParams.get('fuel') ?? '';

        if (latRaw === null || lonRaw === null || latRaw === '' || lonRaw === '') {
          sendJson(res, 400, { error: 'Query parameters "lat" and "lon" are required' });
          return;
        }

        const lat = Number(latRaw);
        const lon = Number(lonRaw);
        const radius = Number(radiusRaw);

        if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
          sendJson(res, 400, { error: 'Invalid "lat" parameter (must be between -90 and 90)' });
          return;
        }
        if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
          sendJson(res, 400, { error: 'Invalid "lon" parameter (must be between -180 and 180)' });
          return;
        }
        if (!Number.isFinite(radius) || radius < 100 || radius > 50000) {
          sendJson(res, 400, { error: 'Invalid "radius" parameter (must be between 100 and 50000 meters)' });
          return;
        }

        const onlyWorking = onlyWorkingRaw === 'true' || onlyWorkingRaw === '1';

        const result = await aggregator.findNearbyStations({
          lat,
          lon,
          radius,
          onlyWorking,
          fuel,
          requestLogger: reqLogger
        });

        sendJson(res, 200, {
          query: { lat, lon, radius, onlyWorking, fuel },
          count: result.stations.length,
          stations: result.stations,
          meta: result.meta
        });
        return;
      }

      // POST /api/stations/:id/report
      const reportMatch = /^\/api\/stations\/([^/]+)\/report$/.exec(pathname);
      if (req.method === 'POST' && reportMatch) {
        const stationId = decodeURIComponent(reportMatch[1]);
        const body = await readJsonBody(req);

        if (!body || !VALID_REPORT_TYPES.includes(body.type)) {
          sendJson(res, 400, {
            error: `Invalid or missing "type". Allowed values: ${VALID_REPORT_TYPES.join(', ')}`
          });
          return;
        }

        const report = reportStore.addReport({
          stationId,
          type: body.type,
          comment: body.comment,
          userId: body.userId
        });

        const knownStation = aggregator.getKnownStation(stationId);
        const recentReports = reportStore.getReports(stationId);
        const statusInfo = evaluateOperationalStatus({
          openingHours: knownStation?.openingHours ?? null,
          externalStatus: knownStation?.externalStatus ?? null,
          reports: recentReports
        });

        reqLogger.info('Crowdsourced report recorded', {
          stationId,
          type: report.type,
          updatedStatus: statusInfo.status
        });

        sendJson(res, 201, {
          report,
          status: statusInfo
        });
        return;
      }

      // GET /api/logs/recent
      if (req.method === 'GET' && pathname === '/api/logs/recent') {
        const limitRaw = url.searchParams.get('limit') ?? '50';
        const limit = Number(limitRaw);
        if (!Number.isFinite(limit) || limit < 1 || limit > 500) {
          sendJson(res, 400, { error: 'Invalid "limit" parameter (must be between 1 and 500)' });
          return;
        }
        const logs = logger.getRecentLogs(limit);
        sendJson(res, 200, {
          count: logs.length,
          logs
        });
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      const statusCode = err.statusCode || 500;
      reqLogger.error('Unhandled request error', {
        error: err.message,
        statusCode
      });
      sendJson(res, statusCode, {
        error: statusCode === 500 ? 'Internal Server Error' : err.message
      });
    }
  });

  return server;
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer();

  server.listen(port, host, () => {
    defaultLogger.info('Fuel Checker backend server started', { host, port });
  });
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LOG_FILE = path.resolve(__dirname, '../logs/app.log');

const LEVEL_WEIGHTS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

/**
 * Creates a structured JSON logger with console + file output and an in-memory ring buffer.
 */
export function createLogger(options = {}) {
  const {
    logFile = DEFAULT_LOG_FILE,
    minLevel = process.env.LOG_LEVEL || 'debug',
    maxBuffer = 500,
    consoleOutput = true,
    fileOutput = true
  } = options;

  const minWeight = LEVEL_WEIGHTS[minLevel] ?? LEVEL_WEIGHTS.debug;
  const ringBuffer = [];
  let dirEnsured = false;

  function ensureLogDir() {
    if (!fileOutput || dirEnsured) return;
    const dir = path.dirname(logFile);
    fs.mkdirSync(dir, { recursive: true });
    dirEnsured = true;
  }

  function writeEntry(level, message, meta = {}, requestId = null) {
    const weight = LEVEL_WEIGHTS[level] ?? LEVEL_WEIGHTS.info;
    if (weight < minWeight) return null;

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      ...(requestId ? { requestId } : {}),
      message,
      ...(meta && Object.keys(meta).length > 0 ? { meta } : {})
    };

    ringBuffer.push(entry);
    if (ringBuffer.length > maxBuffer) {
      ringBuffer.shift();
    }

    const serialized = JSON.stringify(entry);

    if (consoleOutput) {
      if (level === 'error') {
        console.error(serialized);
      } else if (level === 'warn') {
        console.warn(serialized);
      } else {
        console.log(serialized);
      }
    }

    if (fileOutput) {
      try {
        ensureLogDir();
        fs.appendFileSync(logFile, serialized + '\n', 'utf8');
      } catch (err) {
        if (consoleOutput) {
          console.error(JSON.stringify({
            timestamp: new Date().toISOString(),
            level: 'error',
            message: 'Failed to write to log file',
            meta: { logFile, error: err.message }
          }));
        }
      }
    }

    return entry;
  }

  function buildMethods(boundRequestId = null) {
    return {
      debug: (message, meta) => writeEntry('debug', message, meta, boundRequestId),
      info: (message, meta) => writeEntry('info', message, meta, boundRequestId),
      warn: (message, meta) => writeEntry('warn', message, meta, boundRequestId),
      error: (message, meta) => writeEntry('error', message, meta, boundRequestId),
      withRequestId: (requestId) => buildMethods(requestId),
      getRecentLogs: (limit = 50) => {
        const safeLimit = Math.max(1, Math.min(Number(limit) || 50, maxBuffer));
        return ringBuffer.slice(-safeLimit).reverse();
      },
      clearBuffer: () => {
        ringBuffer.length = 0;
      }
    };
  }

  return buildMethods(null);
}

export const logger = createLogger();

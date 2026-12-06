import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { REPORT_TTL_MS } from './statusEngine.js';

export const VALID_REPORT_TYPES = ['working', 'closed', 'no_fuel', 'queue'];

/**
 * Creates an in-memory + optional JSON file-backed store for crowdsourced station reports.
 */
export function createReportStore(options = {}) {
  const { filePath = process.env.REPORTS_FILE || null } = options;
  const reportsByStation = new Map();

  function loadFromDisk() {
    if (!filePath) return;
    try {
      if (!fs.existsSync(filePath)) return;
      const raw = fs.readFileSync(filePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const [stationId, list] of Object.entries(parsed)) {
          if (Array.isArray(list)) {
            reportsByStation.set(stationId, list);
          }
        }
      }
    } catch {
      // Ignore corrupt or unreadable persistence file on startup
    }
  }

  function saveToDisk() {
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const obj = Object.fromEntries(reportsByStation.entries());
      fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), 'utf8');
    } catch {
      // Persistence errors should not crash request handling
    }
  }

  loadFromDisk();

  return {
    addReport({ stationId, type, comment = '', userId = 'anonymous', timestamp = new Date().toISOString() }) {
      if (!stationId || typeof stationId !== 'string') {
        throw new Error('stationId is required');
      }
      if (!VALID_REPORT_TYPES.includes(type)) {
        throw new Error(`Invalid report type "${type}". Expected one of: ${VALID_REPORT_TYPES.join(', ')}`);
      }

      const report = {
        id: crypto.randomUUID(),
        stationId,
        type,
        comment: typeof comment === 'string' ? comment.trim().slice(0, 500) : '',
        userId: typeof userId === 'string' && userId.trim() ? userId.trim() : 'anonymous',
        timestamp: new Date(timestamp).toISOString()
      };

      const list = reportsByStation.get(stationId) || [];
      list.push(report);
      reportsByStation.set(stationId, list);
      saveToDisk();

      return report;
    },

    getReports(stationId, { maxAgeMs = REPORT_TTL_MS, now = new Date() } = {}) {
      const list = reportsByStation.get(stationId) || [];
      if (maxAgeMs === null || maxAgeMs === Infinity) {
        return [...list];
      }
      const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
      return list.filter((r) => {
        const ts = new Date(r.timestamp).getTime();
        return !Number.isNaN(ts) && nowMs - ts <= maxAgeMs;
      });
    },

    getAllReports() {
      const all = [];
      for (const list of reportsByStation.values()) {
        all.push(...list);
      }
      return all;
    },

    clear() {
      reportsByStation.clear();
      saveToDisk();
    }
  };
}

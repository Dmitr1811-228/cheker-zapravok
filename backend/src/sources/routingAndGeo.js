import { logger as defaultLogger } from '../logger.js';

const OSRM_BATCH_LIMIT = 40;
const NOMINATIM_CONCURRENCY = 4;
const ADDRESS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const TRAFFIC_MODE = 'osrm_roads';
const TRAFFIC_NOTE = 'по дорогам (без учёта пробок)';

const addressCache = new Map();

/**
 * Clears the in-memory Nominatim address cache (primarily for unit tests).
 */
export function clearAddressCache() {
  addressCache.clear();
}

/**
 * Formats a clean Russian address from a Nominatim `address` object.
 * Prefers `road` + `house_number`, then `road`, then `suburb`/`city`.
 */
export function formatNominatimAddress(addr) {
  if (!addr || typeof addr !== 'object') return null;

  const road = typeof addr.road === 'string' ? addr.road.trim() : '';
  const houseNumber = typeof addr.house_number === 'string' ? addr.house_number.trim() : '';
  const suburb = typeof addr.suburb === 'string' ? addr.suburb.trim() : '';
  const city =
    (typeof addr.city === 'string' && addr.city.trim()) ||
    (typeof addr.town === 'string' && addr.town.trim()) ||
    (typeof addr.village === 'string' && addr.village.trim()) ||
    '';

  if (road && houseNumber) {
    return `${road}, ${houseNumber}`;
  }
  if (road) {
    return suburb ? `${road}, ${suburb}` : road;
  }
  if (suburb && city && suburb !== city) {
    return `${suburb}, ${city}`;
  }
  return suburb || city || null;
}

/**
 * Returns indices of stations sorted by `distanceMeters` ascending (preserving order if absent).
 */
function getNearestIndices(stations) {
  return stations
    .map((station, index) => ({
      index,
      dist: typeof station.distanceMeters === 'number' ? station.distanceMeters : index
    }))
    .sort((a, b) => a.dist - b.dist)
    .map((item) => item.index);
}

/**
 * Enriches up to the top 40 nearest stations with driving time and route distance via OSRM Table API.
 * Also attaches `streetHint` from OSRM `destinations[i+1]?.name` when `station.address` is null.
 * Fails gracefully on network error or timeout, leaving `driveTimeMinutes: null`.
 */
export async function enrichDrivingMetrics({
  originLat,
  originLon,
  stations,
  fetchFn = fetch,
  timeoutMs = 6000,
  logger = defaultLogger
}) {
  if (!Array.isArray(stations) || stations.length === 0) {
    return Array.isArray(stations) ? [] : stations;
  }

  const result = stations.map((s) => ({
    ...s,
    driveTimeMinutes: s.driveTimeMinutes ?? null,
    routeDistanceMeters: s.routeDistanceMeters ?? null
  }));

  const batchIndices = getNearestIndices(result).slice(0, OSRM_BATCH_LIMIT);
  if (batchIndices.length === 0) return result;

  const stationCoords = batchIndices
    .map((idx) => `${result[idx].lon},${result[idx].lat}`)
    .join(';');
  const url = `https://router.project-osrm.org/table/v1/driving/${originLon},${originLat};${stationCoords}?sources=0&annotations=duration,distance`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(url, { signal: controller.signal });
    if (!res.ok) {
      logger.warn('OSRM Table API returned non-OK status', { status: res.status });
      return result;
    }

    const data = await res.json();
    if (!data || data.code !== 'Ok') {
      logger.warn('OSRM Table API returned unexpected payload', { code: data?.code });
      return result;
    }

    const durations = Array.isArray(data.durations?.[0]) ? data.durations[0] : [];
    const distances = Array.isArray(data.distances?.[0]) ? data.distances[0] : [];
    const destinations = Array.isArray(data.destinations) ? data.destinations : [];

    for (let i = 0; i < batchIndices.length; i += 1) {
      const station = result[batchIndices[i]];
      const durationSec = durations[i + 1];
      const distanceMeters = distances[i + 1];

      if (
        typeof durationSec === 'number' &&
        Number.isFinite(durationSec) &&
        typeof distanceMeters === 'number' &&
        Number.isFinite(distanceMeters)
      ) {
        station.driveTimeMinutes = Math.max(1, Math.round(durationSec / 60));
        station.routeDistanceMeters = Math.round(distanceMeters);
        station.trafficMode = TRAFFIC_MODE;
        station.trafficNote = TRAFFIC_NOTE;
      }

      const destName = destinations[i + 1]?.name;
      if (!station.address && typeof destName === 'string' && destName.trim()) {
        station.streetHint = destName.trim();
      }
    }
  } catch (err) {
    logger.warn('OSRM Table API request failed', { error: err.message });
  } finally {
    clearTimeout(timer);
  }

  return result;
}

/**
 * Runs async tasks with a fixed concurrency limit.
 */
async function runWithConcurrency(items, concurrency, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const currentIndex = cursor;
      cursor += 1;
      await worker(items[currentIndex]);
    }
  });
  await Promise.all(runners);
}

/**
 * Enriches stations missing `address` using Nominatim reverse geocoding (with 24h in-memory cache)
 * and falls back to OSRM `streetHint` if Nominatim fails or returns no address.
 */
export async function enrichAddresses({
  stations,
  fetchFn = fetch,
  maxLookups = 12,
  timeoutMs = 4000,
  logger = defaultLogger,
  nowMs = Date.now()
}) {
  if (!Array.isArray(stations) || stations.length === 0) {
    return Array.isArray(stations) ? [] : stations;
  }

  const result = stations.map((s) => ({ ...s }));
  const lookupIndices = [];

  for (const idx of getNearestIndices(result)) {
    const station = result[idx];
    if (station.address) continue;

    const cached = addressCache.get(station.id);
    if (cached && nowMs - cached.timestamp < ADDRESS_CACHE_TTL_MS) {
      station.address = cached.address;
      continue;
    }
    if (cached) {
      addressCache.delete(station.id);
    }

    if (lookupIndices.length < maxLookups) {
      lookupIndices.push(idx);
    }
  }

  await runWithConcurrency(lookupIndices, NOMINATIM_CONCURRENCY, async (idx) => {
    const station = result[idx];
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${station.lat}&lon=${station.lon}&accept-language=ru`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchFn(url, {
        headers: { 'User-Agent': 'SamaraFuelChecker/1.0' },
        signal: controller.signal
      });
      if (!res.ok) {
        logger.warn('Nominatim reverse geocoding returned non-OK status', {
          stationId: station.id,
          status: res.status
        });
      } else {
        const data = await res.json();
        const formatted = formatNominatimAddress(data?.address);
        if (formatted) {
          station.address = formatted;
          addressCache.set(station.id, { address: formatted, timestamp: nowMs });
          return;
        }
      }
    } catch (err) {
      logger.warn('Nominatim reverse geocoding failed', {
        stationId: station.id,
        error: err.message
      });
    } finally {
      clearTimeout(timer);
    }

    if (!station.address && station.streetHint) {
      station.address = station.streetHint;
    }
  });

  // Fallback to streetHint for any remaining stations beyond maxLookups
  for (const station of result) {
    if (!station.address && station.streetHint) {
      station.address = station.streetHint;
    }
  }

  return result;
}

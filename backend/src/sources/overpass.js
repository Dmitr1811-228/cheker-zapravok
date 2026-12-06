import { logger as defaultLogger } from '../logger.js';

export const DEFAULT_OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';

/**
 * Extracts available fuel types from OSM `fuel:*` tags.
 */
function extractFuels(tags = {}) {
  const fuels = [];
  for (const [key, value] of Object.entries(tags)) {
    if (!key.startsWith('fuel:')) continue;
    const normalizedVal = String(value).toLowerCase();
    if (normalizedVal === 'yes' || normalizedVal === 'true' || normalizedVal === '1') {
      fuels.push(key.slice('fuel:'.length));
    }
  }
  return fuels.sort();
}

/**
 * Builds a human-readable address string from OSM `addr:*` tags.
 */
function extractAddress(tags = {}) {
  if (tags['addr:full']) return tags['addr:full'];
  const parts = [
    tags['addr:city'],
    tags['addr:street'],
    tags['addr:housenumber']
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * Normalizes a single Overpass API element (node/way/relation) into a unified station object.
 */
export function normalizeOverpassElement(el) {
  if (!el) return null;
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;

  const tags = el.tags || {};
  const brand = tags.brand || tags.operator || null;
  const name = tags.name || brand || 'Gas Station';

  return {
    id: `osm:${el.type}:${el.id}`,
    source: 'osm',
    name,
    brand,
    lat,
    lon,
    address: extractAddress(tags),
    openingHours: tags.opening_hours || null,
    externalStatus: null,
    fuels: extractFuels(tags),
    phone: tags.phone || tags['contact:phone'] || null,
    website: tags.website || tags['contact:website'] || null
  };
}

/**
 * Creates an OpenStreetMap Overpass API client with timeout and graceful fallback.
 */
export function createOverpassClient(options = {}) {
  const {
    endpoint = process.env.OVERPASS_ENDPOINT || DEFAULT_OVERPASS_ENDPOINT,
    timeoutMs = 15000,
    fetchFn = globalThis.fetch,
    logger = defaultLogger
  } = options;

  return {
    async fetchStations({ lat, lon, radius = 5000, requestLogger = logger } = {}) {
      const query = `[out:json][timeout:${Math.ceil(timeoutMs / 1000)}];(node["amenity"="fuel"](around:${radius},${lat},${lon});way["amenity"="fuel"](around:${radius},${lat},${lon});relation["amenity"="fuel"](around:${radius},${lat},${lon}););out center tags;`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'User-Agent': 'FuelCheckerBackend/1.0'
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal
        });

        if (!response.ok) {
          requestLogger.warn('Overpass API returned non-OK status', {
            status: response.status,
            statusText: response.statusText
          });
          return [];
        }

        const data = await response.json();
        const elements = Array.isArray(data?.elements) ? data.elements : [];
        const stations = elements.map(normalizeOverpassElement).filter(Boolean);

        requestLogger.info('Fetched stations from Overpass API', {
          lat,
          lon,
          radius,
          rawCount: elements.length,
          normalizedCount: stations.length
        });

        return stations;
      } catch (err) {
        requestLogger.error('Overpass API request failed', {
          error: err.name === 'AbortError' ? 'Request timed out' : err.message,
          lat,
          lon,
          radius
        });
        return [];
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

import { logger as defaultLogger } from '../logger.js';

export const DEFAULT_OVERPASS_MIRRORS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];

export const DEFAULT_OVERPASS_ENDPOINT = DEFAULT_OVERPASS_MIRRORS[0];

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
 * Creates an OpenStreetMap Overpass API client with sequential mirror fallback and timeout.
 */
export function createOverpassClient(options = {}) {
  const envEndpoint = process.env.OVERPASS_ENDPOINT;
  const {
    endpoints = options.endpoint
      ? [options.endpoint]
      : envEndpoint
        ? [envEndpoint, ...DEFAULT_OVERPASS_MIRRORS.filter((u) => u !== envEndpoint)]
        : DEFAULT_OVERPASS_MIRRORS,
    timeoutMs = 25000,
    fetchFn = globalThis.fetch,
    logger = defaultLogger
  } = options;

  const mirrorList = Array.isArray(endpoints) && endpoints.length > 0 ? endpoints : DEFAULT_OVERPASS_MIRRORS;

  return {
    getMirrors() {
      return [...mirrorList];
    },

    async fetchStations({ lat, lon, radius = 5000, requestLogger = logger } = {}) {
      const query = `[out:json][timeout:${Math.ceil(timeoutMs / 1000)}];(node["amenity"="fuel"](around:${radius},${lat},${lon});way["amenity"="fuel"](around:${radius},${lat},${lon});relation["amenity"="fuel"](around:${radius},${lat},${lon}););out center tags;`;

      for (const endpoint of mirrorList) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await fetchFn(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              'User-Agent': 'SamaraFuelChecker/1.0',
              Accept: 'application/json'
            },
            body: `data=${encodeURIComponent(query)}`,
            signal: controller.signal
          });

          if (!response.ok) {
            requestLogger.warn('Overpass mirror returned non-OK status', {
              mirror: endpoint,
              status: response.status,
              statusText: response.statusText
            });
            continue;
          }

          let data;
          try {
            data = await response.json();
          } catch (parseErr) {
            requestLogger.warn('Overpass mirror returned non-JSON response', {
              mirror: endpoint,
              error: parseErr.message
            });
            continue;
          }

          if (!data || !Array.isArray(data.elements)) {
            requestLogger.warn('Overpass mirror returned unexpected JSON structure', {
              mirror: endpoint
            });
            continue;
          }

          const stations = data.elements.map(normalizeOverpassElement).filter(Boolean);

          requestLogger.info('Fetched stations from Overpass API', {
            mirror: endpoint,
            lat,
            lon,
            radius,
            rawCount: data.elements.length,
            normalizedCount: stations.length
          });

          return stations;
        } catch (err) {
          requestLogger.warn('Overpass mirror request failed', {
            mirror: endpoint,
            error: err.name === 'AbortError' ? 'Request timed out' : err.message,
            lat,
            lon,
            radius
          });
        } finally {
          clearTimeout(timer);
        }
      }

      requestLogger.error('All Overpass mirrors failed', {
        mirrors: mirrorList,
        lat,
        lon,
        radius
      });
      return [];
    }
  };
}

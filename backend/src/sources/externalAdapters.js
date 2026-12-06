import { logger as defaultLogger } from '../logger.js';

/**
 * Normalizes Google Places API (New) businessStatus to internal externalStatus.
 */
function mapGoogleBusinessStatus(status) {
  if (status === 'OPERATIONAL') return 'OPERATIONAL';
  if (status === 'CLOSED_TEMPORARILY') return 'CLOSED_TEMPORARILY';
  if (status === 'CLOSED_PERMANENTLY') return 'CLOSED_PERMANENTLY';
  return null;
}

/**
 * Google Places API (New) adapter.
 * Docs: https://developers.google.com/maps/documentation/places/web-service/nearby-search
 */
export function createGooglePlacesAdapter(options = {}) {
  const {
    apiKey = process.env.GOOGLE_PLACES_API_KEY,
    timeoutMs = 10000,
    fetchFn = globalThis.fetch,
    logger = defaultLogger
  } = options;

  return {
    name: 'google_places',
    isEnabled: () => Boolean(apiKey),

    async fetchStations({ lat, lon, radius = 5000, requestLogger = logger } = {}) {
      if (!apiKey) {
        requestLogger.debug('Skipping Google Places adapter: GOOGLE_PLACES_API_KEY not set');
        return [];
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetchFn('https://places.googleapis.com/v1/places:searchNearby', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location,places.businessStatus,places.regularOpeningHours'
          },
          body: JSON.stringify({
            includedTypes: ['gas_station'],
            maxResultCount: 20,
            locationRestriction: {
              circle: {
                center: { latitude: lat, longitude: lon },
                radius: Math.min(50000, Math.max(100, radius))
              }
            }
          }),
          signal: controller.signal
        });

        if (!response.ok) {
          requestLogger.warn('Google Places API returned non-OK status', { status: response.status });
          return [];
        }

        const data = await response.json();
        const places = Array.isArray(data?.places) ? data.places : [];

        return places
          .filter((p) => p.location?.latitude != null && p.location?.longitude != null)
          .map((p) => ({
            id: `google:${p.id}`,
            source: 'google_places',
            name: p.displayName?.text || 'Gas Station',
            brand: null,
            lat: p.location.latitude,
            lon: p.location.longitude,
            address: p.formattedAddress || null,
            openingHours: p.regularOpeningHours?.openNow === true ? '24/7' : null,
            externalStatus: mapGoogleBusinessStatus(p.businessStatus),
            fuels: []
          }));
      } catch (err) {
        requestLogger.error('Google Places adapter failed', { error: err.message });
        return [];
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

/**
 * 2GIS Catalog API adapter.
 * Docs: https://docs.2gis.com/en/api/search/places/overview
 */
export function createTwoGisAdapter(options = {}) {
  const {
    apiKey = process.env.TWOGIS_API_KEY,
    timeoutMs = 10000,
    fetchFn = globalThis.fetch,
    logger = defaultLogger
  } = options;

  return {
    name: '2gis',
    isEnabled: () => Boolean(apiKey),

    async fetchStations({ lat, lon, radius = 5000, requestLogger = logger } = {}) {
      if (!apiKey) {
        requestLogger.debug('Skipping 2GIS adapter: TWOGIS_API_KEY not set');
        return [];
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const params = new URLSearchParams({
          q: 'АЗС',
          point: `${lon},${lat}`,
          radius: String(Math.min(40000, Math.max(100, radius))),
          type: 'branch',
          fields: 'items.point,items.address_name,items.schedule,items.flags',
          key: apiKey
        });

        const response = await fetchFn(`https://catalog.api.2gis.com/3.0/items?${params}`, {
          method: 'GET',
          signal: controller.signal
        });

        if (!response.ok) {
          requestLogger.warn('2GIS API returned non-OK status', { status: response.status });
          return [];
        }

        const data = await response.json();
        const items = Array.isArray(data?.result?.items) ? data.result.items : [];

        return items
          .filter((item) => item.point?.lat != null && item.point?.lon != null)
          .map((item) => ({
            id: `2gis:${item.id}`,
            source: '2gis',
            name: item.name || 'АЗС',
            brand: null,
            lat: item.point.lat,
            lon: item.point.lon,
            address: item.address_name || null,
            openingHours: item.schedule?.is_24x7 ? '24/7' : null,
            externalStatus: item.flags?.is_closed ? 'CLOSED_TEMPORARILY' : 'OPERATIONAL',
            fuels: []
          }));
      } catch (err) {
        requestLogger.error('2GIS adapter failed', { error: err.message });
        return [];
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

/**
 * Yandex Maps / Zapravki Search API adapter.
 */
export function createYandexAdapter(options = {}) {
  const {
    apiKey = process.env.YANDEX_API_KEY,
    timeoutMs = 10000,
    fetchFn = globalThis.fetch,
    logger = defaultLogger
  } = options;

  return {
    name: 'yandex',
    isEnabled: () => Boolean(apiKey),

    async fetchStations({ lat, lon, radius = 5000, requestLogger = logger } = {}) {
      if (!apiKey) {
        requestLogger.debug('Skipping Yandex adapter: YANDEX_API_KEY not set');
        return [];
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        // Convert radius in meters to approximate lat/lon span
        const degSpan = (radius / 111320) * 2;
        const params = new URLSearchParams({
          text: 'АЗС',
          type: 'biz',
          lang: 'ru_RU',
          ll: `${lon},${lat}`,
          spn: `${degSpan.toFixed(4)},${degSpan.toFixed(4)}`,
          rspn: '1',
          results: '50',
          apikey: apiKey
        });

        const response = await fetchFn(`https://search-maps.yandex.ru/v1/?${params}`, {
          method: 'GET',
          signal: controller.signal
        });

        if (!response.ok) {
          requestLogger.warn('Yandex Maps API returned non-OK status', { status: response.status });
          return [];
        }

        const data = await response.json();
        const features = Array.isArray(data?.features) ? data.features : [];

        return features
          .filter((f) => Array.isArray(f.geometry?.coordinates) && f.geometry.coordinates.length >= 2)
          .map((f) => {
            const [fLon, fLat] = f.geometry.coordinates;
            const meta = f.properties?.CompanyMetaData || {};
            return {
              id: `yandex:${meta.id || f.id || `${fLat},${fLon}`}`,
              source: 'yandex',
              name: meta.name || f.properties?.name || 'АЗС',
              brand: null,
              lat: fLat,
              lon: fLon,
              address: meta.address || null,
              openingHours: meta.Hours?.text === 'круглосуточно' ? '24/7' : null,
              externalStatus: 'OPERATIONAL',
              fuels: []
            };
          });
      } catch (err) {
        requestLogger.error('Yandex adapter failed', { error: err.message });
        return [];
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

/**
 * Creates the default list of external adapters.
 */
export function createExternalAdapters(options = {}) {
  return [
    createGooglePlacesAdapter(options),
    createTwoGisAdapter(options),
    createYandexAdapter(options)
  ];
}

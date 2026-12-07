import { logger as defaultLogger } from '../logger.js';
import { isInsideSamaraOblast } from '../samaraRegion.js';
import { evaluateOperationalStatus } from '../statusEngine.js';
import { createOverpassClient } from './overpass.js';
import { createExternalAdapters } from './externalAdapters.js';
import {
  enrichDrivingMetrics as defaultEnrichDrivingMetrics,
  enrichAddresses as defaultEnrichAddresses
} from './routingAndGeo.js';

const EARTH_RADIUS_METERS = 6371000;
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEDUP_DISTANCE_METERS = 50;

/**
 * Calculates great-circle distance between two coordinates in meters using the Haversine formula.
 */
export function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

/**
 * Normalizes a station name for fuzzy deduplication.
 */
function normalizeName(name) {
  if (!name) return '';
  return String(name)
    .toLowerCase()
    .replace(/["'«»„“]/g, '')
    .replace(/\b(азс|azs|gas station|petrol|fuel)\b/gi, '')
    .replace(/[^a-z0-9а-яё]+/gi, ' ')
    .trim();
}

/**
 * Checks whether two stations likely represent the same physical station.
 */
function areStationsDuplicate(a, b) {
  const dist = haversineDistanceMeters(a.lat, a.lon, b.lat, b.lon);
  if (dist > DEDUP_DISTANCE_METERS) return false;

  const nameA = normalizeName(a.name);
  const nameB = normalizeName(b.name);

  if (!nameA || !nameB) return dist <= 25;
  if (nameA === nameB) return true;
  if (nameA.includes(nameB) || nameB.includes(nameA)) return true;
  return dist <= 20;
}

/**
 * Merges an incoming station record into an existing canonical station record.
 */
function mergeStationRecord(existing, incoming) {
  const sources = new Set([...(existing.sources || [existing.source]), incoming.source]);
  const fuels = new Set([...(existing.fuels || []), ...(incoming.fuels || [])]);

  const hasExtRating = typeof existing.rating === 'number';
  const hasIncRating = typeof incoming.rating === 'number';

  return {
    ...existing,
    brand: existing.brand || incoming.brand || null,
    address: existing.address || incoming.address || null,
    openingHours: existing.openingHours || incoming.openingHours || null,
    externalStatus: incoming.externalStatus || existing.externalStatus || null,
    phone: existing.phone || incoming.phone || null,
    website: existing.website || incoming.website || null,
    rating: hasExtRating ? existing.rating : (hasIncRating ? incoming.rating : null),
    ratingCount: hasExtRating ? (existing.ratingCount ?? 1) : (hasIncRating ? (incoming.ratingCount ?? 1) : 0),
    ratingSource: hasExtRating ? (existing.ratingSource || existing.source) : (hasIncRating ? (incoming.ratingSource || incoming.source) : 'none'),
    fuels: Array.from(fuels).sort(),
    sources: Array.from(sources)
  };
}

/**
 * Combines an optional external rating with crowdsourced user ratings.
 */
export function combineStationRatings(station, userRatingInfo) {
  const extRating = typeof station?.rating === 'number' && Number.isFinite(station.rating) ? station.rating : null;
  const extCount = extRating !== null ? (Number.isFinite(station?.ratingCount) && station.ratingCount > 0 ? station.ratingCount : 1) : 0;
  const extSource = station?.ratingSource || station?.source || 'external';

  const userRating = userRatingInfo?.rating ?? null;
  const userCount = userRatingInfo?.ratingCount ?? 0;

  if (extRating !== null && userRating !== null && userCount > 0) {
    const totalCount = extCount + userCount;
    const weighted = (extRating * extCount + userRating * userCount) / totalCount;
    return {
      rating: Math.round(weighted * 10) / 10,
      ratingCount: totalCount,
      ratingSource: `${extSource}+users`
    };
  }

  if (userRating !== null && userCount > 0) {
    return {
      rating: userRating,
      ratingCount: userCount,
      ratingSource: 'users'
    };
  }

  if (extRating !== null) {
    return {
      rating: Math.round(extRating * 10) / 10,
      ratingCount: extCount,
      ratingSource: extSource
    };
  }

  return {
    rating: null,
    ratingCount: 0,
    ratingSource: 'none'
  };
}

/**
 * Deduplicates an array of station records by proximity and name similarity.
 */
export function deduplicateStations(stations) {
  const merged = [];

  for (const station of stations) {
    const matchIdx = merged.findIndex((existing) => areStationsDuplicate(existing, station));
    if (matchIdx === -1) {
      merged.push({
        ...station,
        sources: station.sources ? [...station.sources] : [station.source],
        fuels: station.fuels ? [...station.fuels] : []
      });
    } else {
      merged[matchIdx] = mergeStationRecord(merged[matchIdx], station);
    }
  }

  return merged;
}

/**
 * Creates the station aggregator combining Overpass, external adapters, caching, and statusEngine.
 */
export function createAggregator(options = {}) {
  const {
    overpassClient = createOverpassClient(),
    externalAdapters = createExternalAdapters(),
    reportStore,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    logger = defaultLogger,
    routingGeo = {
      enrichDrivingMetrics: defaultEnrichDrivingMetrics,
      enrichAddresses: defaultEnrichAddresses
    },
    disableExternalEnrichment = false
  } = options;

  const overpassCache = new Map();
  const knownStations = new Map();

  function getCacheKey(lat, lon, radius) {
    return `${lat.toFixed(3)}:${lon.toFixed(3)}:${Math.round(radius / 100) * 100}`;
  }

  async function getOverpassStationsCached({ lat, lon, radius, requestLogger, nowMs }) {
    const key = getCacheKey(lat, lon, radius);
    const cached = overpassCache.get(key);
    if (cached && nowMs - cached.timestamp < cacheTtlMs) {
      requestLogger.debug('Overpass cache hit', { key, count: cached.stations.length });
      return { stations: cached.stations, cacheHit: true };
    }

    const stations = await overpassClient.fetchStations({ lat, lon, radius, requestLogger });
    if (stations.length > 0) {
      overpassCache.set(key, { timestamp: nowMs, stations });
    }
    return { stations, cacheHit: false };
  }

  return {
    async findNearbyStations({
      lat,
      lon,
      radius = 5000,
      onlyWorking = false,
      fuel = '',
      now = new Date(),
      requestLogger = logger
    }) {
      const nowDate = now instanceof Date ? now : new Date(now);
      const nowMs = nowDate.getTime();

      const overpassPromise = getOverpassStationsCached({ lat, lon, radius, requestLogger, nowMs });
      const adapterPromises = externalAdapters.map((adapter) =>
        adapter.fetchStations({ lat, lon, radius, requestLogger })
      );

      const [overpassResult, ...adapterResults] = await Promise.all([
        overpassPromise,
        ...adapterPromises
      ]);

      const rawStations = [
        ...overpassResult.stations,
        ...adapterResults.flat()
      ].filter((station) => isInsideSamaraOblast(station.lat, station.lon));

      const deduped = deduplicateStations(rawStations);

      const enriched = deduped.map((station) => {
        knownStations.set(station.id, station);
        const reports = reportStore ? reportStore.getReports(station.id, { now: nowDate }) : [];
        const statusInfo = evaluateOperationalStatus({
          openingHours: station.openingHours,
          externalStatus: station.externalStatus,
          reports,
          comments: station.comments || [],
          recentOrdersCount: station.recentOrdersCount || 0,
          stationMeta: {
            hasBrand: Boolean(station.brand),
            brand: station.brand || station.name || null,
            hasPhoneOrWebsite: Boolean(station.phone || station.website),
            fuelsCount: (station.fuels || []).length
          },
          sourcesCount: (station.sources || [station.source]).length,
          now: nowDate
        });
        const userRatingInfo = reportStore ? reportStore.getStationRating(station.id) : null;
        const ratingInfo = combineStationRatings(station, userRatingInfo);

        const yandexMapsUrl =
          'https://yandex.ru/maps/?ll=' +
          station.lon +
          ',' +
          station.lat +
          '&z=16&text=' +
          encodeURIComponent(station.name + ' АЗС');
        const twoGisUrl =
          'https://2gis.ru/search/' +
          encodeURIComponent(station.name + ' АЗС') +
          '?m=' +
          station.lon +
          '%2C' +
          station.lat +
          '%2F16';

        return {
          ...station,
          distanceMeters: haversineDistanceMeters(lat, lon, station.lat, station.lon),
          status: statusInfo.status,
          isWorking: statusInfo.isWorking,
          confidence: statusInfo.confidence,
          reasons: statusInfo.reasons,
          lastReportedAt: statusInfo.lastReportedAt,
          reportCount: statusInfo.reportCount,
          rating: ratingInfo.rating,
          ratingCount: ratingInfo.ratingCount,
          ratingSource: ratingInfo.ratingSource,
          yandexMapsUrl,
          twoGisUrl,
          fuelUnverified: false
        };
      });

      const fuelFilter = typeof fuel === 'string' ? fuel.trim().toLowerCase() : '';

      const filtered = [];
      for (const station of enriched) {
        if (onlyWorking && !station.isWorking) continue;
        if (fuelFilter) {
          const fuels = station.fuels || [];
          if (fuels.length > 0) {
            const hasFuel = fuels.some((f) => {
              const fl = f.toLowerCase();
              return fl === fuelFilter || fl === `octane_${fuelFilter}`;
            });
            if (!hasFuel) continue;
            filtered.push({ ...station, fuelUnverified: false });
          } else {
            // Keep city-center stations missing OSM fuel:* tags instead of returning 0 results
            filtered.push({ ...station, fuelUnverified: true });
          }
        } else {
          filtered.push(station);
        }
      }

      filtered.sort((a, b) => {
        if (a.fuelUnverified !== b.fuelUnverified) {
          return a.fuelUnverified ? 1 : -1;
        }
        return a.distanceMeters - b.distanceMeters;
      });

      let finalStations = filtered;
      if (!disableExternalEnrichment && finalStations.length > 0) {
        if (typeof routingGeo?.enrichDrivingMetrics === 'function') {
          finalStations = await routingGeo.enrichDrivingMetrics({
            originLat: lat,
            originLon: lon,
            stations: finalStations,
            logger: requestLogger
          });
        }
        if (typeof routingGeo?.enrichAddresses === 'function') {
          finalStations = await routingGeo.enrichAddresses({
            stations: finalStations,
            logger: requestLogger
          });
        }
      }

      return {
        stations: finalStations,
        meta: {
          cacheHit: overpassResult.cacheHit,
          totalBeforeFilter: enriched.length,
          activeSources: [
            'osm',
            ...externalAdapters.filter((a) => a.isEnabled()).map((a) => a.name)
          ]
        }
      };
    },

    getKnownStation(stationId) {
      return knownStations.get(stationId) || null;
    },

    clearCache() {
      overpassCache.clear();
    }
  };
}

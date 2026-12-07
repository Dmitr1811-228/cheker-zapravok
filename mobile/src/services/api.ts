import { Platform } from 'react-native';
import type {
  NearbyResponse,
  OperationalStatus,
  ReportPayload,
  ReportResponse,
  Station,
} from '../types/station';
import { logger } from '../utils/logger';
import type { FuelFilterValue } from '../utils/stationFilters';

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Resolves the default backend base URL depending on runtime platform and env configuration.
 */
export function getDefaultApiBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }
  return Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000';
}

export const API_BASE_URL = getDefaultApiBaseUrl();

export interface FetchNearbyParams {
  lat: number;
  lon: number;
  radius?: number;
  onlyWorking?: boolean;
  fuel?: FuelFilterValue | string;
  baseUrl?: string;
  timeoutMs?: number;
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeFuelParam(fuel?: string): string | undefined {
  if (!fuel || fuel === 'ALL') {
    return undefined;
  }
  if (fuel === 'DIESEL') return 'diesel';
  if (fuel === 'LPG') return 'lpg';
  return fuel.toLowerCase();
}

function mapBackendStatus(raw?: string): OperationalStatus {
  switch (raw) {
    case 'WORKING':
      return 'WORKING';
    case 'PROBABLY_WORKING':
    case 'LIKELY_WORKING':
      return 'LIKELY_WORKING';
    case 'PROBABLY_CLOSED':
    case 'LIKELY_CLOSED':
      return 'LIKELY_CLOSED';
    case 'CLOSED':
      return 'CLOSED';
    default:
      return 'UNKNOWN';
  }
}

function normalizeBackendStation(raw: any): Station {
  const operational = raw?.operational ?? {};
  return {
    id: String(raw?.id ?? ''),
    name: String(raw?.name ?? 'АЗС'),
    brand: raw?.brand ?? undefined,
    address: raw?.address ?? undefined,
    lat: Number(raw?.lat ?? 0),
    lon: Number(raw?.lon ?? 0),
    distanceMeters: Number(raw?.distanceMeters ?? 0),
    status: mapBackendStatus(operational.status ?? raw?.status),
    confidence: Number(operational.confidence ?? raw?.confidence ?? 0),
    reasons: Array.isArray(operational.reasons)
      ? operational.reasons
      : Array.isArray(raw?.reasons)
        ? raw.reasons
        : [],
    fuels: Array.isArray(raw?.fuelTypes)
      ? raw.fuelTypes
      : Array.isArray(raw?.fuels)
        ? raw.fuels
        : [],
    openingHours: raw?.openingHours ?? undefined,
    is24h:
      typeof raw?.is24h === 'boolean'
        ? raw.is24h
        : typeof raw?.openingHours === 'string' && /24\s*\/\s*7/i.test(raw.openingHours),
    lastUpdated: operational.lastReportedAt ?? raw?.lastUpdated ?? undefined,
    sources: Array.isArray(raw?.sources)
      ? raw.sources
      : raw?.source
        ? [String(raw.source)]
        : undefined,
    rating:
      raw?.rating === null
        ? null
        : typeof raw?.rating === 'number' && Number.isFinite(raw.rating)
          ? raw.rating
          : undefined,
    ratingCount:
      typeof raw?.ratingCount === 'number' && Number.isFinite(raw.ratingCount)
        ? raw.ratingCount
        : undefined,
    ratingSource:
      typeof raw?.ratingSource === 'string' && raw.ratingSource.length > 0
        ? raw.ratingSource
        : undefined,
    yandexMapsUrl:
      typeof raw?.yandexMapsUrl === 'string' && raw.yandexMapsUrl.length > 0
        ? raw.yandexMapsUrl
        : undefined,
    fuelUnverified:
      typeof raw?.fuelUnverified === 'boolean' ? raw.fuelUnverified : undefined,
    driveTimeMinutes:
      raw?.driveTimeMinutes === null
        ? null
        : typeof raw?.driveTimeMinutes === 'number' && Number.isFinite(raw.driveTimeMinutes)
          ? raw.driveTimeMinutes
          : undefined,
    routeDistanceMeters:
      raw?.routeDistanceMeters === null
        ? null
        : typeof raw?.routeDistanceMeters === 'number' && Number.isFinite(raw.routeDistanceMeters)
          ? raw.routeDistanceMeters
          : undefined,
    trafficNote:
      typeof raw?.trafficNote === 'string' && raw.trafficNote.trim().length > 0
        ? raw.trafficNote.trim()
        : undefined,
  };
}

function normalizeNearbyResponse(
  raw: any,
  fallbackLat: number,
  fallbackLon: number,
  fallbackRadius: number,
): NearbyResponse {
  const stations = Array.isArray(raw?.stations) ? raw.stations.map(normalizeBackendStation) : [];
  const meta = raw?.meta ?? {};
  return {
    stations,
    total: Number(raw?.total ?? meta.total ?? stations.length),
    center: raw?.center ?? {
      lat: Number(meta.lat ?? fallbackLat),
      lon: Number(meta.lon ?? fallbackLon),
    },
    radiusMeters: Number(raw?.radiusMeters ?? meta.radius ?? fallbackRadius),
    generatedAt: raw?.generatedAt ?? meta.fetchedAt,
  };
}

/**
 * Fetches nearby fuel stations from the backend API.
 */
export async function fetchNearbyStations({
  lat,
  lon,
  radius = 5000,
  onlyWorking = false,
  fuel,
  baseUrl = API_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: FetchNearbyParams): Promise<NearbyResponse> {
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    radius: String(radius),
    onlyWorking: String(onlyWorking),
  });

  const normalizedFuel = normalizeFuelParam(fuel);
  if (normalizedFuel) {
    params.set('fuel', normalizedFuel);
  }

  const cleanBase = baseUrl.replace(/\/+$/, '');
  const url = `${cleanBase}/api/stations/nearby?${params.toString()}`;
  const startedAt = Date.now();

  logger.info('API', 'Fetching nearby stations', { lat, lon, radius, onlyWorking, fuel: normalizedFuel });

  try {
    const response = await fetchWithTimeout(url, { method: 'GET' }, timeoutMs);
    const durationMs = Date.now() - startedAt;

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      logger.error('API', 'Nearby stations request failed', {
        status: response.status,
        durationMs,
        body: text.slice(0, 200),
      });
      throw new Error(`Ошибка сервера (${response.status})`);
    }

    const raw = await response.json();
    const data = normalizeNearbyResponse(raw, lat, lon, radius);
    logger.info('API', 'Nearby stations loaded', {
      count: data.stations.length,
      durationMs,
    });
    return data;
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const isAbort = error instanceof Error && error.name === 'AbortError';
    const message = isAbort
      ? 'Превышено время ожидания ответа сервера'
      : error instanceof Error
        ? error.message
        : 'Неизвестная ошибка сети';

    logger.error('API', 'Nearby stations error', { message, durationMs, url });
    throw new Error(message);
  }
}

/**
 * Submits a crowdsourced operational status report for a specific fuel station.
 */
export async function submitStationReport(
  stationId: string,
  payload: ReportPayload,
  baseUrl: string = API_BASE_URL,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<ReportResponse> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const url = `${cleanBase}/api/stations/${encodeURIComponent(stationId)}/report`;
  const startedAt = Date.now();

  logger.info('API', 'Submitting station report', { stationId, status: payload.status });

  try {
    const backendPayload = {
      status: payload.status.toLowerCase(),
      comment: payload.comment,
      fuelTypes: payload.fuelType
        ? { [payload.fuelType.toLowerCase()]: payload.status !== 'NO_FUEL' }
        : undefined,
      ...(typeof payload.rating === 'number' ? { rating: payload.rating } : {}),
    };
    const response = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(backendPayload),
      },
      timeoutMs,
    );

    const durationMs = Date.now() - startedAt;

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      logger.error('API', 'Station report failed', {
        stationId,
        status: response.status,
        durationMs,
        body: text.slice(0, 200),
      });
      throw new Error(`Не удалось отправить отчёт (${response.status})`);
    }

    const raw = (await response.json()) as any;
    const data: ReportResponse = {
      ok: Boolean(raw?.ok ?? true),
      stationId,
      updatedStatus: mapBackendStatus(raw?.stationStatus?.status ?? raw?.updatedStatus),
      confidence: Number(raw?.stationStatus?.confidence ?? raw?.updatedConfidence ?? raw?.confidence ?? 0),
      updatedRating:
        raw?.updatedRating === null
          ? null
          : typeof raw?.updatedRating === 'number' && Number.isFinite(raw.updatedRating)
            ? raw.updatedRating
            : typeof raw?.stationRating?.rating === 'number' && Number.isFinite(raw.stationRating.rating)
              ? raw.stationRating.rating
              : undefined,
      updatedRatingCount:
        typeof raw?.updatedRatingCount === 'number' && Number.isFinite(raw.updatedRatingCount)
          ? raw.updatedRatingCount
          : typeof raw?.stationRating?.ratingCount === 'number' && Number.isFinite(raw.stationRating.ratingCount)
            ? raw.stationRating.ratingCount
            : undefined,
    };
    logger.info('API', 'Station report accepted', {
      stationId,
      updatedStatus: data.updatedStatus,
      durationMs,
    });
    return data;
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const isAbort = error instanceof Error && error.name === 'AbortError';
    const message = isAbort
      ? 'Превышено время ожидания при отправке отчёта'
      : error instanceof Error
        ? error.message
        : 'Ошибка сети при отправке отчёта';

    logger.error('API', 'Station report error', { stationId, message, durationMs });
    throw new Error(message);
  }
}

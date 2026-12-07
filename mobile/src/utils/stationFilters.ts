import type { OperationalStatus, Station } from '../types/station';

export type FuelFilterValue = 'ALL' | '92' | '95' | 'DIESEL' | 'LPG';

export interface StatusMeta {
  label: string;
  color: string;
  bgColor: string;
  textColor: string;
}

export interface StationFilterOptions {
  onlyWorking?: boolean;
  fuelType?: FuelFilterValue;
  query?: string;
}

const STATUS_META_MAP: Record<OperationalStatus, StatusMeta> = {
  WORKING: {
    label: 'Работает',
    color: '#16A34A',
    bgColor: '#DCFCE7',
    textColor: '#166534',
  },
  LIKELY_WORKING: {
    label: 'Вероятно работает',
    color: '#0D9488',
    bgColor: '#CCFBF1',
    textColor: '#115E59',
  },
  UNKNOWN: {
    label: 'Нет данных',
    color: '#64748B',
    bgColor: '#F1F5F9',
    textColor: '#334155',
  },
  LIKELY_CLOSED: {
    label: 'Вероятно закрыта',
    color: '#D97706',
    bgColor: '#FEF3C7',
    textColor: '#92400E',
  },
  CLOSED: {
    label: 'Закрыта',
    color: '#DC2626',
    bgColor: '#FEE2E2',
    textColor: '#991B1B',
  },
};

const FUEL_MATCHERS: Record<Exclude<FuelFilterValue, 'ALL'>, string[]> = {
  '92': ['92', 'ai92', 'ai-92', 'аи92', 'аи-92', 'octane_92'],
  '95': ['95', 'ai95', 'ai-95', 'аи95', 'аи-95', 'octane_95'],
  DIESEL: ['diesel', 'dt', 'дт', 'дизель'],
  LPG: ['lpg', 'gas', 'газ', 'пропан', 'метан', 'cng'],
};

/**
 * Returns Russian display label and badge colors for a station operational status.
 */
export function getStatusMeta(status: OperationalStatus): StatusMeta {
  return STATUS_META_MAP[status] ?? STATUS_META_MAP.UNKNOWN;
}

/**
 * Returns true if the station is considered working or likely working.
 */
export function isStationWorking(status: OperationalStatus): boolean {
  return status === 'WORKING' || status === 'LIKELY_WORKING';
}

/**
 * Formats distance in meters into a concise Russian string (e.g. "350 м", "1.4 км").
 */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) {
    return '—';
  }
  if (meters < 1000) {
    return `${Math.round(meters)} м`;
  }
  return `${(meters / 1000).toFixed(1)} км`;
}

/**
 * Formats estimated driving time and optional route distance into a badge string
 * (e.g. "🚗 ~6 мин (3.2 км по дорогам)"), or returns null when unavailable.
 */
export function formatDriveTime(
  minutes?: number | null,
  routeDistanceMeters?: number | null,
): string | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }
  const roundedMinutes = Math.max(1, Math.round(minutes));
  if (
    typeof routeDistanceMeters === 'number' &&
    Number.isFinite(routeDistanceMeters) &&
    routeDistanceMeters > 0
  ) {
    return `🚗 ~${roundedMinutes} мин (${formatDistance(routeDistanceMeters)} по дорогам)`;
  }
  return `🚗 ~${roundedMinutes} мин`;
}

/**
 * Normalizes confidence (0..1 or 0..100) into a percentage string (e.g. "85%").
 */
export function formatConfidence(confidence: number): string {
  if (!Number.isFinite(confidence) || confidence < 0) {
    return '0%';
  }
  const pct = confidence <= 1 && confidence > 0 ? confidence * 100 : confidence;
  const clamped = Math.min(100, Math.max(0, Math.round(pct)));
  return `${clamped}%`;
}

/**
 * Formats station rating and review count for display (e.g. "★ 4.6 (12)" or "Нет оценок").
 */
export function formatRating(rating?: number | null, ratingCount?: number): string {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0) {
    return 'Нет оценок';
  }
  const formatted = rating.toFixed(1);
  if (typeof ratingCount === 'number' && Number.isFinite(ratingCount) && ratingCount > 0) {
    return `★ ${formatted} (${Math.round(ratingCount)})`;
  }
  return `★ ${formatted}`;
}

/**
 * Formats raw fuel code into a user-friendly Russian label.
 */
export function formatFuelLabel(fuel: string): string {
  const normalized = fuel.trim().toLowerCase();
  if (normalized === 'cng' || normalized === 'метан') return 'Метан';
  if (FUEL_MATCHERS['92'].includes(normalized)) return 'АИ-92';
  if (FUEL_MATCHERS['95'].includes(normalized)) return 'АИ-95';
  if (FUEL_MATCHERS.DIESEL.includes(normalized)) return 'Дизель';
  if (FUEL_MATCHERS.LPG.includes(normalized)) return 'Газ (LPG)';
  if (['98', 'ai98', 'ai-98', 'аи98', 'аи-98', 'octane_98'].includes(normalized)) return 'АИ-98';
  if (['100', 'ai100', 'ai-100', 'аи100', 'аи-100', 'octane_100'].includes(normalized)) return 'АИ-100';
  return fuel.toUpperCase();
}

/**
 * Checks whether a station's fuel list matches the selected fuel filter.
 */
export function matchesFuelFilter(fuels: string[], fuelType: FuelFilterValue): boolean {
  if (fuelType === 'ALL') {
    return true;
  }
  const accepted = FUEL_MATCHERS[fuelType];
  return fuels.some((fuel) => {
    const normalized = fuel.trim().toLowerCase();
    return accepted.some((token) => normalized === token || normalized.includes(token));
  });
}

/**
 * Filters stations by working status, fuel type, and optional text query (name, brand, address).
 */
export function filterStations(
  stations: Station[],
  options: StationFilterOptions = {},
): Station[] {
  const { onlyWorking = false, fuelType = 'ALL', query = '' } = options;
  const normalizedQuery = query.trim().toLowerCase();

  return stations.filter((station) => {
    if (onlyWorking && !isStationWorking(station.status)) {
      return false;
    }
    if (!matchesFuelFilter(station.fuels ?? [], fuelType)) {
      return false;
    }
    if (normalizedQuery.length > 0) {
      const haystack = [station.name, station.brand ?? '', station.address ?? '']
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Returns a new array of stations sorted by ascending distanceMeters.
 */
export function sortStationsByDistance(stations: Station[]): Station[] {
  return [...stations].sort((a, b) => a.distanceMeters - b.distanceMeters);
}

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Station } from '../src/types/station.ts';
import { Logger, MAX_LOG_ENTRIES } from '../src/utils/logger.ts';
import {
  filterStations,
  formatConfidence,
  formatDistance,
  formatDriveTime,
  formatFuelLabel,
  formatRating,
  getStatusMeta,
  sortStationsByDistance,
} from '../src/utils/stationFilters.ts';

const SAMPLE_STATIONS: Station[] = [
  {
    id: 'st-1',
    name: 'Лукойл №12',
    brand: 'Лукойл',
    address: 'ул. Тверская, 10',
    lat: 55.76,
    lon: 37.61,
    distanceMeters: 1420,
    status: 'WORKING',
    confidence: 92,
    reasons: ['24/7', 'Подтверждено водителями'],
    fuels: ['92', '95', 'diesel'],
  },
  {
    id: 'st-2',
    name: 'Газпромнефть Центр',
    brand: 'Газпромнефть',
    address: 'Ленинградский пр-т, 45',
    lat: 55.78,
    lon: 37.55,
    distanceMeters: 350,
    status: 'LIKELY_WORKING',
    confidence: 0.78,
    reasons: ['Открыта по расписанию'],
    fuels: ['95', 'lpg'],
  },
  {
    id: 'st-3',
    name: 'Роснефть Восток',
    brand: 'Роснефть',
    address: 'Шоссе Энтузиастов, 8',
    lat: 55.75,
    lon: 37.7,
    distanceMeters: 2800,
    status: 'CLOSED',
    confidence: 88,
    reasons: ['Закрыто на ремонт'],
    fuels: ['92', 'diesel'],
  },
  {
    id: 'st-4',
    name: 'АЗС Нефтьмагистраль',
    brand: 'Нефтьмагистраль',
    address: 'ул. Профсоюзная, 22',
    lat: 55.68,
    lon: 37.56,
    distanceMeters: 990,
    status: 'UNKNOWN',
    confidence: 35,
    reasons: [],
    fuels: ['92', '95', 'lpg'],
  },
];

describe('formatDistance', () => {
  it('formats distances under 1000m in meters', () => {
    assert.equal(formatDistance(350), '350 м');
    assert.equal(formatDistance(0), '0 м');
    assert.equal(formatDistance(999.4), '999 м');
  });

  it('formats distances >= 1000m in kilometers with 1 decimal', () => {
    assert.equal(formatDistance(1000), '1.0 км');
    assert.equal(formatDistance(1420), '1.4 км');
    assert.equal(formatDistance(2850), '2.9 км');
  });

  it('handles invalid or negative distances', () => {
    assert.equal(formatDistance(-10), '—');
    assert.equal(formatDistance(Number.NaN), '—');
  });
});

describe('formatDriveTime', () => {
  it('formats drive time with route distance in km or meters', () => {
    assert.equal(formatDriveTime(6, 3200), '🚗 ~6 мин (3.2 км по дорогам)');
    assert.equal(formatDriveTime(2.4, 850), '🚗 ~2 мин (850 м по дорогам)');
  });

  it('formats drive time without route distance when unavailable', () => {
    assert.equal(formatDriveTime(6), '🚗 ~6 мин');
    assert.equal(formatDriveTime(0.4, null), '🚗 ~1 мин');
    assert.equal(formatDriveTime(5, 0), '🚗 ~5 мин');
  });

  it('returns null when drive time is unavailable or invalid', () => {
    assert.equal(formatDriveTime(null, 3200), null);
    assert.equal(formatDriveTime(undefined, undefined), null);
    assert.equal(formatDriveTime(0, 1000), null);
    assert.equal(formatDriveTime(-3, 1000), null);
    assert.equal(formatDriveTime(Number.NaN, 1000), null);
  });
});

describe('formatConfidence', () => {
  it('formats both 0..1 ratios and 0..100 percentages', () => {
    assert.equal(formatConfidence(0.78), '78%');
    assert.equal(formatConfidence(92), '92%');
    assert.equal(formatConfidence(120), '100%');
    assert.equal(formatConfidence(-5), '0%');
  });
});

describe('formatRating', () => {
  it('formats rating with count and handles missing ratings', () => {
    assert.equal(formatRating(4.6, 12), '★ 4.6 (12)');
    assert.equal(formatRating(5, 1), '★ 5.0 (1)');
    assert.equal(formatRating(4.2), '★ 4.2');
    assert.equal(formatRating(null, 0), 'Нет оценок');
    assert.equal(formatRating(undefined, undefined), 'Нет оценок');
    assert.equal(formatRating(0, 0), 'Нет оценок');
  });
});

describe('formatFuelLabel', () => {
  it('translates fuel codes to Russian labels', () => {
    assert.equal(formatFuelLabel('diesel'), 'Дизель');
    assert.equal(formatFuelLabel('octane_92'), 'АИ-92');
    assert.equal(formatFuelLabel('octane_95'), 'АИ-95');
    assert.equal(formatFuelLabel('octane_98'), 'АИ-98');
    assert.equal(formatFuelLabel('octane_100'), 'АИ-100');
    assert.equal(formatFuelLabel('lpg'), 'Газ (LPG)');
    assert.equal(formatFuelLabel('cng'), 'Метан');
  });
});

describe('getStatusMeta', () => {
  it('returns Russian labels for all operational statuses', () => {
    assert.equal(getStatusMeta('WORKING').label, 'Работает');
    assert.equal(getStatusMeta('LIKELY_WORKING').label, 'Вероятно работает');
    assert.equal(getStatusMeta('UNKNOWN').label, 'Нет данных');
    assert.equal(getStatusMeta('LIKELY_CLOSED').label, 'Вероятно закрыта');
    assert.equal(getStatusMeta('CLOSED').label, 'Закрыта');
  });
});

describe('filterStations', () => {
  it('filters onlyWorking stations (WORKING and LIKELY_WORKING)', () => {
    const result = filterStations(SAMPLE_STATIONS, { onlyWorking: true });
    assert.deepEqual(
      result.map((s) => s.id),
      ['st-1', 'st-2'],
    );
  });

  it('filters by fuel type', () => {
    assert.deepEqual(
      filterStations(SAMPLE_STATIONS, { fuelType: 'DIESEL' }).map((s) => s.id),
      ['st-1', 'st-3'],
    );
    assert.deepEqual(
      filterStations(SAMPLE_STATIONS, { fuelType: 'LPG' }).map((s) => s.id),
      ['st-2', 'st-4'],
    );
    assert.deepEqual(
      filterStations(SAMPLE_STATIONS, { fuelType: '92' }).map((s) => s.id),
      ['st-1', 'st-3', 'st-4'],
    );
    assert.equal(filterStations(SAMPLE_STATIONS, { fuelType: 'ALL' }).length, 4);
  });

  it('combines onlyWorking, fuelType, and search query', () => {
    const result = filterStations(SAMPLE_STATIONS, {
      onlyWorking: true,
      fuelType: '95',
      query: 'тверская',
    });
    assert.deepEqual(
      result.map((s) => s.id),
      ['st-1'],
    );
  });
});

describe('sortStationsByDistance', () => {
  it('sorts stations by distanceMeters ascending without mutating input', () => {
    const sorted = sortStationsByDistance(SAMPLE_STATIONS);
    assert.deepEqual(
      sorted.map((s) => s.id),
      ['st-2', 'st-4', 'st-1', 'st-3'],
    );
    assert.equal(SAMPLE_STATIONS[0].id, 'st-1');
  });
});

describe('Logger ring buffer', () => {
  it('keeps at most MAX_LOG_ENTRIES (200) in memory', () => {
    const log = new Logger();
    assert.equal(MAX_LOG_ENTRIES, 200);

    for (let i = 1; i <= 250; i += 1) {
      log.info('Test', `Message ${i}`, { index: i });
    }

    const entries = log.getEntries();
    assert.equal(entries.length, 200);
    assert.equal(entries[0].message, 'Message 51');
    assert.equal(entries[199].message, 'Message 250');
  });

  it('exports formatted text and supports clear and subscribe', () => {
    const log = new Logger(10);
    let notifications = 0;
    const unsubscribe = log.subscribe(() => {
      notifications += 1;
    });

    log.warn('GPS', 'Permission denied');
    log.error('API', 'Timeout', { ms: 10000 });

    assert.equal(notifications, 2);
    const exported = log.exportAsText();
    assert.match(exported, /\[WARN\] \[GPS\] Permission denied/);
    assert.match(exported, /\[ERROR\] \[API\] Timeout \{"ms":10000\}/);

    log.clear();
    assert.equal(log.getEntries().length, 0);
    assert.equal(notifications, 3);
    unsubscribe();
  });
});

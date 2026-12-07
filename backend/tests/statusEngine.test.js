import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpeningHours, evaluateOperationalStatus, REPORT_TTL_MS } from '../src/statusEngine.js';

describe('parseOpeningHours', () => {
  it('handles 24/7 schedule with Russian reason', () => {
    const res = parseOpeningHours('24/7', new Date('2026-12-06T03:30:00'));
    assert.equal(res.isOpen, true);
    assert.equal(res.is247, true);
    assert.equal(res.reason, 'Работает круглосуточно (24/7)');
  });

  it('handles Mo-Su 06:00-22:00 inside and outside hours with Russian reasons', () => {
    const openTime = new Date('2026-12-06T12:00:00');
    const closedTime = new Date('2026-12-06T23:00:00');

    const openRes = parseOpeningHours('Mo-Su 06:00-22:00', openTime);
    assert.equal(openRes.isOpen, true);
    assert.match(openRes.reason, /^Открыто по расписанию:/);
    assert.equal(openRes.minutesUntilClose, 600);

    const closedRes = parseOpeningHours('Mo-Su 06:00-22:00', closedTime);
    assert.equal(closedRes.isOpen, false);
    assert.match(closedRes.reason, /^Закрыто по расписанию:/);
  });

  it('handles weekday and weekend schedules', () => {
    const schedule = 'Mo-Fr 08:00-20:00; Sa-Su 09:00-18:00';
    // Monday 2026-12-07
    assert.equal(parseOpeningHours(schedule, new Date('2026-12-07T08:30:00')).isOpen, true);
    assert.equal(parseOpeningHours(schedule, new Date('2026-12-07T20:30:00')).isOpen, false);
    // Sunday 2026-12-06
    assert.equal(parseOpeningHours(schedule, new Date('2026-12-06T08:30:00')).isOpen, false);
    assert.equal(parseOpeningHours(schedule, new Date('2026-12-06T15:00:00')).isOpen, true);
    assert.equal(parseOpeningHours(schedule, new Date('2026-12-06T18:30:00')).isOpen, false);
  });

  it('handles overnight ranges like 22:00-06:00 and Mo-Fr 22:00-06:00', () => {
    assert.equal(parseOpeningHours('22:00-06:00', new Date('2026-12-06T23:30:00')).isOpen, true);
    assert.equal(parseOpeningHours('22:00-06:00', new Date('2026-12-06T04:15:00')).isOpen, true);
    assert.equal(parseOpeningHours('22:00-06:00', new Date('2026-12-06T12:00:00')).isOpen, false);

    // Saturday 2026-12-05 03:00 is continuation of Friday night Mo-Fr 22:00-06:00
    assert.equal(parseOpeningHours('Mo-Fr 22:00-06:00', new Date('2026-12-05T03:00:00')).isOpen, true);
    // Saturday 2026-12-05 23:00 is closed because Saturday is not in Mo-Fr
    assert.equal(parseOpeningHours('Mo-Fr 22:00-06:00', new Date('2026-12-05T23:00:00')).isOpen, false);
  });

  it('handles explicit day off overrides with Russian reason', () => {
    const schedule = 'Mo-Su 08:00-20:00; Su off';
    // Sunday 2026-12-06
    const sunRes = parseOpeningHours(schedule, new Date('2026-12-06T12:00:00'));
    assert.equal(sunRes.isOpen, false);
    assert.equal(sunRes.reason, 'Выходной по расписанию');
    // Monday 2026-12-07
    assert.equal(parseOpeningHours(schedule, new Date('2026-12-07T12:00:00')).isOpen, true);
  });

  it('returns null isOpen and Russian reason for missing or unrecognized opening_hours', () => {
    const nullRes = parseOpeningHours(null);
    assert.equal(nullRes.isOpen, null);
    assert.equal(nullRes.reason, 'График работы в OSM не указан');

    assert.equal(parseOpeningHours('').isOpen, null);
    const badRes = parseOpeningHours('by appointment');
    assert.equal(badRes.isOpen, null);
    assert.match(badRes.reason, /Нераспознанный формат расписания/);
  });
});

describe('evaluateOperationalStatus', () => {
  const now = new Date('2026-12-06T14:00:00Z');

  it('returns UNKNOWN with 0 confidence when no signals exist', () => {
    const res = evaluateOperationalStatus({ now });
    assert.equal(res.status, 'UNKNOWN');
    assert.equal(res.isWorking, false);
    assert.equal(res.confidence, 0);
    assert.equal(res.reportCount, 0);
    assert.equal(res.lastReportedAt, null);
    assert.ok(res.reasons.some((r) => r.includes('Недостаточно данных')));
  });

  it('returns WORKING when external OPERATIONAL and opening hours are open', () => {
    const res = evaluateOperationalStatus({
      openingHours: '24/7',
      externalStatus: 'OPERATIONAL',
      now
    });
    assert.equal(res.status, 'WORKING');
    assert.equal(res.isWorking, true);
    assert.ok(res.confidence >= 80);
    assert.ok(res.reasons.includes('Подтверждено справочником (работает)'));
    assert.ok(res.reasons.includes('Работает круглосуточно (24/7)'));
  });

  it('returns PROBABLY_CLOSED when external OPERATIONAL but outside opening hours', () => {
    const night = new Date('2026-12-06T23:30:00');
    const res = evaluateOperationalStatus({
      openingHours: 'Mo-Su 06:00-22:00',
      externalStatus: 'OPERATIONAL',
      now: night
    });
    assert.equal(res.status, 'PROBABLY_CLOSED');
    assert.equal(res.isWorking, false);
  });

  it('handles CLOSED_TEMPORARILY and allows crowdsourced consensus override', () => {
    const withoutReports = evaluateOperationalStatus({
      externalStatus: 'CLOSED_TEMPORARILY',
      now
    });
    assert.equal(withoutReports.status, 'PROBABLY_CLOSED');
    assert.equal(withoutReports.isWorking, false);
    assert.ok(withoutReports.reasons.includes('Временно закрыта (по данным справочника)'));

    // Two fresh positive reports override temporary closure
    const withConsensus = evaluateOperationalStatus({
      externalStatus: 'CLOSED_TEMPORARILY',
      reports: [
        { type: 'working', timestamp: new Date(now.getTime() - 5 * 60_000).toISOString() },
        { type: 'queue', timestamp: new Date(now.getTime() - 10 * 60_000).toISOString() }
      ],
      now
    });
    assert.equal(withConsensus.status, 'PROBABLY_WORKING');
    assert.equal(withConsensus.isWorking, true);
    assert.equal(withConsensus.reportCount, 2);
    assert.ok(withConsensus.lastReportedAt);
  });

  it('keeps CLOSED_PERMANENTLY as CLOSED even with positive reports', () => {
    const res = evaluateOperationalStatus({
      externalStatus: 'CLOSED_PERMANENTLY',
      reports: [
        { type: 'working', timestamp: new Date(now.getTime() - 60_000).toISOString() },
        { type: 'working', timestamp: new Date(now.getTime() - 120_000).toISOString() }
      ],
      now
    });
    assert.equal(res.status, 'CLOSED');
    assert.equal(res.isWorking, false);
    assert.ok(res.reasons.includes('Закрыта навсегда (по данным справочника)'));
  });

  it('ignores expired reports older than REPORT_TTL_MS and applies weight decay', () => {
    const expiredTs = new Date(now.getTime() - REPORT_TTL_MS - 60_000).toISOString();
    const freshTs = new Date(now.getTime() - 5 * 60_000).toISOString();

    const res = evaluateOperationalStatus({
      reports: [
        { type: 'closed', timestamp: expiredTs },
        { type: 'closed', timestamp: expiredTs },
        { type: 'working', timestamp: freshTs }
      ],
      now
    });

    assert.equal(res.reportCount, 1);
    assert.equal(res.isWorking, true);
    assert.equal(res.status, 'PROBABLY_WORKING');
    assert.equal(res.lastReportedAt, freshTs);
  });

  it('treats no_fuel reports as non-working', () => {
    const res = evaluateOperationalStatus({
      openingHours: '24/7',
      reports: [
        { type: 'no_fuel', timestamp: new Date(now.getTime() - 2 * 60_000).toISOString() },
        { type: 'no_fuel', timestamp: new Date(now.getTime() - 4 * 60_000).toISOString() }
      ],
      now
    });
    assert.equal(res.isWorking, false);
    assert.ok(res.status === 'PROBABLY_CLOSED' || res.status === 'CLOSED');
  });

  it('differentiates confidence by schedule, card completeness, and sourcesCount', () => {
    const base247 = evaluateOperationalStatus({
      openingHours: '24/7',
      stationMeta: { hasBrand: false, hasPhoneOrWebsite: false, fuelsCount: 0 },
      sourcesCount: 1,
      now
    });

    const rich247 = evaluateOperationalStatus({
      openingHours: '24/7',
      stationMeta: { hasBrand: true, hasPhoneOrWebsite: true, fuelsCount: 4 },
      sourcesCount: 2,
      now
    });

    const closingSoon = evaluateOperationalStatus({
      openingHours: 'Mo-Su 06:00-20:00',
      stationMeta: { hasBrand: false, hasPhoneOrWebsite: false, fuelsCount: 0 },
      sourcesCount: 1,
      now: new Date('2026-12-06T19:30:00')
    });

    const openPlentyTime = evaluateOperationalStatus({
      openingHours: 'Mo-Su 06:00-20:00',
      stationMeta: { hasBrand: false, hasPhoneOrWebsite: false, fuelsCount: 0 },
      sourcesCount: 1,
      now: new Date('2026-12-06T12:00:00')
    });

    assert.equal(base247.confidence, 44);
    // 44 + 7 (brand) + 5 (phone) + 8 (4*2 fuels) + 8 (extra source) = 72
    assert.equal(rich247.confidence, 72);
    assert.equal(openPlentyTime.confidence, 36);
    assert.equal(closingSoon.confidence, 22);
    assert.ok(rich247.confidence > base247.confidence);
    assert.ok(base247.confidence > openPlentyTime.confidence);
    assert.ok(openPlentyTime.confidence > closingSoon.confidence);
  });

  it('marks unknown schedule with known major brand as PROBABLY_WORKING', () => {
    const res = evaluateOperationalStatus({
      openingHours: null,
      stationMeta: { hasBrand: true, brand: 'Лукойл', hasPhoneOrWebsite: false, fuelsCount: 2 },
      sourcesCount: 1,
      now
    });
    assert.equal(res.status, 'PROBABLY_WORKING');
    assert.equal(res.isWorking, true);
    // 14 (unknown+brand) + 7 (hasBrand) + 4 (2 fuels) = 25
    assert.equal(res.confidence, 25);
  });

  it('incorporates recentOrdersCount into confidence and Russian reasons', () => {
    const withoutOrders = evaluateOperationalStatus({
      openingHours: '24/7',
      now
    });
    const withOrders = evaluateOperationalStatus({
      openingHours: '24/7',
      recentOrdersCount: 15,
      now
    });

    assert.ok(withOrders.confidence > withoutOrders.confidence);
    assert.ok(withOrders.reasons.some((r) => r.includes('Зафиксировано заказов за последнее время: 15')));
  });

  it('analyzes Russian comments (positive confirmation and negative flip to PROBABLY_CLOSED)', () => {
    const posRes = evaluateOperationalStatus({
      openingHours: '24/7',
      comments: [{ text: 'Отличная заправка, всё ок, без очереди', source: 'yandex' }],
      now
    });
    assert.equal(posRes.status, 'WORKING');
    assert.equal(posRes.confidence, 54); // 44 + 10
    assert.ok(posRes.reasons.some((r) => r.startsWith('Подтверждено отзывом:')));

    const negRes = evaluateOperationalStatus({
      openingHours: '24/7',
      stationMeta: { hasBrand: true, hasPhoneOrWebsite: true, fuelsCount: 4 },
      comments: [{ text: 'Станция закрыта на ремонт, бензина нет', source: 'yandex' }],
      now
    });
    assert.equal(negRes.status, 'PROBABLY_CLOSED');
    assert.equal(negRes.isWorking, false);
    assert.ok(negRes.reasons.some((r) => r.startsWith('Негативный комментарий (Яндекс Карты):')));
  });
});

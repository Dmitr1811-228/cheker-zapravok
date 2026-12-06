import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpeningHours, evaluateOperationalStatus, REPORT_TTL_MS } from '../src/statusEngine.js';

describe('parseOpeningHours', () => {
  it('handles 24/7 schedule', () => {
    const res = parseOpeningHours('24/7', new Date('2026-12-06T03:30:00'));
    assert.equal(res.isOpen, true);
    assert.match(res.reason, /24\/7/i);
  });

  it('handles Mo-Su 06:00-22:00 inside and outside hours', () => {
    const openTime = new Date('2026-12-06T12:00:00');
    const closedTime = new Date('2026-12-06T23:00:00');

    assert.equal(parseOpeningHours('Mo-Su 06:00-22:00', openTime).isOpen, true);
    assert.equal(parseOpeningHours('Mo-Su 06:00-22:00', closedTime).isOpen, false);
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

  it('handles explicit day off overrides', () => {
    const schedule = 'Mo-Su 08:00-20:00; Su off';
    // Sunday 2026-12-06
    assert.equal(parseOpeningHours(schedule, new Date('2026-12-06T12:00:00')).isOpen, false);
    // Monday 2026-12-07
    assert.equal(parseOpeningHours(schedule, new Date('2026-12-07T12:00:00')).isOpen, true);
  });

  it('returns null isOpen for missing or unrecognized opening_hours', () => {
    assert.equal(parseOpeningHours(null).isOpen, null);
    assert.equal(parseOpeningHours('').isOpen, null);
    assert.equal(parseOpeningHours('by appointment').isOpen, null);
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
});

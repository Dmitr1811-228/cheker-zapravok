const DAY_MAP = {
  mo: 0, mon: 0, monday: 0,
  tu: 1, tue: 1, tuesday: 1,
  we: 2, wed: 2, wednesday: 2,
  th: 3, thu: 3, thursday: 3,
  fr: 4, fri: 4, friday: 4,
  sa: 5, sat: 5, saturday: 5,
  su: 6, sun: 6, sunday: 6
};

const ALL_DAYS = new Set([0, 1, 2, 3, 4, 5, 6]);
export const REPORT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

/**
 * Converts JS Date.getDay() (0=Sun..6=Sat) to Monday-first index (0=Mon..6=Sun).
 */
function toMondayIndex(jsDay) {
  return (jsDay + 6) % 7;
}

/**
 * Parses a day specification like "Mo-Fr", "Sa-Su", "Mo,We,Fr", "Su" into a Set of 0..6 (Mon..Sun).
 */
function parseDaysPart(daysStr) {
  const days = new Set();
  const tokens = daysStr.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

  for (const token of tokens) {
    if (token.includes('-')) {
      const [startStr, endStr] = token.split('-').map((s) => s.trim());
      const start = DAY_MAP[startStr];
      const end = DAY_MAP[endStr];
      if (start === undefined || end === undefined) return null;

      let cur = start;
      for (let i = 0; i < 7; i++) {
        days.add(cur);
        if (cur === end) break;
        cur = (cur + 1) % 7;
      }
    } else {
      const day = DAY_MAP[token];
      if (day === undefined) return null;
      days.add(day);
    }
  }

  return days.size > 0 ? days : null;
}

/**
 * Parses "HH:MM" into minutes since midnight. Returns null if invalid.
 */
function parseTimeToMinutes(timeStr) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 24 || minutes < 0 || minutes > 59) return null;
  if (hours === 24 && minutes > 0) return null;
  return hours * 60 + minutes;
}

/**
 * Parses time ranges like "08:00-20:00" or "08:00-12:00, 13:00-20:00".
 */
function parseTimeRanges(timesStr) {
  const parts = timesStr.split(',').map((p) => p.trim()).filter(Boolean);
  const ranges = [];

  for (const part of parts) {
    const [startStr, endStr] = part.split('-').map((s) => s.trim());
    if (!startStr || !endStr) return null;
    const start = parseTimeToMinutes(startStr);
    const end = parseTimeToMinutes(endStr);
    if (start === null || end === null) return null;

    ranges.push({
      start,
      end,
      overnight: end < start
    });
  }

  return ranges.length > 0 ? ranges : null;
}

/**
 * Parses an OSM-style opening_hours string and evaluates whether it is open at nowDate.
 * Supports 24/7, weekday/weekend rules, comma-separated days/times, "off"/"closed", and overnight ranges.
 */
export function parseOpeningHours(oh, nowDate = new Date()) {
  if (!oh || typeof oh !== 'string' || !oh.trim()) {
    return { isOpen: null, reason: 'No opening hours provided' };
  }

  const normalized = oh.trim();
  if (/^24\s*\/\s*7$/i.test(normalized)) {
    return { isOpen: true, reason: 'Open 24/7' };
  }

  const clauses = normalized.split(';').map((c) => c.trim()).filter(Boolean);
  if (clauses.length === 0) {
    return { isOpen: null, reason: 'No opening hours provided' };
  }

  const today = toMondayIndex(nowDate.getDay());
  const yesterday = (today + 6) % 7;
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

  let parsedAnyClause = false;
  let todayRule = null;
  let yesterdayRule = null;

  for (const clause of clauses) {
    if (/^24\s*\/\s*7$/i.test(clause)) {
      return { isOpen: true, reason: 'Open 24/7' };
    }

    // Match optional day prefix followed by time ranges or off/closed
    const match = /^(?:([a-zA-Z,\-\s]+?)\s+)?(off|closed|\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}(?:\s*,\s*\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2})*)$/i.exec(clause);
    if (!match) {
      continue;
    }

    const daysPart = match[1]?.trim();
    const schedulePart = match[2].trim();

    const daysSet = daysPart ? parseDaysPart(daysPart) : ALL_DAYS;
    if (!daysSet) continue;

    const isOff = /^(off|closed)$/i.test(schedulePart);
    const ranges = isOff ? [] : parseTimeRanges(schedulePart);
    if (!isOff && !ranges) continue;

    parsedAnyClause = true;
    const rule = { daysSet, isOff, ranges, raw: clause };

    if (daysSet.has(today)) {
      todayRule = rule;
    }
    if (daysSet.has(yesterday)) {
      yesterdayRule = rule;
    }
  }

  if (!parsedAnyClause) {
    return { isOpen: null, reason: `Unrecognized opening hours format: "${normalized}"` };
  }

  // Check overnight continuation from yesterday
  if (yesterdayRule && !yesterdayRule.isOff) {
    const openFromYesterday = yesterdayRule.ranges.some(
      (r) => r.overnight && nowMinutes < r.end
    );
    if (openFromYesterday) {
      return {
        isOpen: true,
        reason: `Open (overnight schedule "${yesterdayRule.raw}")`
      };
    }
  }

  // Check today's rule
  if (todayRule) {
    if (todayRule.isOff) {
      return { isOpen: false, reason: `Closed today per schedule ("${todayRule.raw}")` };
    }

    const openNow = todayRule.ranges.some((r) => {
      if (r.start === 0 && r.end === 1440) return true;
      if (!r.overnight) {
        return nowMinutes >= r.start && nowMinutes < r.end;
      }
      return nowMinutes >= r.start;
    });

    if (openNow) {
      return { isOpen: true, reason: `Open per schedule ("${todayRule.raw}")` };
    }
    return { isOpen: false, reason: `Outside opening hours ("${todayRule.raw}")` };
  }

  return { isOpen: false, reason: `Closed today (no matching schedule in "${normalized}")` };
}

/**
 * Evaluates the real-time operational status of a gas station by combining:
 * 1) External API status (OPERATIONAL, CLOSED_TEMPORARILY, CLOSED_PERMANENTLY)
 * 2) Parsed opening hours
 * 3) Crowdsourced user reports within TTL with time-decay weighting
 */
export function evaluateOperationalStatus({
  openingHours = null,
  externalStatus = null,
  reports = [],
  now = new Date()
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const reasons = [];
  let score = 0;
  let hasSignal = false;

  // 1. External API status
  if (externalStatus === 'CLOSED_PERMANENTLY') {
    score -= 90;
    hasSignal = true;
    reasons.push('External source reports station is permanently closed');
  } else if (externalStatus === 'CLOSED_TEMPORARILY') {
    score -= 55;
    hasSignal = true;
    reasons.push('External source reports station is temporarily closed');
  } else if (externalStatus === 'OPERATIONAL') {
    score += 45;
    hasSignal = true;
    reasons.push('External source reports station is operational');
  }

  // 2. Opening hours
  const ohResult = parseOpeningHours(openingHours, new Date(nowMs));
  if (ohResult.isOpen === true) {
    score += 35;
    hasSignal = true;
    reasons.push(ohResult.reason);
  } else if (ohResult.isOpen === false) {
    score -= 65;
    hasSignal = true;
    reasons.push(ohResult.reason);
  } else if (openingHours) {
    reasons.push(ohResult.reason);
  }

  // 3. Crowdsourced reports within TTL
  let positiveWeight = 0;
  let negativeWeight = 0;
  let validCount = 0;
  let latestReportMs = null;
  const typeCounts = { working: 0, queue: 0, closed: 0, no_fuel: 0 };

  for (const report of reports) {
    if (!report || !report.timestamp) continue;
    const reportMs = new Date(report.timestamp).getTime();
    if (Number.isNaN(reportMs)) continue;

    const ageMs = Math.max(0, nowMs - reportMs);
    if (ageMs > REPORT_TTL_MS) continue;

    const weight = Math.max(0.1, 1 - ageMs / REPORT_TTL_MS);
    validCount += 1;
    if (latestReportMs === null || reportMs > latestReportMs) {
      latestReportMs = reportMs;
    }

    if (report.type === 'working' || report.type === 'queue') {
      positiveWeight += weight;
      typeCounts[report.type] += 1;
    } else if (report.type === 'closed' || report.type === 'no_fuel') {
      negativeWeight += weight;
      typeCounts[report.type] += 1;
    }
  }

  if (validCount > 0) {
    hasSignal = true;
    const netWeight = positiveWeight - negativeWeight;
    const reportDelta = Math.max(-95, Math.min(95, netWeight * 40));
    score += reportDelta;

    const parts = [];
    if (typeCounts.working > 0) parts.push(`${typeCounts.working} working`);
    if (typeCounts.queue > 0) parts.push(`${typeCounts.queue} queue`);
    if (typeCounts.closed > 0) parts.push(`${typeCounts.closed} closed`);
    if (typeCounts.no_fuel > 0) parts.push(`${typeCounts.no_fuel} no_fuel`);
    reasons.push(`Recent user reports (${validCount} within 2h): ${parts.join(', ')}`);
  }

  // Permanent closure cannot be casually overridden
  if (externalStatus === 'CLOSED_PERMANENTLY') {
    score = Math.min(score, -65);
  }

  const clampedScore = Math.max(-100, Math.min(100, score));

  let status;
  let isWorking;
  let confidence;

  if (!hasSignal) {
    status = 'UNKNOWN';
    isWorking = false;
    confidence = 0;
    reasons.push('Insufficient data to determine operational status');
  } else if (clampedScore >= 60) {
    status = 'WORKING';
    isWorking = true;
    confidence = Math.min(100, Math.round(25 + Math.abs(clampedScore) * 0.75));
  } else if (clampedScore >= 15) {
    status = 'PROBABLY_WORKING';
    isWorking = true;
    confidence = Math.min(100, Math.round(25 + Math.abs(clampedScore) * 0.75));
  } else if (clampedScore > -15) {
    status = 'UNKNOWN';
    isWorking = false;
    confidence = Math.max(10, Math.round(25 - Math.abs(clampedScore)));
  } else if (clampedScore > -60) {
    status = 'PROBABLY_CLOSED';
    isWorking = false;
    confidence = Math.min(100, Math.round(25 + Math.abs(clampedScore) * 0.75));
  } else {
    status = 'CLOSED';
    isWorking = false;
    confidence = Math.min(100, Math.round(25 + Math.abs(clampedScore) * 0.75));
  }

  return {
    status,
    isWorking,
    confidence,
    reasons,
    lastReportedAt: latestReportMs !== null ? new Date(latestReportMs).toISOString() : null,
    reportCount: validCount
  };
}

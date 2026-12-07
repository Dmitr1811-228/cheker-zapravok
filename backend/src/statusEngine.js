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

const MAJOR_BRANDS = [
  'лукойл', 'lukoil',
  'роснефть', 'rosneft',
  'газпромнефть', 'gazpromneft', 'газпром', 'gazprom',
  'татнефть', 'tatneft',
  'башнефть', 'bashneft',
  'тебойл', 'teboil', 'shell', 'bp',
  'олви', 'olvi', 'трасса', 'нефтьмагистраль', 'surgutneftegas', 'сургутнефтегаз'
];

const NEGATIVE_COMMENT_KEYWORDS = [
  'закрыт',
  'не работа',
  'ремонт',
  'нет бенз',
  'нет топл',
  'слив',
  'опечатан',
  'сломан'
];

const POSITIVE_COMMENT_KEYWORDS = [
  'работает',
  'заправил',
  'всё ок',
  'все ок',
  'открыт',
  'без очеред'
];

const REPORT_TYPE_LABELS = {
  working: 'работает',
  queue: 'очередь',
  closed: 'закрыта',
  no_fuel: 'нет топлива'
};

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
 * Checks whether a brand or station name belongs to a known major fuel network.
 */
function isKnownMajorBrand(brandOrName) {
  if (!brandOrName || typeof brandOrName !== 'string') return false;
  const lower = brandOrName.toLowerCase();
  return MAJOR_BRANDS.some((b) => lower.includes(b));
}

/**
 * Truncates comment text for concise reason strings.
 */
function formatCommentSnippet(text, maxLen = 60) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

/**
 * Parses an OSM-style opening_hours string and evaluates whether it is open at nowDate.
 * Supports 24/7, weekday/weekend rules, comma-separated days/times, "off"/"closed", and overnight ranges.
 */
export function parseOpeningHours(oh, nowDate = new Date()) {
  if (!oh || typeof oh !== 'string' || !oh.trim()) {
    return { isOpen: null, is247: false, minutesUntilClose: null, reason: 'График работы в OSM не указан' };
  }

  const normalized = oh.trim();
  if (/^24\s*\/\s*7$/i.test(normalized)) {
    return { isOpen: true, is247: true, minutesUntilClose: null, reason: 'Работает круглосуточно (24/7)' };
  }

  const clauses = normalized.split(';').map((c) => c.trim()).filter(Boolean);
  if (clauses.length === 0) {
    return { isOpen: null, is247: false, minutesUntilClose: null, reason: 'График работы в OSM не указан' };
  }

  const today = toMondayIndex(nowDate.getDay());
  const yesterday = (today + 6) % 7;
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

  let parsedAnyClause = false;
  let todayRule = null;
  let yesterdayRule = null;

  for (const clause of clauses) {
    if (/^24\s*\/\s*7$/i.test(clause)) {
      return { isOpen: true, is247: true, minutesUntilClose: null, reason: 'Работает круглосуточно (24/7)' };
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
    return {
      isOpen: null,
      is247: false,
      minutesUntilClose: null,
      reason: `Нераспознанный формат расписания: "${normalized}"`
    };
  }

  // Check overnight continuation from yesterday
  if (yesterdayRule && !yesterdayRule.isOff) {
    const matchingYesterdayRange = yesterdayRule.ranges.find(
      (r) => r.overnight && nowMinutes < r.end
    );
    if (matchingYesterdayRange) {
      return {
        isOpen: true,
        is247: false,
        minutesUntilClose: matchingYesterdayRange.end - nowMinutes,
        reason: `Открыто по расписанию: ${yesterdayRule.raw}`
      };
    }
  }

  // Check today's rule
  if (todayRule) {
    if (todayRule.isOff) {
      return {
        isOpen: false,
        is247: false,
        minutesUntilClose: null,
        reason: 'Выходной по расписанию'
      };
    }

    const matchingRange = todayRule.ranges.find((r) => {
      if (r.start === 0 && r.end === 1440) return true;
      if (!r.overnight) {
        return nowMinutes >= r.start && nowMinutes < r.end;
      }
      return nowMinutes >= r.start;
    });

    if (matchingRange) {
      const minutesUntilClose = matchingRange.start === 0 && matchingRange.end === 1440
        ? 1440
        : matchingRange.overnight
          ? (1440 - nowMinutes) + matchingRange.end
          : matchingRange.end - nowMinutes;

      return {
        isOpen: true,
        is247: false,
        minutesUntilClose,
        reason: `Открыто по расписанию: ${todayRule.raw}`
      };
    }
    return {
      isOpen: false,
      is247: false,
      minutesUntilClose: null,
      reason: `Закрыто по расписанию: ${todayRule.raw}`
    };
  }

  return {
    isOpen: false,
    is247: false,
    minutesUntilClose: null,
    reason: 'Выходной по расписанию'
  };
}

/**
 * Evaluates the real-time operational status of a gas station by combining:
 * 1) External API status (OPERATIONAL, CLOSED_TEMPORARILY, CLOSED_PERMANENTLY)
 * 2) Parsed opening hours & schedule proximity
 * 3) Crowdsourced user reports within TTL with time-decay weighting
 * 4) Recent orders count (partner feeds) & Russian comment sentiment (Yandex Maps / 2GIS)
 * 5) Card completeness & multi-source bonuses for differentiated confidence
 */
export function evaluateOperationalStatus({
  openingHours = null,
  externalStatus = null,
  reports = [],
  comments = [],
  recentOrdersCount = 0,
  stationMeta = null,
  sourcesCount = 1,
  now = new Date()
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const reasons = [];
  let score = 0;
  let confidenceAcc = 0;
  let hasSignal = false;
  let hasNegativeSignal = false;

  // 1. External API status
  if (externalStatus === 'CLOSED_PERMANENTLY') {
    score -= 90;
    confidenceAcc += 45;
    hasSignal = true;
    hasNegativeSignal = true;
    reasons.push('Закрыта навсегда (по данным справочника)');
  } else if (externalStatus === 'CLOSED_TEMPORARILY') {
    score -= 55;
    confidenceAcc += 35;
    hasSignal = true;
    hasNegativeSignal = true;
    reasons.push('Временно закрыта (по данным справочника)');
  } else if (externalStatus === 'OPERATIONAL') {
    score += 45;
    confidenceAcc += 38;
    hasSignal = true;
    reasons.push('Подтверждено справочником (работает)');
  }

  // 2. Opening hours
  const ohResult = parseOpeningHours(openingHours, new Date(nowMs));
  if (ohResult.isOpen === true) {
    hasSignal = true;
    reasons.push(ohResult.reason);
    if (ohResult.is247) {
      score += 35;
      confidenceAcc += 44;
    } else if (ohResult.minutesUntilClose !== null && ohResult.minutesUntilClose <= 60) {
      score += 25;
      confidenceAcc += 22;
    } else {
      score += 35;
      confidenceAcc += 36;
    }
  } else if (ohResult.isOpen === false) {
    score -= 65;
    confidenceAcc += 42;
    hasSignal = true;
    hasNegativeSignal = true;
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
      hasNegativeSignal = true;
      typeCounts[report.type] += 1;
    }
  }

  if (validCount > 0) {
    hasSignal = true;
    const netWeight = positiveWeight - negativeWeight;
    const reportDelta = Math.max(-95, Math.min(95, netWeight * 40));
    score += reportDelta;
    confidenceAcc += Math.min(25, validCount * 10);

    const parts = [];
    if (typeCounts.working > 0) parts.push(`${typeCounts.working} ${REPORT_TYPE_LABELS.working}`);
    if (typeCounts.queue > 0) parts.push(`${typeCounts.queue} ${REPORT_TYPE_LABELS.queue}`);
    if (typeCounts.closed > 0) parts.push(`${typeCounts.closed} ${REPORT_TYPE_LABELS.closed}`);
    if (typeCounts.no_fuel > 0) parts.push(`${typeCounts.no_fuel} ${REPORT_TYPE_LABELS.no_fuel}`);
    reasons.push(`Отчёты водителей (${validCount} за 2 ч): ${parts.join(', ')}`);
  }

  // 4. Recent orders count (e.g. from Benzuber / Yandex Fuel partner feeds)
  if (typeof recentOrdersCount === 'number' && recentOrdersCount > 0) {
    hasSignal = true;
    score += 25;
    confidenceAcc += Math.min(18, 6 + Math.round(Math.log2(recentOrdersCount + 1) * 3));
    reasons.push(`Зафиксировано заказов за последнее время: ${recentOrdersCount}`);
  }

  // 5. Comments sentiment analysis (e.g. from Yandex Maps / 2GIS)
  if (Array.isArray(comments)) {
    for (const comment of comments) {
      const text = typeof comment === 'string' ? comment : comment?.text;
      if (!text || typeof text !== 'string' || !text.trim()) continue;

      const lower = text.toLowerCase();
      const snippet = formatCommentSnippet(text);
      const isNeg = NEGATIVE_COMMENT_KEYWORDS.some((kw) => lower.includes(kw));
      const isPos = !isNeg && POSITIVE_COMMENT_KEYWORDS.some((kw) => lower.includes(kw));

      if (isNeg) {
        hasSignal = true;
        hasNegativeSignal = true;
        score -= 55;
        confidenceAcc -= 35;
        reasons.push(`Негативный комментарий (Яндекс Карты): "${snippet}"`);
      } else if (isPos) {
        hasSignal = true;
        score += 25;
        confidenceAcc += 10;
        reasons.push(`Подтверждено отзывом: "${snippet}"`);
      }
    }
  }

  // 6. Unknown schedule with known major brand fallback
  const hasKnownBrand = Boolean(
    stationMeta?.isMajorBrand ||
    stationMeta?.hasBrand ||
    isKnownMajorBrand(stationMeta?.brand)
  );

  if (ohResult.isOpen === null && hasKnownBrand && !hasNegativeSignal) {
    hasSignal = true;
    score = Math.max(score, 18);
    confidenceAcc += 14;
    if (!openingHours) {
      reasons.push('График работы в OSM не указан (известный бренд АЗС)');
    }
  }

  // 7. Card completeness & multi-source bonuses (only when there is at least one signal)
  if (hasSignal && stationMeta) {
    if (stationMeta.hasBrand) {
      confidenceAcc += 7;
    }
    if (stationMeta.hasPhoneOrWebsite) {
      confidenceAcc += 5;
    }
    if (typeof stationMeta.fuelsCount === 'number' && stationMeta.fuelsCount > 0) {
      confidenceAcc += Math.min(8, stationMeta.fuelsCount * 2);
    }
  }

  if (hasSignal && typeof sourcesCount === 'number' && sourcesCount > 1) {
    confidenceAcc += (sourcesCount - 1) * 8;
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
    reasons.push('Недостаточно данных для определения статуса');
  } else {
    confidence = Math.max(15, Math.min(100, Math.round(confidenceAcc)));

    if (clampedScore >= 60) {
      status = 'WORKING';
      isWorking = true;
    } else if (clampedScore >= 15) {
      status = 'PROBABLY_WORKING';
      isWorking = true;
    } else if (clampedScore > -15) {
      status = 'UNKNOWN';
      isWorking = false;
      confidence = Math.min(confidence, 35);
    } else if (clampedScore > -60) {
      status = 'PROBABLY_CLOSED';
      isWorking = false;
    } else {
      status = 'CLOSED';
      isWorking = false;
    }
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

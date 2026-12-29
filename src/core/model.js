import {
  addDays,
  addMonthsClamped,
  diffDays,
  formatMonthDay,
  formatMonthDayRange,
  isDateString,
  toDayNumber,
} from './date.js';

export const LIMITS = Object.freeze({
  minCycleLength: 15,
  maxCycleLength: 60,
  minPeriodLength: 1,
  maxPeriodLength: 15,
  minValidInterval: 15,
  maxValidInterval: 90,
  maxCycleSamples: 6,
  forecastMonths: 12,
  staleAfterDays: 30,
  longOngoingDays: 10,
});

export const DEFAULT_SETTINGS = Object.freeze({
  cycleLength: 28,
  periodLength: 5,
  showFertility: true,
});

export const DEFAULT_UI = Object.freeze({
  onboardingDone: false,
  installHintDismissed: false,
});

export class ValidationError extends Error {
  constructor(message, field = 'form') {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

function fail(message, field = 'form') {
  throw new ValidationError(message, field);
}

function assertToday(today) {
  if (!isDateString(today)) throw new Error('无效的今天日期：' + String(today));
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateSettings(input) {
  if (!isPlainObject(input)) fail('设置数据无效', 'settings');
  const { cycleLength, periodLength, showFertility } = input;
  if (!Number.isInteger(cycleLength) || cycleLength < LIMITS.minCycleLength || cycleLength > LIMITS.maxCycleLength) {
    fail('平均周期长度需为 ' + LIMITS.minCycleLength + '–' + LIMITS.maxCycleLength + ' 的整数', 'cycleLength');
  }
  if (!Number.isInteger(periodLength) || periodLength < LIMITS.minPeriodLength || periodLength > LIMITS.maxPeriodLength) {
    fail('经期天数需为 ' + LIMITS.minPeriodLength + '–' + LIMITS.maxPeriodLength + ' 的整数', 'periodLength');
  }
  if (typeof showFertility !== 'boolean') fail('显示设置无效', 'showFertility');
  return { cycleLength, periodLength, showFertility };
}

export function validatePeriodInput(input, today) {
  assertToday(today);
  if (!isPlainObject(input)) fail('请填写开始日期和结束日期', 'form');
  const { start, end } = input;
  if (!start) fail('请选择开始日期', 'start');
  if (!isDateString(start)) fail('开始日期无效，请重新选择', 'start');
  if (start > today) fail('开始日期不能晚于今天', 'start');
  if (end !== null) {
    if (!end) fail('请选择结束日期', 'end');
    if (!isDateString(end)) fail('结束日期无效，请重新选择', 'end');
    if (end < start) fail('结束日期不能早于开始日期', 'end');
    if (end > today) fail('结束日期不能晚于今天', 'end');
  }
  return { start, end };
}

export function validatePeriodSet(periods, today) {
  assertToday(today);
  if (!Array.isArray(periods)) fail('经期记录必须是列表', 'form');
  if (periods.length > 5000) fail('经期记录数量过多，无法处理', 'form');
  const ids = new Set();
  const normalized = [];
  for (const item of periods) {
    if (!isPlainObject(item)) fail('经期记录格式无效', 'form');
    if (typeof item.id !== 'string' || item.id.trim() === '') fail('经期记录的编号无效', 'form');
    if (ids.has(item.id)) fail('经期记录编号重复：' + item.id, 'form');
    ids.add(item.id);
    const input = validatePeriodInput({ start: item.start, end: item.end }, today);
    normalized.push({ id: item.id, start: input.start, end: input.end });
  }
  normalized.sort((left, right) => left.start.localeCompare(right.start) || left.id.localeCompare(right.id));
  for (let index = 1; index < normalized.length; index += 1) {
    const previous = normalized[index - 1];
    const current = normalized[index];
    if (previous.end === null || previous.end >= current.start) {
      const left = formatMonthDayRange(previous.start, previous.end ?? today) + (previous.end === null ? '（进行中）' : '');
      const right = formatMonthDayRange(current.start, current.end ?? today) + (current.end === null ? '（进行中）' : '');
      fail('记录日期重叠：' + left + ' 与 ' + right + ' 有重叠', 'form');
    }
  }
  for (let index = 0; index < normalized.length - 1; index += 1) {
    if (normalized[index].end === null) {
      fail('这不是最近一次经期，请填写结束日期', 'ongoing');
    }
  }
  return normalized;
}

export function canBeOngoing(periods, options) {
  const { editingId = null, start } = options ?? {};
  if (!isDateString(start) || !Array.isArray(periods)) return false;
  return periods.every((item) => item.id === editingId || item.start < start);
}

export function getActivePeriod(periods) {
  if (!Array.isArray(periods)) return null;
  const open = periods.filter((item) => item.end === null);
  if (open.length === 0) return null;
  return open.sort((left, right) => right.start.localeCompare(left.start))[0];
}

export function planSavePeriod(periods, draft, options = {}) {
  const { editingId = null, today, newId = null } = options;
  assertToday(today);
  if (!Array.isArray(periods)) fail('经期记录格式无效', 'form');
  const input = validatePeriodInput(draft, today);
  let id;
  if (editingId !== null) {
    if (typeof editingId !== 'string' || !periods.some((item) => item.id === editingId)) {
      fail('要编辑的记录不存在，可能已被删除', 'form');
    }
    id = editingId;
  } else {
    if (typeof newId !== 'string' || newId.trim() === '') throw new Error('新增记录需要 newId');
    if (periods.some((item) => item.id === newId)) fail('记录编号重复，请重试', 'form');
    id = newId;
  }
  const autoClosed = [];
  const base = periods
    .filter((item) => item.id !== editingId)
    .map((item) => {
      if (item.end === null && item.start < input.start) {
        const newEnd = addDays(input.start, -1);
        autoClosed.push({ id: item.id, start: item.start, end: newEnd });
        return { id: item.id, start: item.start, end: newEnd };
      }
      return { id: item.id, start: item.start, end: item.end };
    });
  if (input.end === null && base.some((item) => item.start >= input.start)) {
    fail('这不是最近一次经期，请填写结束日期', 'ongoing');
  }
  const candidate = { id, start: input.start, end: input.end };
  const nextPeriods = validatePeriodSet([...base, candidate], today);
  return {
    periods: nextPeriods,
    saved: nextPeriods.find((item) => item.id === id),
    autoClosed,
    created: editingId === null,
  };
}

export function suggestEndDate(options) {
  const { start, periodLength, periods = [], editingId = null, today } = options ?? {};
  if (!isDateString(start) || !isDateString(today) || start > today) return '';
  const length = Number.isInteger(periodLength) && periodLength >= LIMITS.minPeriodLength ? periodLength : 1;
  let end = addDays(start, length - 1);
  if (end > today) end = today;
  const next = periods
    .filter((item) => item.id !== editingId && item.start > start)
    .sort((left, right) => left.start.localeCompare(right.start))[0];
  if (next) {
    const cap = addDays(next.start, -1);
    if (end > cap) end = cap;
  }
  return end < start ? start : end;
}

export function buildOnboardingRecord(start, periodLength, today, id) {
  assertToday(today);
  if (!isDateString(start)) fail('请选择上次月经开始日期', 'start');
  if (start > today) fail('开始日期不能晚于今天', 'start');
  if (!Number.isInteger(periodLength) || periodLength < LIMITS.minPeriodLength || periodLength > LIMITS.maxPeriodLength) {
    fail('经期天数需为 ' + LIMITS.minPeriodLength + '–' + LIMITS.maxPeriodLength + ' 的整数', 'periodLength');
  }
  if (typeof id !== 'string' || id.trim() === '') throw new Error('创建首次记录需要 id');
  const expectedEnd = addDays(start, periodLength - 1);
  return { id, start, end: today <= expectedEnd ? null : expectedEnd };
}

export function planOnboarding(options) {
  const { settings, start = null, today, newId = null } = options ?? {};
  assertToday(today);
  const validSettings = validateSettings(settings);
  if (start === null) {
    return { settings: validSettings, periods: [], created: null };
  }
  if (typeof newId !== 'string' || newId.trim() === '') throw new Error('创建首次记录需要 newId');
  const record = buildOnboardingRecord(start, validSettings.periodLength, today, newId);
  return { settings: validSettings, periods: validatePeriodSet([record], today), created: record };
}

function averageRounded(values) {
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function buildTodayStatus(input) {
  const { hasRecords, sorted, activePeriod, endedToday, today, cycleLength, periodLength, n, rangeStart, rangeEnd, meanStart, volatilityLevel } = input;
  const base = { primary: null, primaryLabel: null, secondary: null, secondaryLabel: null, recordId: null, volatilityNote: null };
  if (activePeriod) {
    const dayNumber = diffDays(today, activePeriod.start) + 1;
    const expectedEnd = addDays(activePeriod.start, periodLength - 1);
    return {
      ...base,
      type: 'ongoing',
      title: '经期第 ' + dayNumber + ' 天',
      subtitle: '已持续 ' + dayNumber + ' 天 · 尚未记录结束日；预计结束 ' + formatMonthDay(expectedEnd),
      primary: 'end',
      primaryLabel: '记录经期结束',
      secondary: 'add',
      secondaryLabel: '补记其他日期',
      recordId: activePeriod.id,
      dayNumber,
      expectedEnd,
    };
  }
  if (endedToday) {
    return {
      ...base,
      type: 'ended-today',
      title: '本次经期已结束',
      subtitle: '已记录：' + formatMonthDayRange(endedToday.start, endedToday.end),
      secondary: 'edit',
      secondaryLabel: '编辑本次经期',
      recordId: endedToday.id,
    };
  }
  if (!hasRecords) {
    return {
      ...base,
      type: 'empty',
      title: '记录你的第一次经期',
      subtitle: '数据只保存在本机，打开就能记',
      primary: 'start',
      primaryLabel: '今天来月经了',
      secondary: 'add',
      secondaryLabel: '补记其他日期',
    };
  }
  const lateDays = diffDays(today, rangeEnd);
  const volatilityNote = volatilityLevel === 'some' ? '周期有些波动，仅供参考' : null;
  if (lateDays > LIMITS.staleAfterDays) {
    return {
      ...base,
      type: 'stale',
      title: '记下最近的经期，更新预测',
      subtitle: '原预计开始：' + formatMonthDayRange(rangeStart, rangeEnd) + '；记录后会重新计算',
      primary: 'start',
      primaryLabel: '来月经了',
      secondary: 'add',
      secondaryLabel: '补记其他日期',
      lateDays,
      volatilityNote,
    };
  }
  if (volatilityLevel === 'high') {
    const note = '周期波动较大，仅供参考' + (lateDays > 0 ? '；已超过预计区间 ' + lateDays + ' 天' : '');
    return {
      ...base,
      type: 'high-volatility',
      title: '下次经期可能在 ' + formatMonthDayRange(rangeStart, rangeEnd),
      subtitle: note,
      primary: 'start',
      primaryLabel: '来月经了',
      secondary: 'add',
      secondaryLabel: '补记其他日期',
      lateDays: Math.max(0, lateDays),
      volatilityNote,
    };
  }
  if (today < rangeStart) {
    const daysAway = diffDays(rangeStart, today);
    let subtitle;
    if (n < 2) subtitle = '预计 ' + formatMonthDay(rangeStart) + ' 开始 · 初步估算';
    else if (rangeStart === rangeEnd) subtitle = '预计 ' + formatMonthDay(rangeStart) + ' 开始 · 按平均周期估算';
    else subtitle = '预计 ' + formatMonthDayRange(rangeStart, rangeEnd) + ' 开始';
    return {
      ...base,
      type: 'countdown',
      title: '距下次月经约 ' + daysAway + ' 天',
      subtitle,
      primary: 'start',
      primaryLabel: '来月经了',
      secondary: 'add',
      secondaryLabel: '补记其他日期',
      daysAway,
      volatilityNote,
    };
  }
  if (today <= rangeEnd) {
    return {
      ...base,
      type: 'in-range',
      title: today === meanStart ? '预计今天开始' : '预计就在这几天',
      subtitle: '预计开始区间：' + formatMonthDayRange(rangeStart, rangeEnd),
      primary: 'start',
      primaryLabel: '来月经了',
      secondary: 'add',
      secondaryLabel: '补记其他日期',
      volatilityNote,
    };
  }
  return {
    ...base,
    type: 'overdue',
    title: '预计已推迟 ' + lateDays + ' 天',
    subtitle: '原预计开始区间：' + formatMonthDayRange(rangeStart, rangeEnd) + '；记录后会重新计算',
    primary: 'start',
    primaryLabel: '来月经了',
    secondary: 'add',
    secondaryLabel: '补记其他日期',
    lateDays,
    volatilityNote,
  };
}

export function computeForecast(periods, settingsInput, today) {
  assertToday(today);
  const settings = validateSettings(settingsInput);
  if (!Array.isArray(periods)) throw new Error('经期记录必须是列表');
  const sorted = [...periods].sort((left, right) => left.start.localeCompare(right.start) || left.id.localeCompare(right.id));
  const hasRecords = sorted.length > 0;
  const lastStart = hasRecords ? sorted[sorted.length - 1].start : null;

  const intervals = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    const days = diffDays(current.start, previous.start);
    const valid = days >= LIMITS.minValidInterval && days <= LIMITS.maxValidInterval;
    intervals.push({
      from: previous.start,
      to: current.start,
      fromId: previous.id,
      toId: current.id,
      days,
      valid,
      reason: valid ? null : days < LIMITS.minValidInterval ? 'short' : 'long',
      reasonText: valid ? null : days < LIMITS.minValidInterval ? '短于 15 天' : '长于 90 天',
    });
  }
  const validIntervals = intervals.filter((item) => item.valid);
  const effectiveIntervals = validIntervals.slice(-LIMITS.maxCycleSamples);
  const n = effectiveIntervals.length;
  const cycleLength = n > 0 ? averageRounded(effectiveIntervals.map((item) => item.days)) : settings.cycleLength;
  const cycleRangeDays = n >= 2
    ? [Math.min(...effectiveIntervals.map((item) => item.days)), Math.max(...effectiveIntervals.map((item) => item.days))]
    : [cycleLength, cycleLength];
  const volatilityDays = n >= 2 ? cycleRangeDays[1] - cycleRangeDays[0] : 0;
  const volatilityLevel = n < 2 ? 'none' : volatilityDays <= 7 ? 'steady' : volatilityDays <= 14 ? 'some' : 'high';
  const validCycles = effectiveIntervals.map((item) => ({ days: item.days, from: item.from, to: item.to }));
  const ignoredIntervals = intervals.filter((item) => !item.valid).map((item) => ({
    from: item.from,
    to: item.to,
    days: item.days,
    reason: item.reason,
    reasonText: item.reasonText,
  }));

  const periodSamples = [];
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const item = sorted[index];
    if (item.end === null) continue;
    const duration = diffDays(item.end, item.start) + 1;
    if (duration < LIMITS.minPeriodLength || duration > LIMITS.maxPeriodLength) continue;
    periodSamples.push({ id: item.id, start: item.start, end: item.end, duration });
  }
  const effectivePeriodSamples = periodSamples.slice(0, LIMITS.maxCycleSamples);
  const rawPeriodLength = effectivePeriodSamples.length > 0
    ? averageRounded(effectivePeriodSamples.map((item) => item.duration))
    : settings.periodLength;
  const periodLength = Math.min(rawPeriodLength, cycleLength);

  const activePeriod = getActivePeriod(sorted);
  const endedToday = activePeriod ? null : [...sorted].reverse().find((item) => item.end === today) ?? null;

  let expectedStart = null;
  let periodWindows = [];
  let fertilityWindows = [];
  let nextFertility = null;
  let fertilityReason = 'disabled';
  const horizon = addMonthsClamped(today, LIMITS.forecastMonths);
  if (hasRecords) {
    const rangeStart = addDays(lastStart, cycleRangeDays[0]);
    const rangeEnd = addDays(lastStart, cycleRangeDays[1]);
    const meanStart = addDays(lastStart, cycleLength);
    expectedStart = { mean: meanStart, rangeStart, rangeEnd };
    const firstWindowK = Math.max(1, Math.ceil((toDayNumber(today) - toDayNumber(addDays(lastStart, periodLength - 1))) / cycleLength));
    for (let k = firstWindowK; k < firstWindowK + 1000; k += 1) {
      const start = addDays(lastStart, k * cycleLength);
      if (start > horizon) break;
      const end = addDays(start, periodLength - 1);
      if (end < today) continue;
      periodWindows.push({ k, start, end });
    }
    if (!settings.showFertility) fertilityReason = 'disabled';
    else if (cycleLength < 21) fertilityReason = 'short-cycle';
    else {
      fertilityReason = 'enabled';
      const firstFertilityK = Math.max(1, Math.ceil((toDayNumber(today) - (toDayNumber(lastStart) + cycleLength - 10)) / cycleLength));
      for (let k = firstFertilityK; k < firstFertilityK + 1000; k += 1) {
        const periodStart = addDays(lastStart, k * cycleLength);
        if (periodStart > horizon) break;
        const fertileStart = addDays(periodStart, -19);
        const fertileEnd = addDays(periodStart, -10);
        if (fertileEnd < today) continue;
        fertilityWindows.push({
          k,
          periodStart,
          ovulation: addDays(periodStart, -14),
          fertileStart,
          fertileEnd,
        });
      }
      nextFertility = fertilityWindows[0] ?? null;
    }
  }
  const nextWindow = periodWindows[0] ?? null;
  const preliminary = n < 2;
  const status = buildTodayStatus({
    hasRecords,
    sorted,
    activePeriod,
    endedToday,
    today,
    cycleLength,
    periodLength,
    n,
    rangeStart: expectedStart ? expectedStart.rangeStart : null,
    rangeEnd: expectedStart ? expectedStart.rangeEnd : null,
    meanStart: expectedStart ? expectedStart.mean : null,
    volatilityLevel,
  });

  return {
    today,
    settings,
    hasRecords,
    lastStart,
    horizon,
    cycle: {
      value: cycleLength,
      n,
      preliminary,
      usingFallback: n === 0,
      validCycles,
      ignoredIntervals,
      olderValidExcluded: validIntervals.length - n,
      rangeDays: cycleRangeDays,
      volatilityDays,
      volatilityLevel,
    },
    period: {
      value: periodLength,
      rawValue: rawPeriodLength,
      sampleCount: effectivePeriodSamples.length,
      samples: effectivePeriodSamples,
      usingFallback: effectivePeriodSamples.length === 0,
    },
    expectedStart,
    nextWindow,
    periodWindows,
    fertilityEnabled: fertilityReason === 'enabled',
    fertilityReason,
    fertilityWindows,
    nextFertility,
    status,
    stats: {
      count: sorted.length,
      averageCycle: n > 0 ? cycleLength : null,
      averagePeriod: effectivePeriodSamples.length > 0 ? periodLength : null,
      hasCycleData: n > 0,
      hasPeriodData: effectivePeriodSamples.length > 0,
    },
  };
}

export function getDayInfo(day, periods, forecast, today) {
  assertToday(today);
  if (!isDateString(day)) throw new Error('无效的日期：' + String(day));
  const list = Array.isArray(periods) ? periods : [];
  const record = list.find((item) => day >= item.start && day <= (item.end ?? today)) ?? null;
  let actual = null;
  let predicted = null;
  let ovulation = null;
  let fertile = null;
  if (record) {
    actual = { record, dayNumber: diffDays(day, record.start) + 1 };
  } else if (day >= today && forecast && forecast.hasRecords) {
    const window = (forecast.periodWindows ?? []).find((item) => day >= item.start && day <= item.end);
    if (window) {
      predicted = { start: window.start, end: window.end, k: window.k, preliminary: Boolean(forecast.cycle?.preliminary) };
    }
    if (!predicted && day > today && forecast.status?.type === 'ongoing' && forecast.status.expectedEnd && day <= forecast.status.expectedEnd) {
      predicted = {
        start: forecast.lastStart,
        end: forecast.status.expectedEnd,
        k: 0,
        preliminary: Boolean(forecast.cycle?.preliminary),
        ongoing: true,
        usingFallbackPeriod: Boolean(forecast.period?.usingFallback),
      };
    }
    if (forecast.fertilityEnabled) {
      const fertility = (forecast.fertilityWindows ?? []).find((item) => day >= item.fertileStart && day <= item.fertileEnd);
      if (fertility) {
        fertile = {
          start: fertility.fertileStart,
          end: fertility.fertileEnd,
          k: fertility.k,
          preliminary: Boolean(forecast.cycle?.preliminary),
        };
        if (day === fertility.ovulation) {
          ovulation = { date: fertility.ovulation, k: fertility.k, preliminary: Boolean(forecast.cycle?.preliminary) };
        }
      }
    }
  }
  let statusKind = 'none';
  let statusLabel = '无标记';
  if (actual) {
    statusKind = 'actual';
    statusLabel = '经期第 ' + actual.dayNumber + ' 天';
  } else if (predicted) {
    statusKind = 'predicted';
    statusLabel = '预计经期';
  } else if (ovulation) {
    statusKind = 'ovulation';
    statusLabel = '排卵日估算';
  } else if (fertile) {
    statusKind = 'fertile';
    statusLabel = '易孕期估算';
  }
  return { date: day, actual, predicted, ovulation, fertile, statusKind, statusLabel };
}

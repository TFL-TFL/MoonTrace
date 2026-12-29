import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonthsClamped, diffDays, fromDayNumber } from '../src/core/date.js';
import {
  LIMITS,
  ValidationError,
  buildOnboardingRecord,
  canBeOngoing,
  computeForecast,
  getActivePeriod,
  getDayInfo,
  planOnboarding,
  planSavePeriod,
  suggestEndDate,
  validatePeriodInput,
  validatePeriodSet,
  validateSettings,
} from '../src/core/model.js';

const SETTINGS = { cycleLength: 28, periodLength: 5, showFertility: true };
const TODAY = '2026-12-29';

function rec(id, start, end) {
  return { id, start, end };
}
function recordsFromStarts(starts, duration = 5) {
  return starts.map((start, index) => ({ id: 'p' + index, start, end: addDays(start, duration - 1) }));
}
function startsFrom(base, intervals) {
  const starts = [base];
  for (const interval of intervals) starts.push(addDays(starts[starts.length - 1], interval));
  return starts;
}
function assertValidation(fn, pattern, field) {
  assert.throws(fn, (error) => {
    assert.equal(error instanceof ValidationError, true, '应为 ValidationError');
    if (pattern) assert.match(error.message, pattern);
    if (field) assert.equal(error.field, field);
    return true;
  });
}

test('validateSettings 严格限制周期、经期天数与显示开关', () => {
  assert.deepEqual(validateSettings({ cycleLength: 15, periodLength: 1, showFertility: false }), { cycleLength: 15, periodLength: 1, showFertility: false });
  assert.deepEqual(validateSettings({ cycleLength: 60, periodLength: 15, showFertility: true }), { cycleLength: 60, periodLength: 15, showFertility: true });
  assertValidation(() => validateSettings({ ...SETTINGS, cycleLength: 14 }), /15–60/, 'cycleLength');
  assertValidation(() => validateSettings({ ...SETTINGS, cycleLength: 61 }), /15–60/, 'cycleLength');
  assertValidation(() => validateSettings({ ...SETTINGS, cycleLength: 28.5 }), /15–60/, 'cycleLength');
  assertValidation(() => validateSettings({ ...SETTINGS, periodLength: 0 }), /1–15/, 'periodLength');
  assertValidation(() => validateSettings({ ...SETTINGS, periodLength: 16 }), /1–15/, 'periodLength');
  assertValidation(() => validateSettings({ ...SETTINGS, showFertility: 'yes' }), /显示设置无效/, 'showFertility');
  assertValidation(() => validateSettings(null), /设置数据无效/, 'settings');
});

test('validatePeriodInput 阻止空值、未来日期、倒序与非法日期', () => {
  assert.deepEqual(validatePeriodInput({ start: '2026-12-01', end: '2026-12-05' }, TODAY), { start: '2026-12-01', end: '2026-12-05' });
  assert.deepEqual(validatePeriodInput({ start: TODAY, end: null }, TODAY), { start: TODAY, end: null });
  assertValidation(() => validatePeriodInput({ start: '', end: null }, TODAY), /请选择开始日期/, 'start');
  assertValidation(() => validatePeriodInput({ start: '2026-12-30', end: null }, TODAY), /不能晚于今天/, 'start');
  assertValidation(() => validatePeriodInput({ start: '2026-02-30', end: null }, TODAY), /开始日期无效/, 'start');
  assertValidation(() => validatePeriodInput({ start: '2026-12-05', end: '2026-12-04' }, TODAY), /不能早于开始日期/, 'end');
  assertValidation(() => validatePeriodInput({ start: '2026-12-01', end: '2026-12-30' }, TODAY), /不能晚于今天/, 'end');
  assertValidation(() => validatePeriodInput({ start: '2026-12-01', end: '' }, TODAY), /请选择结束日期/, 'end');
  assertValidation(() => validatePeriodInput({ start: '2026-12-01', end: '2026-04-31' }, TODAY), /结束日期无效/, 'end');
});

test('validatePeriodSet 校验重叠、编号唯一与排序', () => {
  const input = [rec('b', '2026-12-10', '2026-12-12'), rec('a', '2026-12-01', '2026-12-05')];
  assert.deepEqual(validatePeriodSet(input, TODAY).map((item) => item.id), ['a', 'b']);
  assertValidation(() => validatePeriodSet([rec('a', '2026-12-01', '2026-12-05'), rec('b', '2026-12-05', '2026-12-08')], TODAY), /重叠/, 'form');
  assertValidation(() => validatePeriodSet([rec('a', '2026-12-01', '2026-12-05'), rec('a', '2026-12-10', '2026-12-12')], TODAY), /编号重复/, 'form');
  assertValidation(() => validatePeriodSet([rec('a', '2026-12-01', null), rec('b', '2026-12-10', '2026-12-12')], TODAY), /重叠/, 'form');
  assertValidation(() => validatePeriodSet('bad', TODAY), /必须是列表/, 'form');
});

test('record 新增/编辑/自动结束更早的进行中记录', () => {
  const existing = [rec('a', '2026-12-20', null)];
  const snapshot = JSON.parse(JSON.stringify(existing));
  const plan = planSavePeriod(existing, { start: '2026-12-28', end: null }, { today: TODAY, newId: 'b' });
  assert.equal(plan.created, true);
  assert.deepEqual(plan.saved, { id: 'b', start: '2026-12-28', end: null });
  assert.deepEqual(plan.autoClosed, [{ id: 'a', start: '2026-12-20', end: '2026-12-27' }]);
  assert.deepEqual(plan.periods, [rec('a', '2026-12-20', '2026-12-27'), rec('b', '2026-12-28', null)]);
  assert.deepEqual(existing, snapshot, '纯函数不得修改传入记录');

  const edit = planSavePeriod([rec('a', '2026-12-01', '2026-12-05'), rec('b', '2026-12-20', null)], { start: '2026-12-02', end: '2026-12-06' }, { editingId: 'a', today: TODAY });
  assert.equal(edit.created, false);
  assert.deepEqual(edit.periods, [rec('a', '2026-12-02', '2026-12-06'), rec('b', '2026-12-20', null)]);

  const earlier = planSavePeriod([rec('a', '2026-12-20', null)], { start: '2026-12-10', end: '2026-12-12' }, { today: TODAY, newId: 'b' });
  assert.deepEqual(earlier.autoClosed, []);
  assert.deepEqual(earlier.periods, [rec('b', '2026-12-10', '2026-12-12'), rec('a', '2026-12-20', null)]);

  assertValidation(() => planSavePeriod([rec('a', '2026-12-01', '2026-12-05')], { start: '2026-12-04', end: '2026-12-08' }, { today: TODAY, newId: 'b' }), /重叠/, 'form');
  assertValidation(() => planSavePeriod(recordsFromStarts(['2026-11-20', '2026-12-20']), { start: '2026-11-20', end: null }, { editingId: 'p0', today: TODAY }), /最近一次/, 'ongoing');
  assertValidation(() => planSavePeriod([rec('a', '2026-12-01', '2026-12-05')], { start: '2026-12-30', end: null }, { today: TODAY, newId: 'b' }), /不能晚于今天/, 'start');
  assertValidation(() => planSavePeriod([], { start: '2026-12-01', end: null }, { editingId: 'missing', today: TODAY }), /不存在/, 'form');
});

test('可以标记尚未结束的仅限最新一条候选记录', () => {
  const periods = [rec('a', '2026-12-01', '2026-12-05'), rec('b', '2026-12-20', '2026-12-24')];
  assert.equal(canBeOngoing(periods, { editingId: 'b', start: '2026-12-20' }), true);
  assert.equal(canBeOngoing(periods, { editingId: 'a', start: '2026-12-01' }), false);
  assert.equal(canBeOngoing(periods, { editingId: null, start: '2026-12-28' }), true);
  assert.equal(canBeOngoing(periods, { editingId: null, start: '2026-12-10' }), false);
  assert.equal(canBeOngoing(periods, { editingId: null, start: '' }), false);
});

test('补记结束日默认值按经期天数预填并夹取今天与下一条记录', () => {
  const periods = [rec('next', '2026-12-10', '2026-12-14')];
  assert.equal(suggestEndDate({ start: '2026-12-09', periodLength: 5, periods: [], today: TODAY }), '2026-12-13');
  assert.equal(suggestEndDate({ start: '2026-12-09', periodLength: 5, periods, today: TODAY }), '2026-12-09');
  assert.equal(suggestEndDate({ start: '2026-12-01', periodLength: 5, periods, today: TODAY }), '2026-12-05');
  assert.equal(suggestEndDate({ start: '2026-12-09', periodLength: 10, periods, today: TODAY }), '2026-12-09');
  assert.equal(suggestEndDate({ start: '2026-12-01', periodLength: 5, periods, editingId: 'next', today: TODAY }), '2026-12-05');
  assert.equal(suggestEndDate({ start: '2026-12-30', periodLength: 5, periods, today: TODAY }), '');
});

test('首次引导按今天是否落在预计经期内决定结束日', () => {
  assert.deepEqual(buildOnboardingRecord('2026-12-01', 5, TODAY, 'p1'), rec('p1', '2026-12-01', '2026-12-05'));
  assert.deepEqual(buildOnboardingRecord('2026-12-28', 5, TODAY, 'p1'), rec('p1', '2026-12-28', null));
  assert.deepEqual(buildOnboardingRecord('2026-12-27', 2, TODAY, 'p1'), rec('p1', '2026-12-27', '2026-12-28'));
  assertValidation(() => buildOnboardingRecord('2026-12-30', 5, TODAY, 'p1'), /不能晚于今天/, 'start');
  assertValidation(() => buildOnboardingRecord('', 5, TODAY, 'p1'), /请选择上次月经开始日期/, 'start');
  const plan = planOnboarding({ settings: SETTINGS, start: '2026-12-01', today: TODAY, newId: 'p1' });
  assert.deepEqual(plan.periods, [rec('p1', '2026-12-01', '2026-12-05')]);
  const skip = planOnboarding({ settings: SETTINGS, today: TODAY });
  assert.deepEqual(skip.periods, []);
  assert.equal(skip.created, null);
});

test('无记录时返回空状态，不显示预测', () => {
  const forecast = computeForecast([], SETTINGS, TODAY);
  assert.equal(forecast.hasRecords, false);
  assert.equal(forecast.nextWindow, null);
  assert.equal(forecast.nextFertility, null);
  assert.equal(forecast.expectedStart, null);
  assert.equal(forecast.status.type, 'empty');
  assert.equal(forecast.status.title, '记录你的第一次经期');
  assert.equal(forecast.status.primary, 'start');
  assert.equal(forecast.stats.count, 0);
  assert.equal(forecast.stats.averageCycle, null);
  assert.equal(forecast.stats.averagePeriod, null);
  assert.equal(forecast.period.usingFallback, true);
  assert.deepEqual(forecast.periodWindows, []);
});

test('验收场景 2：12-01 开始、周期 28、经期 5，12-29 显示预计今天开始与下一轮易孕期', () => {
  const periods = [rec('p1', '2026-12-01', '2026-12-05')];
  const forecast = computeForecast(periods, SETTINGS, TODAY);
  assert.equal(forecast.status.title, '预计今天开始');
  assert.equal(forecast.status.type, 'in-range');
  assert.equal(forecast.status.subtitle, '预计开始区间：12月29日');
  assert.deepEqual(forecast.nextWindow, { k: 1, start: '2026-12-29', end: '2027-01-02' });
  assert.deepEqual(forecast.nextFertility, { k: 2, periodStart: '2027-01-26', ovulation: '2027-01-12', fertileStart: '2027-01-07', fertileEnd: '2027-01-16' });
  assert.equal(forecast.cycle.value, 28);
  assert.equal(forecast.cycle.n, 0);
  assert.equal(forecast.cycle.preliminary, true);
  assert.equal(forecast.period.value, 5);
  const day = getDayInfo('2026-12-29', periods, forecast, TODAY);
  assert.equal(day.statusKind, 'predicted');
  assert.equal(day.statusLabel, '预计经期');
  assert.deepEqual(day.predicted, { start: '2026-12-29', end: '2027-01-02', k: 1, preliminary: true });
});

test('验收场景 3：11-20 开始、周期 28，12-29 显示已推迟 11 天与再下一个窗口', () => {
  const periods = [rec('p1', '2026-11-20', '2026-11-24')];
  const forecast = computeForecast(periods, SETTINGS, TODAY);
  assert.equal(forecast.status.title, '预计已推迟 11 天');
  assert.equal(forecast.status.type, 'overdue');
  assert.equal(forecast.status.lateDays, 11);
  assert.equal(forecast.status.subtitle, '原预计开始区间：12月18日；记录后会重新计算');
  assert.deepEqual(forecast.nextWindow, { k: 2, start: '2027-01-15', end: '2027-01-19' });
  assert.deepEqual(forecast.expectedStart, { mean: '2026-12-18', rangeStart: '2026-12-18', rangeEnd: '2026-12-18' });
  assert.equal(forecast.nextFertility.ovulation, '2027-01-01');
  assert.equal(forecast.nextFertility.fertileStart, '2026-12-27');
  assert.equal(forecast.nextFertility.fertileEnd, '2027-01-05');
});

test('超过 30 天不再显示具体推迟天数，但保留来月经了', () => {
  const thirty = computeForecast([rec('p1', '2026-11-01', '2026-11-05')], SETTINGS, TODAY);
  assert.equal(thirty.status.lateDays, 30);
  assert.equal(thirty.status.title, '预计已推迟 30 天');
  const stale = computeForecast([rec('p1', '2026-10-31', '2026-11-04')], SETTINGS, TODAY);
  assert.equal(stale.status.lateDays, 31);
  assert.equal(stale.status.type, 'stale');
  assert.equal(stale.status.title, '记下最近的经期，更新预测');
  assert.match(stale.status.subtitle, /原预计开始：11月28日/);
  assert.equal(stale.status.primary, 'start');
  assert.equal(stale.status.primaryLabel, '来月经了');
  const longStale = computeForecast([rec('p1', '2026-10-01', '2026-10-05')], SETTINGS, TODAY);
  assert.equal(longStale.status.type, 'stale');
  assert.deepEqual(longStale.nextWindow, { k: 4, start: '2027-01-21', end: '2027-01-25' });
});

test('有效周期只取最近 6 个 15–90 天区间，并列出被忽略的间隔', () => {
  const starts = startsFrom('2025-01-01', [10, 120, 28, 30, 27, 31, 29, 33, 26]);
  const periods = recordsFromStarts(starts);
  const forecast = computeForecast(periods, SETTINGS, '2026-01-10');
  assert.deepEqual(forecast.cycle.validCycles.map((item) => item.days), [30, 27, 31, 29, 33, 26]);
  assert.equal(forecast.cycle.n, 6);
  assert.equal(forecast.cycle.value, 29);
  assert.deepEqual(forecast.cycle.rangeDays, [26, 33]);
  assert.equal(forecast.cycle.volatilityDays, 7);
  assert.equal(forecast.cycle.volatilityLevel, 'steady');
  assert.equal(forecast.cycle.olderValidExcluded, 1);
  assert.deepEqual(forecast.cycle.ignoredIntervals.map((item) => [item.days, item.reason]), [[10, 'short'], [120, 'long']]);
  assert.equal(forecast.status.title, '预计已推迟 7 天');
  assert.equal(forecast.recursive, undefined);
});

test('边界间隔：14 天忽略，15 与 90 天有效，91 天忽略', () => {
  const periods = recordsFromStarts(startsFrom('2025-01-01', [14, 15, 90, 90, 91]));
  const forecast = computeForecast(periods, SETTINGS, '2025-12-01');
  assert.deepEqual(forecast.cycle.validCycles.map((item) => item.days), [15, 90, 90]);
  assert.deepEqual(forecast.cycle.ignoredIntervals.map((item) => [item.days, item.reason]), [[14, 'short'], [91, 'long']]);
  assert.equal(LIMITS.minValidInterval, 15);
  assert.equal(LIMITS.maxValidInterval, 90);
});

test('平均经期只取最近最多 6 条已结束且时长 1–15 天的记录', () => {
  const periods = [
    rec('a', '2026-08-01', '2026-08-04'),
    rec('b', '2026-08-29', '2026-09-03'),
    rec('c', '2026-09-26', '2026-10-11'),
    rec('d', '2026-10-24', '2026-10-31'),
    rec('e', '2026-11-20', null),
  ];
  const forecast = computeForecast(periods, SETTINGS, '2026-11-25');
  assert.equal(forecast.cycle.value, 28);
  assert.equal(forecast.cycle.n, 4);
  assert.equal(forecast.period.sampleCount, 3);
  assert.deepEqual(forecast.period.samples.map((item) => item.duration), [8, 6, 4]);
  assert.equal(forecast.period.rawValue, 6);
  assert.equal(forecast.period.value, 6);
  assert.equal(forecast.stats.averagePeriod, 6);
  assert.equal(forecast.stats.averageCycle, 28);
});

test('只有 2 条记录时 n=1、单日区间并标明初步估算', () => {
  const periods = recordsFromStarts(['2026-11-01', '2026-12-01']);
  const forecast = computeForecast(periods, SETTINGS, '2026-12-10');
  assert.equal(forecast.cycle.n, 1);
  assert.equal(forecast.cycle.value, 30);
  assert.equal(forecast.cycle.preliminary, true);
  assert.deepEqual(forecast.cycle.rangeDays, [30, 30]);
  assert.equal(forecast.status.type, 'countdown');
  assert.equal(forecast.status.title, '距下次月经约 21 天');
  assert.equal(forecast.status.subtitle, '预计 12月31日 开始 · 初步估算');
  assert.deepEqual(forecast.nextWindow, { k: 1, start: '2026-12-31', end: '2027-01-04' });
  assert.equal(forecast.stats.averageCycle, 30);
  assert.equal(forecast.cycle.validCycles[0].days, 30);
});

test('波动三档：≤7 正常、8–14 周期有些波动、>14 首页改为可能区间', () => {
  function volatilityForecast(extra, todayOffset) {
    const intervals = [28, 28 + extra];
    const starts = startsFrom('2026-01-01', intervals);
    const periods = recordsFromStarts(starts);
    const today = addDays(starts[starts.length - 1], todayOffset);
    return computeForecast(periods, SETTINGS, today);
  }
  const steady = volatilityForecast(7, 28);
  assert.equal(steady.cycle.volatilityDays, 7);
  assert.equal(steady.cycle.volatilityLevel, 'steady');
  assert.equal(steady.status.type, 'in-range');
  assert.equal(steady.status.volatilityNote, null);

  const someEight = volatilityForecast(8, 28);
  assert.equal(someEight.cycle.volatilityLevel, 'some');
  assert.equal(someEight.status.type, 'in-range');
  assert.equal(someEight.status.volatilityNote, '周期有些波动，仅供参考');

  const someFourteen = volatilityForecast(14, 28);
  assert.equal(someFourteen.cycle.volatilityLevel, 'some');
  assert.equal(someFourteen.status.volatilityNote, '周期有些波动，仅供参考');

  const high = volatilityForecast(15, 28);
  assert.equal(high.cycle.volatilityLevel, 'high');
  assert.equal(high.status.type, 'high-volatility');
  assert.match(high.status.title, /^下次经期可能在 /);
  assert.match(high.status.title, /–/);
  assert.equal(high.status.subtitle, '周期波动较大，仅供参考');

  const highLate = volatilityForecast(15, 50);
  assert.equal(highLate.status.type, 'high-volatility');
  assert.equal(highLate.status.lateDays, 7);
  assert.equal(highLate.status.subtitle, '周期波动较大，仅供参考；已超过预计区间 7 天');
  const highStale = volatilityForecast(15, 75);
  assert.equal(highStale.status.type, 'stale');
});

test('首页状态优先级：进行中 > 今天结束 > 空 > 预测', () => {
  const ongoingPeriods = [rec('a', '2026-11-27', '2026-12-01'), rec('b', '2026-12-25', null)];
  const ongoing = computeForecast(ongoingPeriods, SETTINGS, TODAY);
  assert.equal(ongoing.status.type, 'ongoing');
  assert.equal(ongoing.status.title, '经期第 5 天');
  assert.match(ongoing.status.subtitle, /已持续 5 天 · 尚未记录结束日；预计结束 12月29日/);
  assert.equal(ongoing.status.primary, 'end');
  assert.equal(ongoing.status.secondary, 'add');
  assert.equal(ongoing.status.recordId, 'b');

  const endedToday = computeForecast([rec('a', '2026-12-01', '2026-12-29')], SETTINGS, TODAY);
  assert.equal(endedToday.status.type, 'ended-today');
  assert.equal(endedToday.status.title, '本次经期已结束');
  assert.equal(endedToday.status.subtitle, '已记录：12月1日–12月29日');
  assert.equal(endedToday.status.primary, null);
  assert.equal(endedToday.status.secondary, 'edit');
  assert.equal(endedToday.status.recordId, 'a');
  assert.equal(getActivePeriod([rec('a', '2026-12-01', '2026-12-05')]), null);
  assert.equal(getActivePeriod(ongoingPeriods).id, 'b');
});

test('进行中的经期按设置把剩余天数标为预计经期，设置变化同步更新', () => {
  const today = '2026-12-30';
  const periods = [rec('a', '2026-12-26', null)];
  const six = computeForecast(periods, { ...SETTINGS, periodLength: 6 }, today);
  assert.equal(six.status.type, 'ongoing');
  assert.equal(six.status.expectedEnd, '2026-12-31');
  assert.equal(six.period.value, 6);
  assert.equal(six.period.usingFallback, true);
  assert.deepEqual(six.periodWindows[0], { k: 1, start: '2027-01-23', end: '2027-01-28' });
  const tomorrow = getDayInfo('2026-12-31', periods, six, today);
  assert.equal(tomorrow.statusKind, 'predicted');
  assert.equal(tomorrow.statusLabel, '预计经期');
  assert.deepEqual(tomorrow.predicted, {
    start: '2026-12-26',
    end: '2026-12-31',
    k: 0,
    preliminary: true,
    ongoing: true,
    usingFallbackPeriod: true,
  });
  assert.equal(getDayInfo('2027-01-01', periods, six, today).statusKind, 'none');

  const five = computeForecast(periods, { ...SETTINGS, periodLength: 5 }, today);
  assert.equal(five.status.expectedEnd, '2026-12-30');
  assert.equal(getDayInfo('2026-12-31', periods, five, today).predicted, null);
  assert.deepEqual(five.periodWindows[0], { k: 1, start: '2027-01-23', end: '2027-01-27' });

  const seven = computeForecast(periods, { ...SETTINGS, periodLength: 7 }, today);
  assert.equal(seven.status.expectedEnd, '2027-01-01');
  assert.equal(getDayInfo('2027-01-01', periods, seven, today).statusKind, 'predicted');
  assert.deepEqual(seven.periodWindows[0], { k: 1, start: '2027-01-23', end: '2027-01-29' });
});

test('预计日到达后自动计入进行中记录，手动修正与历史平均优先', () => {
  const settings = { ...SETTINGS, periodLength: 6 };
  const ongoing = [rec('a', '2026-12-26', null)];
  const arrival = getDayInfo('2026-12-31', ongoing, computeForecast(ongoing, settings, '2026-12-31'), '2026-12-31');
  assert.equal(arrival.statusKind, 'actual');
  assert.equal(arrival.actual.dayNumber, 6);
  assert.equal(arrival.predicted, null);

  const ended = [rec('a', '2026-12-26', '2026-12-30')];
  const endedForecast = computeForecast(ended, settings, '2026-12-31');
  const corrected = getDayInfo('2026-12-31', ended, endedForecast, '2026-12-31');
  assert.equal(corrected.statusKind, 'none');
  assert.equal(corrected.predicted, null);

  const history = [rec('a', '2026-11-20', '2026-11-24'), rec('b', '2026-12-26', null)];
  const historyForecast = computeForecast(history, settings, '2026-12-30');
  assert.equal(historyForecast.period.value, 5);
  assert.equal(historyForecast.period.usingFallback, false);
  assert.equal(historyForecast.status.expectedEnd, '2026-12-30');
  assert.equal(getDayInfo('2026-12-31', history, historyForecast, '2026-12-30').predicted, null);
});

test('排卵/易孕期开关与 C<21 时不估算', () => {
  const periods = [rec('p1', '2026-12-01', '2026-12-05')];
  const hidden = computeForecast(periods, { ...SETTINGS, showFertility: false }, TODAY);
  assert.equal(hidden.fertilityEnabled, false);
  assert.equal(hidden.fertilityReason, 'disabled');
  assert.equal(hidden.nextFertility, null);
  assert.deepEqual(hidden.fertilityWindows, []);
  const day = getDayInfo('2026-12-29', periods, hidden, TODAY);
  assert.equal(day.fertile, null);
  assert.equal(day.ovulation, null);

  const shortCycle = computeForecast(periods, { cycleLength: 20, periodLength: 5, showFertility: true }, TODAY);
  assert.equal(shortCycle.cycle.value, 20);
  assert.equal(shortCycle.fertilityEnabled, false);
  assert.equal(shortCycle.fertilityReason, 'short-cycle');
  assert.equal(shortCycle.nextFertility, null);
});

test('首页事实与日历标记来自同一份预测数据', () => {
  const periods = recordsFromStarts(['2026-10-25', '2026-11-22', '2026-12-19']);
  const forecast = computeForecast(periods, SETTINGS, TODAY);
  assert.equal(forecast.status.title, '距下次月经约 17 天');
  assert.deepEqual(forecast.nextWindow, { k: 1, start: '2027-01-16', end: '2027-01-20' });
  assert.deepEqual(forecast.nextFertility, { k: 1, periodStart: '2027-01-16', ovulation: '2027-01-02', fertileStart: '2026-12-28', fertileEnd: '2027-01-06' });
  const actual = getDayInfo('2026-12-21', periods, forecast, TODAY);
  assert.equal(actual.statusKind, 'actual');
  assert.equal(actual.actual.dayNumber, 3);
  assert.equal(actual.statusLabel, '经期第 3 天');
  assert.equal(actual.predicted, null);
  const fertileToday = getDayInfo('2026-12-29', periods, forecast, TODAY);
  assert.equal(fertileToday.statusKind, 'fertile');
  assert.equal(fertileToday.statusLabel, '易孕期估算');
  assert.deepEqual(fertileToday.fertile, { start: '2026-12-28', end: '2027-01-06', k: 1, preliminary: false });
  const ovulation = getDayInfo('2027-01-02', periods, forecast, TODAY);
  assert.equal(ovulation.statusKind, 'ovulation');
  assert.equal(ovulation.statusLabel, '排卵日估算');
  const predicted = getDayInfo('2027-01-16', periods, forecast, TODAY);
  assert.equal(predicted.statusKind, 'predicted');
  assert.equal(predicted.statusLabel, '预计经期');
  const past = getDayInfo('2026-12-10', periods, forecast, TODAY);
  assert.equal(past.statusKind, 'none');
  assert.equal(past.statusLabel, '无标记');
  const futureAfterPredicted = getDayInfo('2027-02-01', periods, forecast, TODAY);
  assert.equal(futureAfterPredicted.predicted, null);
});

test('预测窗口不早于今天且最多生成到今天 12 个月后', () => {
  const forecast = computeForecast([rec('p1', '2026-12-01', '2026-12-05')], SETTINGS, TODAY);
  const horizon = addMonthsClamped(TODAY, 12);
  assert.equal(forecast.horizon, horizon);
  assert.equal(forecast.periodWindows.length, 14);
  assert.equal(forecast.periodWindows[0].start, '2026-12-29');
  for (const window of forecast.periodWindows) {
    assert.ok(window.start <= horizon);
    assert.ok(window.end >= TODAY);
    assert.equal(diffDays(window.end, window.start), 4);
  }
  assert.equal(forecast.periodWindows[forecast.periodWindows.length - 1].start, '2027-12-28');
  for (const window of forecast.fertilityWindows) {
    assert.ok(window.periodStart <= horizon);
    assert.ok(window.fertileEnd >= TODAY);
    assert.equal(diffDays(window.fertileEnd, window.fertileStart), 9);
    assert.equal(diffDays(window.periodStart, window.ovulation), 14);
  }
});

test('预测不修改记录，且 getActivePeriod 只挑进行中的记录', () => {
  const periods = [rec('a', '2026-12-01', '2026-12-05'), rec('b', '2026-12-20', null)];
  const snapshot = JSON.parse(JSON.stringify(periods));
  computeForecast(periods, SETTINGS, TODAY);
  assert.deepEqual(periods, snapshot);
  assert.equal(getActivePeriod(periods).id, 'b');
  assert.equal(getActivePeriod([rec('a', '2026-12-01', '2026-12-05')]), null);
  assert.equal(getActivePeriod([]), null);
});

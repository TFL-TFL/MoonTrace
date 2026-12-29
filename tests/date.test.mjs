import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  addMonthsClamped,
  compareDates,
  compactDate,
  dateParts,
  daysInMonth,
  diffDays,
  formatDateParts,
  formatLongDateWithWeekday,
  formatMonthDay,
  formatMonthDayRange,
  formatRecordRange,
  formatWeekday,
  formatYearMonth,
  fromDayNumber,
  getYearMonth,
  isDateString,
  localToday,
  toDayNumber,
  weekdayIndexMonday,
} from '../src/core/date.js';

test('isDateString 仅接受真实存在的 YYYY-MM-DD 日期', () => {
  assert.equal(isDateString('2026-12-29'), true);
  assert.equal(isDateString('2028-02-29'), true);
  assert.equal(isDateString('2026-02-29'), false);
  assert.equal(isDateString('2026-02-30'), false);
  assert.equal(isDateString('2026-13-01'), false);
  assert.equal(isDateString('2026-00-10'), false);
  assert.equal(isDateString('2026-1-01'), false);
  assert.equal(isDateString(' 2026-12-29'), false);
  assert.equal(isDateString('2026/12/29'), false);
  assert.equal(isDateString(null), false);
  assert.equal(isDateString(20261229), false);
});

test('日期加减跨年、闰年与日差', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(diffDays('2027-01-01', '2026-12-31'), 1);
  assert.equal(diffDays('2026-12-31', '2027-01-01'), -1);
  assert.equal(compareDates('2026-12-29', '2026-12-29'), 0);
  assert.equal(compareDates('2026-12-29', '2026-12-28'), 1);
  assert.equal(fromDayNumber(toDayNumber('2028-02-29')), '2028-02-29');
});

test('localToday 使用设备本地年月日，不做 UTC 截断', () => {
  assert.equal(localToday(new Date(2026, 11, 29, 23, 59, 59)), '2026-12-29');
  assert.equal(localToday(new Date(2027, 0, 1, 0, 0, 1)), '2027-01-01');
  assert.equal(localToday(new Date(2028, 1, 29, 12, 0, 0)), '2028-02-29');
  assert.throws(() => localToday(new Date('invalid')), /无效的时间/);
});

test('日期解析与格式化', () => {
  assert.deepEqual(dateParts('2026-12-29'), { year: 2026, month: 12, day: 29 });
  assert.equal(formatDateParts(2026, 1, 5), '2026-01-05');
  assert.equal(formatMonthDay('2026-01-05'), '1月5日');
  assert.equal(formatMonthDayRange('2026-01-05', '2026-01-09'), '1月5日–1月9日');
  assert.equal(formatMonthDayRange('2026-01-05', '2026-01-05'), '1月5日');
  assert.equal(formatWeekday('2026-12-29'), '周二');
  assert.equal(formatLongDateWithWeekday('2026-12-29'), '12月29日 周二');
  assert.equal(formatLongDateWithWeekday('2027-01-01'), '1月1日 周五');
  assert.equal(formatYearMonth(2026, 12), '2026年12月');
  assert.equal(compactDate('2026-12-29'), '20261229');
  assert.deepEqual(getYearMonth('2026-12-29'), { year: 2026, month: 12 });
});

test('记录范围在跨年时带年份，进行中显示至今', () => {
  assert.equal(formatRecordRange('2025-12-28', '2026-01-03', '2026-01-10'), '2025年12月28日–2026年1月3日');
  assert.equal(formatRecordRange('2026-01-01', '2026-01-05', '2026-01-10'), '1月1日–1月5日');
  assert.equal(formatRecordRange('2025-12-30', null, '2026-01-02'), '2025年12月30日–至今');
  assert.equal(formatRecordRange('2026-12-30', null, '2027-01-02'), '2026年12月30日–至今');
  assert.equal(formatRecordRange('2026-12-30', null, '2026-12-31'), '12月30日–至今');
});

test('月份长度、月份加减夹取与周一起始索引', () => {
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2026, 12), 31);
  assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsClamped('2026-12-31', 2), '2027-02-28');
  assert.equal(addMonthsClamped('2028-02-29', 12), '2029-02-28');
  assert.equal(addMonthsClamped('2026-03-31', -1), '2026-02-28');
  assert.equal(weekdayIndexMonday('2026-12-28'), 0);
  assert.equal(weekdayIndexMonday('2026-12-29'), 1);
  assert.equal(weekdayIndexMonday('2027-01-03'), 6);
});

test('非法日期与越界加减会给出明确错误', () => {
  assert.throws(() => addDays('2026-02-30', 1), /无效的本地日期/);
  assert.throws(() => addDays('2026-12-29', 1.5), /加减天数必须是整数/);
  assert.throws(() => fromDayNumber(1.2), /无效的日序号/);
  assert.throws(() => addMonthsClamped('2026-12-29', 0.5), /增加月份必须是整数/);
});

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86400000;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function padNumber(value, length) {
  return String(value).padStart(length, '0');
}

export function isDateString(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function dateParts(value) {
  if (!isDateString(value)) throw new Error('无效的本地日期：' + String(value));
  const match = DATE_PATTERN.exec(value);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

export function formatDateParts(year, month, day) {
  return padNumber(year, 4) + '-' + padNumber(month, 2) + '-' + padNumber(day, 2);
}

export function toDayNumber(value) {
  const { year, month, day } = dateParts(value);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

export function fromDayNumber(dayNumber) {
  if (!Number.isInteger(dayNumber)) throw new Error('无效的日序号：' + String(dayNumber));
  const date = new Date(dayNumber * DAY_MS);
  const year = date.getUTCFullYear();
  if (year < 1 || year > 9999) throw new Error('日期超出支持范围');
  return formatDateParts(year, date.getUTCMonth() + 1, date.getUTCDate());
}

export function addDays(value, amount) {
  if (!Number.isInteger(amount)) throw new Error('加减天数必须是整数');
  return fromDayNumber(toDayNumber(value) + amount);
}

export function diffDays(later, earlier) {
  return toDayNumber(later) - toDayNumber(earlier);
}

export function compareDates(left, right) {
  return Math.sign(diffDays(left, right));
}

export function localToday(now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error('无效的时间');
  return formatDateParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function formatMonthDay(value) {
  const { month, day } = dateParts(value);
  return month + '月' + day + '日';
}

export function formatMonthDayRange(start, end) {
  if (start === end) return formatMonthDay(start);
  return formatMonthDay(start) + '–' + formatMonthDay(end);
}

export function formatRecordRange(start, end, today) {
  const startParts = dateParts(start);
  if (end === null) {
    const todayParts = dateParts(today);
    if (startParts.year !== todayParts.year) {
      return startParts.year + '年' + formatMonthDay(start) + '–至今';
    }
    return formatMonthDay(start) + '–至今';
  }
  const endParts = dateParts(end);
  if (startParts.year !== endParts.year) {
    return startParts.year + '年' + formatMonthDay(start) + '–' + endParts.year + '年' + formatMonthDay(end);
  }
  return formatMonthDayRange(start, end);
}

export function formatWeekday(value) {
  const { year, month, day } = dateParts(value);
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

export function formatLongDateWithWeekday(value) {
  return formatMonthDay(value) + ' ' + formatWeekday(value);
}

export function formatYearMonth(year, month) {
  return year + '年' + month + '月';
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addMonthsClamped(value, months) {
  if (!Number.isInteger(months)) throw new Error('增加月份必须是整数');
  const { year, month, day } = dateParts(value);
  const zeroBased = (month - 1) + months;
  const targetYear = year + Math.floor(zeroBased / 12);
  const targetMonth = ((zeroBased % 12) + 12) % 12 + 1;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return formatDateParts(targetYear, targetMonth, targetDay);
}

export function weekdayIndexMonday(value) {
  const { year, month, day } = dateParts(value);
  const sundayBased = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return (sundayBased + 6) % 7;
}

export function getYearMonth(value) {
  const { year, month } = dateParts(value);
  return { year, month };
}

export function compactDate(value) {
  return value.replaceAll('-', '');
}

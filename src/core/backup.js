import { compactDate, isDateString } from './date.js';
import { isPlainObject, validatePeriodSet, validateSettings } from './model.js';

export const BACKUP_APP = 'yueji';
export const BACKUP_SCHEMA = 1;

export class BackupValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BackupValidationError';
  }
}

function fail(message) {
  throw new BackupValidationError(message);
}

export function buildBackup(options) {
  const { periods, settings, today, now = new Date(), pretty = true } = options ?? {};
  if (!Array.isArray(periods)) throw new TypeError('导出需要经期记录列表');
  if (!isDateString(today)) throw new TypeError('无效的今天日期');
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new TypeError('无效的导出时间');
  const validSettings = validateSettings(settings);
  const validPeriods = validatePeriodSet(periods, today);
  const payload = {
    app: BACKUP_APP,
    schema: BACKUP_SCHEMA,
    exportedAt: now.toISOString(),
    data: {
      settings: {
        cycleLength: validSettings.cycleLength,
        periodLength: validSettings.periodLength,
        showFertility: validSettings.showFertility,
      },
      periods: validPeriods.map((item) => ({ id: item.id, start: item.start, end: item.end })),
    },
  };
  return {
    payload,
    filename: 'yueji-backup-' + compactDate(today) + '.json',
    text: JSON.stringify(payload, null, pretty ? 2 : 0),
  };
}

export function validateBackupObject(value, options = {}) {
  const { today } = options;
  if (!isDateString(today)) throw new TypeError('无效的今天日期');
  if (!isPlainObject(value)) fail('这不是有效的备份文件');
  if (value.app !== BACKUP_APP) fail('这不是月迹的备份文件');
  if (value.schema !== BACKUP_SCHEMA) fail('备份文件的版本不受支持');
  if (typeof value.exportedAt !== 'string' || value.exportedAt.trim() === '' || Number.isNaN(Date.parse(value.exportedAt))) {
    fail('备份文件的导出时间无效');
  }
  if (!isPlainObject(value.data)) fail('备份文件缺少数据');
  if (!isPlainObject(value.data.settings)) fail('备份文件缺少设置数据');
  let settings;
  try {
    settings = validateSettings(value.data.settings);
  } catch (cause) {
    fail('备份文件中的设置无效：' + cause.message);
  }
  if (!Array.isArray(value.data.periods)) fail('备份文件中的经期记录格式无效');
  let periods;
  try {
    periods = validatePeriodSet(value.data.periods, today);
  } catch (cause) {
    fail('备份文件中的经期记录无效：' + cause.message);
  }
  return { settings, periods };
}

export function parseBackup(text, options = {}) {
  if (typeof text !== 'string' || text.trim() === '') fail('备份文件内容为空');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail('这不是有效的备份文件');
  }
  return validateBackupObject(parsed, options);
}

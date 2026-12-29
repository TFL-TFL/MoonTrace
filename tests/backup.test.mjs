import test from 'node:test';
import assert from 'node:assert/strict';
import { BackupValidationError, buildBackup, parseBackup, validateBackupObject } from '../src/core/backup.js';
import { addDays, localToday } from '../src/core/date.js';

const TODAY = '2026-12-29';
const SETTINGS = { cycleLength: 28, periodLength: 5, showFertility: true };
const PERIODS = [
  { id: 'p2', start: '2026-12-19', end: '2026-12-23' },
  { id: 'p1', start: '2026-11-22', end: '2026-11-26' },
];

function expectBackupError(fn, pattern) {
  assert.throws(fn, (error) => {
    assert.equal(error instanceof BackupValidationError, true, '应为 BackupValidationError');
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}
function samplePayload() {
  return JSON.parse(buildBackup({ periods: PERIODS, settings: SETTINGS, today: TODAY, now: new Date('2026-12-29T10:00:00.000Z') }).text);
}

test('导出结构与文件名校验', () => {
  const now = new Date('2026-12-29T10:00:00.000Z');
  const backup = buildBackup({ periods: PERIODS, settings: SETTINGS, today: TODAY, now });
  assert.equal(backup.filename, 'yueji-backup-20261229.json');
  assert.equal(backup.payload.app, 'yueji');
  assert.equal(backup.payload.schema, 1);
  assert.equal(backup.payload.exportedAt, '2026-12-29T10:00:00.000Z');
  assert.deepEqual(backup.payload.data.settings, SETTINGS);
  assert.deepEqual(backup.payload.data.periods, [
    { id: 'p1', start: '2026-11-22', end: '2026-11-26' },
    { id: 'p2', start: '2026-12-19', end: '2026-12-23' },
  ]);
  assert.deepEqual(JSON.parse(backup.text), backup.payload);
  assert.match(backup.text, /\n  "app": "yueji"/);
  const compact = buildBackup({ periods: [], settings: SETTINGS, today: TODAY, now, pretty: false });
  assert.equal(compact.text.includes('\n'), false);
});

test('合法备份完整往返，暂停中的最新记录也可保存', () => {
  const payload = samplePayload();
  payload.data.periods.push({ id: 'p3', start: '2026-12-28', end: null });
  const parsed = validateBackupObject(payload, { today: TODAY });
  assert.deepEqual(parsed.settings, SETTINGS);
  assert.deepEqual(parsed.periods.map((item) => item.id), ['p1', 'p2', 'p3']);
  assert.equal(parsed.periods[2].end, null);
  const reparsed = parseBackup(JSON.stringify(payload), { today: TODAY });
  assert.deepEqual(reparsed, parsed);
});

test('拒绝不是有效 JSON、不是月迹、版本不符的备份', () => {
  expectBackupError(() => parseBackup('not json', { today: TODAY }), /这不是有效的备份文件/);
  expectBackupError(() => parseBackup('', { today: TODAY }), /内容为空/);
  expectBackupError(() => parseBackup('[]', { today: TODAY }), /这不是有效的备份文件/);
  const wrongApp = samplePayload();
  wrongApp.app = 'other';
  expectBackupError(() => validateBackupObject(wrongApp, { today: TODAY }), /不是月迹的备份文件/);
  const wrongSchema = samplePayload();
  wrongSchema.schema = 2;
  expectBackupError(() => validateBackupObject(wrongSchema, { today: TODAY }), /版本不受支持/);
  const badTime = samplePayload();
  badTime.exportedAt = 'not-a-date';
  expectBackupError(() => validateBackupObject(badTime, { today: TODAY }), /导出时间无效/);
  const badData = samplePayload();
  badData.data = null;
  expectBackupError(() => validateBackupObject(badData, { today: TODAY }), /缺少数据/);
});

test('设置字段逐项严格校验', () => {
  for (const patch of [
    { cycleLength: 14 },
    { cycleLength: 61 },
    { cycleLength: 28.5 },
    { periodLength: 0 },
    { periodLength: 16 },
    { showFertility: 'true' },
  ]) {
    const payload = samplePayload();
    payload.data.settings = { ...payload.data.settings, ...patch };
    expectBackupError(() => validateBackupObject(payload, { today: TODAY }), /设置无效/);
  }
  const missing = samplePayload();
  delete missing.data.settings;
  expectBackupError(() => validateBackupObject(missing, { today: TODAY }), /缺少设置数据/);
});

test('记录逐项严格校验：日期、倒序、未来、重叠、未结束记录', () => {
  const cases = [
    [() => { const p = samplePayload(); p.data.periods[0].start = '2026-02-30'; return p; }, /经期记录无效/],
    [() => { const p = samplePayload(); p.data.periods[0].end = '2026-11-21'; return p; }, /不能早于开始日期/],
    [() => { const p = samplePayload(); p.data.periods[0].end = '2026-12-30'; return p; }, /不能晚于今天/],
    [() => { const p = samplePayload(); p.data.periods[0].start = '2026-12-30'; p.data.periods[0].end = null; return p; }, /不能晚于今天/],
    [() => { const p = samplePayload(); p.data.periods[0].end = '2026-12-20'; return p; }, /重叠/],
    [() => { const p = samplePayload(); p.data.periods[0].id = ''; return p; }, /编号无效/],
    [() => { const p = samplePayload(); p.data.periods[1].id = 'p1'; return p; }, /编号重复/],
    [() => { const p = samplePayload(); p.data.periods[0].end = null; return p; }, /重叠/],
  ];
  for (const [make, pattern] of cases) {
    expectBackupError(() => validateBackupObject(make(), { today: TODAY }), pattern);
  }
  const periodsMissing = samplePayload();
  periodsMissing.data.periods = {};
  expectBackupError(() => validateBackupObject(periodsMissing, { today: TODAY }), /经期记录格式无效/);
  const extraOngoing = samplePayload();
  extraOngoing.data.periods.push({ id: 'p3', start: '2026-12-28', end: null }, { id: 'p4', start: '2026-12-28', end: '2026-12-29' });
  expectBackupError(() => validateBackupObject(extraOngoing, { today: TODAY }), /重叠|最近一次/);
});

test('校验失败不修改传入对象；日期跨年/闰年按本地日期校验', () => {
  const payload = samplePayload();
  const snapshot = JSON.stringify(payload);
  validateBackupObject(payload, { today: TODAY });
  assert.equal(JSON.stringify(payload), snapshot);
  const leap = samplePayload();
  leap.data.periods = [{ id: 'x', start: '2028-02-29', end: '2028-02-29' }];
  expectBackupError(() => validateBackupObject(leap, { today: TODAY }), /不能晚于今天/);
  const validLeap = validateBackupObject(leap, { today: '2028-03-01' });
  assert.equal(validLeap.periods[0].start, '2028-02-29');
  const today = localToday(new Date(2026, 11, 29, 23, 59));
  assert.equal(today, '2026-12-29');
  assert.equal(addDays(today, 1), '2026-12-30');
});

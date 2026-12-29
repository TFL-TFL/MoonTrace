import { isDateString, localToday } from './core/date.js';
import {
  DEFAULT_SETTINGS,
  DEFAULT_UI,
  ValidationError,
  planOnboarding,
  planSavePeriod,
  validatePeriodSet,
  validateSettings,
} from './core/model.js';

export const DB_NAME = 'yueji';
export const DB_VERSION = 1;
const STORES = Object.freeze({ periods: 'periods', settings: 'settings', ui: 'ui' });

export class StorageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StorageError';
  }
}

function makeId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return 'p-' + globalThis.crypto.randomUUID();
  }
  return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB 请求失败'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB 事务失败'));
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB 事务已中止'));
  });
}

function normalizeStoredPeriods(raw) {
  if (!Array.isArray(raw)) throw new Error('经期记录不是列表');
  const seen = new Set();
  const list = [];
  for (const item of raw) {
    if (!item || typeof item.id !== 'string' || item.id.trim() === '') throw new Error('记录编号无效');
    if (!isDateString(item.start)) throw new Error('记录开始日期无效');
    if (item.end !== null && item.end !== undefined && !isDateString(item.end)) throw new Error('记录结束日期无效');
    if (seen.has(item.id)) throw new Error('记录编号重复');
    seen.add(item.id);
    list.push({ id: item.id, start: item.start, end: item.end ?? null });
  }
  return list.sort((left, right) => left.start.localeCompare(right.start) || left.id.localeCompare(right.id));
}

export class YuejiStore {
  constructor(options = {}) {
    this.idb = options.idb ?? globalThis.indexedDB;
    this.idFactory = options.idFactory ?? makeId;
    this.clock = options.clock ?? (() => new Date());
    this.db = null;
    this.periods = [];
    this.settings = { ...DEFAULT_SETTINGS };
    this.ui = { ...DEFAULT_UI };
    this._settingsChain = Promise.resolve();
  }

  get state() {
    return { periods: this.periods, settings: this.settings, ui: this.ui };
  }

  _today() {
    return localToday(this.clock());
  }

  async open() {
    if (!this.idb || typeof this.idb.open !== 'function') {
      throw new StorageError('当前环境不支持本机存储（IndexedDB）。请更换浏览器或关闭无痕模式后重试。');
    }
    this.db = await this._openDatabase();
    await this._reload();
    return this;
  }

  _openDatabase() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (message) => {
        if (settled) return;
        settled = true;
        reject(new StorageError(message));
      };
      let request;
      try {
        request = this.idb.open(DB_NAME, DB_VERSION);
      } catch (cause) {
        fail('无法打开本机存储：' + (cause?.message || '未知错误') + '。请关闭无痕模式，确认浏览器允许网站数据后重试。');
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORES.periods)) db.createObjectStore(STORES.periods, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(STORES.settings)) db.createObjectStore(STORES.settings, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(STORES.ui)) db.createObjectStore(STORES.ui, { keyPath: 'key' });
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          try { db.close(); } catch { /* 忽略关闭异常 */ }
          return;
        }
        settled = true;
        db.onversionchange = () => {
          try { db.close(); } catch { /* 忽略关闭异常 */ }
          this.db = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        fail('无法打开本机存储：' + (request.error?.message || '未知错误') + '。请关闭无痕模式，确认浏览器允许网站数据后重试。');
      };
      request.onblocked = () => {
        fail('本机存储被其他页面占用，暂时无法打开。请关闭其他月迹页面后重试。');
      };
    });
  }

  async _reload() {
    if (!this.db) throw new StorageError('本机存储尚未打开，请刷新页面后重试。');
    let transaction;
    try {
      transaction = this.db.transaction([STORES.periods, STORES.settings, STORES.ui], 'readonly');
    } catch (cause) {
      throw new StorageError('读取本机存储失败：' + (cause?.message || '未知错误') + '。请刷新页面重试。');
    }
    const done = transactionDone(transaction);
    let rawPeriods;
    let settingsRaw;
    let uiRaw;
    try {
      const results = await Promise.all([
        requestToPromise(transaction.objectStore(STORES.periods).getAll()),
        requestToPromise(transaction.objectStore(STORES.settings).get('app')),
        requestToPromise(transaction.objectStore(STORES.ui).get('app')),
        done,
      ]);
      [rawPeriods, settingsRaw, uiRaw] = results;
    } catch (cause) {
      throw new StorageError('读取本机存储失败：' + (cause?.message || '未知错误') + '。请刷新页面重试。');
    }
    let periods;
    try {
      periods = normalizeStoredPeriods(rawPeriods ?? []);
    } catch {
      throw new StorageError('本机保存的经期记录格式异常，无法读取。请从备份恢复或清空网站数据后重试。');
    }
    let settings;
    try {
      settings = settingsRaw ? validateSettings(settingsRaw) : { ...DEFAULT_SETTINGS };
    } catch {
      throw new StorageError('本机保存的设置数据异常，无法读取。请刷新或从备份恢复后重试。');
    }
    const uiSource = uiRaw && typeof uiRaw === 'object' ? uiRaw : {};
    this.periods = periods;
    this.settings = settings;
    this.ui = {
      onboardingDone: typeof uiSource.onboardingDone === 'boolean' ? uiSource.onboardingDone : DEFAULT_UI.onboardingDone,
      installHintDismissed: typeof uiSource.installHintDismissed === 'boolean' ? uiSource.installHintDismissed : DEFAULT_UI.installHintDismissed,
    };
  }

  async _commit(changes) {
    if (!this.db) throw new StorageError('本机存储尚未打开，请刷新页面后重试。');
    const keys = Object.keys(changes).filter((key) => changes[key] !== undefined);
    if (keys.length === 0) return;
    let transaction;
    try {
      transaction = this.db.transaction(keys, 'readwrite');
    } catch (cause) {
      throw new StorageError('保存失败，本次更改未保存：' + (cause?.message || '未知错误') + '。请刷新页面后重试。');
    }
    const done = transactionDone(transaction);
    try {
      if (Object.hasOwn(changes, STORES.periods)) {
        const store = transaction.objectStore(STORES.periods);
        store.clear();
        for (const item of changes.periods) store.put({ id: item.id, start: item.start, end: item.end });
      }
      if (Object.hasOwn(changes, STORES.settings)) {
        transaction.objectStore(STORES.settings).put({ key: 'app', ...changes.settings });
      }
      if (Object.hasOwn(changes, STORES.ui)) {
        transaction.objectStore(STORES.ui).put({ key: 'app', ...changes.ui });
      }
    } catch (cause) {
      try { transaction.abort(); } catch { /* 忽略中止异常 */ }
      try { await done; } catch { /* 忽略事务异常 */ }
      throw new StorageError('保存失败，本次更改未保存：' + (cause?.message || '未知错误') + '。请检查本机存储空间后重试。');
    }
    try {
      await done;
    } catch (cause) {
      let detail = cause?.message || '未知错误';
      if (cause?.name === 'QuotaExceededError') detail = '本机存储空间不足';
      throw new StorageError('保存失败，本次更改未保存：' + detail + '。请检查本机存储空间、退出无痕模式或重新打开后再试。');
    }
    if (Object.hasOwn(changes, STORES.periods)) this.periods = changes.periods.map((item) => ({ ...item }));
    if (Object.hasOwn(changes, STORES.settings)) this.settings = { ...changes.settings };
    if (Object.hasOwn(changes, STORES.ui)) this.ui = { ...changes.ui };
  }

  async savePeriod(draft, options = {}) {
    const editingId = options.editingId ?? null;
    const today = this._today();
    const plan = planSavePeriod(this.periods, draft, {
      editingId,
      today,
      newId: editingId === null ? this.idFactory() : null,
    });
    await this._commit({ periods: plan.periods });
    return plan;
  }

  async deletePeriod(id) {
    if (typeof id !== 'string' || !this.periods.some((item) => item.id === id)) {
      throw new ValidationError('要删除的记录不存在，可能已被删除', 'form');
    }
    const next = this.periods.filter((item) => item.id !== id);
    await this._commit({ periods: next });
    return next;
  }

  async restorePeriods(periods) {
    const normalized = validatePeriodSet(periods, this._today());
    await this._commit({ periods: normalized });
    return normalized;
  }

  async updateSettings(patch) {
    const apply = async () => {
      const next = validateSettings({ ...this.settings, ...patch });
      await this._commit({ settings: next });
      return next;
    };
    const pending = this._settingsChain.then(apply, apply);
    this._settingsChain = pending.then(() => undefined, () => undefined);
    return pending;
  }

  async updateUi(patch) {
    const next = { ...this.ui, ...patch };
    if (typeof next.onboardingDone !== 'boolean' || typeof next.installHintDismissed !== 'boolean') {
      throw new ValidationError('界面状态无效', 'form');
    }
    await this._commit({ ui: next });
    return next;
  }

  async completeOnboarding(options = {}) {
    const { start = null, settings = DEFAULT_SETTINGS } = options;
    const plan = planOnboarding({ settings, start, today: this._today(), newId: this.idFactory() });
    const ui = { ...this.ui, onboardingDone: true };
    await this._commit({ periods: plan.periods, settings: plan.settings, ui });
    return plan;
  }

  async replaceAll(data) {
    if (!data || typeof data !== 'object') throw new ValidationError('导入数据无效', 'form');
    const settings = validateSettings(data.settings);
    const periods = validatePeriodSet(data.periods, this._today());
    const ui = { ...this.ui, onboardingDone: true };
    await this._commit({ periods, settings, ui });
    return { settings, periods };
  }

  async clearAll() {
    if (!this.db) throw new StorageError('本机存储尚未打开，请刷新页面后重试。');
    let transaction;
    try {
      transaction = this.db.transaction([STORES.periods, STORES.settings, STORES.ui], 'readwrite');
    } catch (cause) {
      throw new StorageError('清空失败：' + (cause?.message || '未知错误') + '。请刷新页面后重试。');
    }
    const done = transactionDone(transaction);
    try {
      transaction.objectStore(STORES.periods).clear();
      transaction.objectStore(STORES.settings).clear();
      transaction.objectStore(STORES.ui).clear();
      await done;
    } catch (cause) {
      throw new StorageError('清空失败：' + (cause?.message || '未知错误') + '。请重试，数据未被清空。');
    }
    this.periods = [];
    this.settings = { ...DEFAULT_SETTINGS };
    this.ui = { ...DEFAULT_UI };
  }
}

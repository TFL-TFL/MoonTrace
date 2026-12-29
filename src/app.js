import { icon } from './icons.js';
import {
  addDays,
  dateParts,
  daysInMonth,
  diffDays,
  formatDateParts,
  formatMonthDay,
  formatMonthDayRange,
  formatWeekday,
  formatYearMonth,
  getYearMonth,
  isDateString,
  localToday,
  weekdayIndexMonday,
} from './core/date.js';
import { BackupValidationError, buildBackup, parseBackup } from './core/backup.js';
import {
  DEFAULT_SETTINGS,
  LIMITS,
  ValidationError,
  canBeOngoing,
  computeForecast,
  getActivePeriod,
  suggestEndDate,
} from './core/model.js';
import { StorageError, YuejiStore } from './storage.js';
import { createSheetManager } from './sheets.js';
import {
  escapeHtml,
  renderDateField,
  renderHome,
  renderInstallGuide,
  renderOfflineBlockInner,
  renderOfflinePill,
  renderOnboarding,
  renderPredictionHelp,
  renderRecords,
  renderSettings,
} from './views.js';

const APP_ROOT = document.getElementById('app');
const SHEET_ROOT = document.getElementById('sheet-root');
const TOAST_ROOT = document.getElementById('toast-root');
const store = new YuejiStore();
let ready = false;
let homeCalendarSwipe = null;

const state = {
  tab: 'home',
  calendar: getYearMonth(localToday()),
  selectedDate: null,
  installMode: 'browser',
  offline: { status: 'preparing', reason: '' },
  busy: false,
  pendingRender: false,
  lastToday: localToday(),
  eventsWired: false,
};

const sheets = createSheetManager({
  root: SHEET_ROOT,
  appRoot: APP_ROOT,
  onEmpty: () => {
    if (state.pendingRender && ready) {
      state.pendingRender = false;
      renderApp({ focusSelector: '[data-page-title]' });
    }
  },
});

function currentToday() {
  return localToday();
}

function periodSnapshot() {
  return store.periods.map((item) => ({ id: item.id, start: item.start, end: item.end }));
}

function periodFingerprint(periods) {
  return periods.map((item) => item.id + '|' + item.start + '|' + (item.end === null ? '' : item.end)).join(';');
}

function userMessage(error) {
  if (error instanceof ValidationError || error instanceof BackupValidationError || error instanceof StorageError) return error.message;
  console.error(error);
  return '操作失败，请稍后重试。';
}

function isIosDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandaloneMode() {
  return navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
}

function showToast(message, options = {}) {
  const { actionLabel = '', onAction = null, duration = 4000, tone = '' } = options;
  const toast = document.createElement('div');
  toast.className = 'toast' + (tone === 'error' ? ' is-error' : '');
  toast.dataset.testid = 'toast';
  const text = document.createElement('span');
  text.className = 'toast-text';
  text.textContent = message;
  toast.appendChild(text);
  let timer = null;
  function remove() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (toast.isConnected) toast.remove();
  }
  if (actionLabel && typeof onAction === 'function') {
    const button = document.createElement('div');
    button.setAttribute('role', 'button');
    button.tabIndex = 0;
    button.className = 'toast-action';
    button.dataset.testid = 'toast-action';
    button.innerHTML = icon('rotate-ccw', { size: 15 }) + '<span>' + escapeHtml(actionLabel) + '</span>';
    button.addEventListener('click', async () => {
      if (isAriaDisabled(button)) return;
      setAriaDisabled(button, true);
      if (timer) { clearTimeout(timer); timer = null; }
      try {
        await onAction();
        remove();
      } catch (error) {
        remove();
        showErrorToast(userMessage(error));
      }
    });
    toast.appendChild(button);
  }
  TOAST_ROOT.innerHTML = '';
  TOAST_ROOT.appendChild(toast);
  if (duration > 0) timer = setTimeout(remove, duration);
}

function showErrorToast(message) {
  showToast(message, { tone: 'error', duration: 4500 });
}

async function undoPeriods(before, after) {
  if (periodFingerprint(store.periods) !== periodFingerprint(after)) {
    showErrorToast('数据已更新，无法撤销');
    return;
  }
  await store.restorePeriods(before);
  renderApp({ focusSelector: '[data-page-title]' });
  showToast('已撤销');
}

function showUndoToast(message, before, after) {
  showToast(message, { actionLabel: '撤销', duration: 5000, onAction: () => undoPeriods(before, after) });
}

function renderFatal(error) {
  if (!(error instanceof StorageError)) console.error(error);
  const message = error instanceof StorageError ? error.message : '打开本机存储时发生错误，请刷新页面后重试。';
  APP_ROOT.className = 'app-shell no-tabs';
  APP_ROOT.innerHTML = [
    '<main class="main" id="main">',
    '  <section class="fatal-card" role="alert">',
    '    <div class="fatal-icon">' + icon('triangle-exclamation-point', { size: 26 }) + '</div>',
    '    <h1>无法打开月迹</h1>',
    '    <p>' + escapeHtml(message) + '</p>',
    '    <p>请关闭无痕模式、确认浏览器允许网站数据，或刷新后重试。</p>',
    '    <div role="button" tabindex="0" class="btn primary full" data-action="reload-app">重新加载</div>',
    '  </section>',
    '</main>',
  ].join('');
  const reload = APP_ROOT.querySelector('[data-action="reload-app"]');
  if (reload) {
    const activate = () => window.location.reload();
    reload.addEventListener('click', activate);
    reload.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); }
    });
  }
}

function renderApp(options = {}) {
  if (!ready) return;
  state.pendingRender = false;
  const today = currentToday();
  state.lastToday = today;
  state.installMode = isStandaloneMode() ? 'standalone' : 'browser';
  let html = '';
  let className = 'app-shell no-tabs';
  if (!store.ui.onboardingDone) {
    html = renderOnboarding({ today, settings: store.settings });
  } else {
    const forecast = computeForecast(store.periods, store.settings, today);
    if (state.tab === 'home') {
      html = renderHome({
        periods: store.periods,
        forecast,
        today,
        calendar: state.calendar,
        selectedDate: state.selectedDate,
        offline: state.offline,
        isOffline: navigator.onLine === false,
        showInstallBanner: isIosDevice() && !isStandaloneMode() && !store.ui.installHintDismissed,
      });
    } else if (state.tab === 'records') {
      html = renderRecords({ periods: store.periods, forecast, today });
    } else {
      html = renderSettings({ settings: store.settings, offline: state.offline, installMode: state.installMode });
    }
    className = 'app-shell has-tabs';
  }
  APP_ROOT.className = className;
  APP_ROOT.innerHTML = html;
  APP_ROOT.querySelectorAll('.num-stepper').forEach((stepper) => {
    const value = parseInteger(stepper.dataset.valid);
    if (value !== null) paintStepper(stepper, value);
  });
  if (options.focusSelector) {
    const target = APP_ROOT.querySelector(options.focusSelector);
    if (target) {
      if (!target.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) target.setAttribute('tabindex', '-1');
      try { target.focus({ preventScroll: true }); } catch { target.focus(); }
    }
  }
}

function clearFieldErrors(scope) {
  scope.querySelectorAll('[data-error-for], [data-form-error]').forEach((node) => {
    node.hidden = true;
    node.textContent = '';
  });
  scope.querySelectorAll('[aria-invalid="true"]').forEach((node) => node.setAttribute('aria-invalid', 'false'));
}

function setFieldError(scope, field, message) {
  const node = scope.querySelector('[data-error-for="' + field + '"]');
  if (node) {
    node.textContent = message;
    node.hidden = false;
  }
}

function isAriaDisabled(el) {
  return Boolean(el) && el.getAttribute('aria-disabled') === 'true';
}

function setAriaDisabled(el, disabled) {
  if (!el) return;
  if (disabled) el.setAttribute('aria-disabled', 'true');
  else el.removeAttribute('aria-disabled');
}

function attachSwipeGesture(root, areaSelector, onSwipe) {
  let drag = null;
  let suppressTrustedClickUntil = 0;
  root.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (!event.target.closest(areaSelector)) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false };
  });
  root.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.horizontal) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) drag.horizontal = true;
      else if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
      else return;
    }
    if (event.cancelable) event.preventDefault();
  });
  root.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const gesture = drag;
    drag = null;
    if (!gesture.horizontal) return;
    suppressTrustedClickUntil = Date.now() + 350;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2) onSwipe(dx < 0 ? 'left' : 'right');
  });
  root.addEventListener('pointercancel', (event) => {
    if (drag && event.pointerId === drag.id) drag = null;
  });
  return {
    shouldSuppressClick(event) {
      return Boolean(event && event.isTrusted && Date.now() < suppressTrustedClickUntil);
    },
  };
}

function parseInteger(raw) {
  const text = String(raw).trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isInteger(value) ? value : null;
}

function paintDateField(field, value) {
  const hasValue = isDateString(value);
  const display = hasValue ? value.replaceAll('-', '/') : '请选择日期';
  field.dataset.value = hasValue ? value : '';
  field.classList.toggle('is-empty', !hasValue);
  const text = field.querySelector('[data-date-text]');
  if (text) text.textContent = display;
  const label = field.dataset.label || '';
  field.setAttribute('aria-label', label + '：' + display);
}

function setDateFieldValue(field, value, options = {}) {
  paintDateField(field, value);
  if (options.notify !== false) field.dispatchEvent(new Event('change', { bubbles: true }));
}

function stepperBounds(stepper) {
  return { min: Number(stepper.dataset.min), max: Number(stepper.dataset.max) };
}

function paintStepper(stepper, value) {
  const valueEl = stepper.querySelector('[data-stepper-value]');
  const bounds = stepperBounds(stepper);
  stepper.dataset.valid = String(value);
  valueEl.textContent = String(value);
  valueEl.setAttribute('aria-valuenow', String(value));
  valueEl.setAttribute('aria-invalid', 'false');
  const dec = stepper.querySelector('[data-stepper-action="dec"]');
  const inc = stepper.querySelector('[data-stepper-action="inc"]');
  setAriaDisabled(dec, value <= bounds.min);
  setAriaDisabled(inc, value >= bounds.max);
}

function findStepperError(stepper) {
  const field = stepper.dataset.stepperField;
  const scope = stepper.closest('[data-form="onboarding"]') || stepper.closest('.settings-card');
  return scope ? scope.querySelector('[data-error-for="' + field + '"]') : null;
}

function setStepperError(stepper, message) {
  const node = findStepperError(stepper);
  if (node) {
    node.textContent = message || '';
    node.hidden = !message;
  }
  const valueEl = stepper.querySelector('[data-stepper-value]');
  if (valueEl) valueEl.setAttribute('aria-invalid', message ? 'true' : 'false');
}

async function commitStepper(stepper, value) {
  if (stepper.closest('.settings-card')) {
    const field = stepper.dataset.stepperField;
    const previous = store.settings[field];
    try {
      await store.updateSettings({ [field]: value });
    } catch (error) {
      paintStepper(stepper, previous);
      setStepperError(stepper, userMessage(error) + ' 已恢复上次的合法值。');
    }
    return;
  }
  const scope = stepper.closest('[data-form="onboarding"]');
  if (scope) setOnboardingSubmitState(scope);
}

async function adjustStepper(stepper, delta) {
  if (!stepper || isAriaDisabled(stepper.querySelector('[data-stepper-action="' + (delta > 0 ? 'inc' : 'dec') + '"]'))) return;
  const bounds = stepperBounds(stepper);
  const base = parseInteger(stepper.dataset.valid);
  const current = base === null ? bounds.min : base;
  const next = Math.max(bounds.min, Math.min(bounds.max, current + delta));
  if (next === current && stepper.querySelector('[data-stepper-value]').textContent === String(next)) return;
  setStepperError(stepper, '');
  paintStepper(stepper, next);
  await commitStepper(stepper, next);
}

function getOnboardingScope() {
  return APP_ROOT.querySelector('[data-form="onboarding"]');
}

function setOnboardingError(scope, field, message) {
  setFieldError(scope, field, message);
  const target = field === 'start'
    ? scope.querySelector('[data-date-field]')
    : scope.querySelector('[data-stepper-field="' + field + '"] [data-stepper-value]');
  if (target) target.setAttribute('aria-invalid', 'true');
}

function setOnboardingSubmitState(scopeArg) {
  const scope = scopeArg || getOnboardingScope();
  if (!scope) return;
  const submit = scope.querySelector('[data-testid="onboarding-submit"]');
  const dateField = scope.querySelector('[data-date-field]');
  const start = dateField ? dateField.dataset.value : '';
  const validStart = Boolean(start) && isDateString(start) && start <= currentToday();
  setAriaDisabled(submit, state.busy || !validStart);
}

async function submitOnboarding(scope) {
  if (state.busy) return;
  const currentScope = scope || getOnboardingScope();
  if (!currentScope) return;
  const today = currentToday();
  clearFieldErrors(currentScope);
  const dateField = currentScope.querySelector('[data-date-field]');
  const start = dateField ? dateField.dataset.value : '';
  const cycle = parseInteger(currentScope.querySelector('#onboarding-cycle').textContent);
  const period = parseInteger(currentScope.querySelector('#onboarding-period').textContent);
  let firstInvalid = null;
  if (!start) {
    setOnboardingError(currentScope, 'start', '请选择上次月经开始日期');
    firstInvalid = firstInvalid || '[data-date-field]';
  } else if (!isDateString(start) || start > today) {
    setOnboardingError(currentScope, 'start', '开始日期不能晚于今天');
    firstInvalid = firstInvalid || '[data-date-field]';
  }
  if (cycle === null || cycle < LIMITS.minCycleLength || cycle > LIMITS.maxCycleLength) {
    setOnboardingError(currentScope, 'cycleLength', '平均周期长度需为 ' + LIMITS.minCycleLength + '–' + LIMITS.maxCycleLength + ' 的整数');
    firstInvalid = firstInvalid || '#onboarding-cycle';
  }
  if (period === null || period < LIMITS.minPeriodLength || period > LIMITS.maxPeriodLength) {
    setOnboardingError(currentScope, 'periodLength', '经期持续天数需为 ' + LIMITS.minPeriodLength + '–' + LIMITS.maxPeriodLength + ' 的整数');
    firstInvalid = firstInvalid || '#onboarding-period';
  }
  if (firstInvalid) {
    const target = currentScope.querySelector(firstInvalid);
    if (target) target.focus();
    return;
  }
  state.busy = true;
  const submit = currentScope.querySelector('[data-testid="onboarding-submit"]');
  const skipButton = APP_ROOT.querySelector('[data-action="skip-onboarding"]');
  setAriaDisabled(submit, true);
  setAriaDisabled(skipButton, true);
  try {
    await store.completeOnboarding({
      settings: { cycleLength: cycle, periodLength: period, showFertility: true },
      start,
    });
    state.busy = false;
    renderApp({ focusSelector: '[data-page-title]' });
    showToast('已创建第一条经期记录，可随时修改');
  } catch (error) {
    state.busy = false;
    if (error instanceof ValidationError && (error.field === 'start' || error.field === 'cycleLength' || error.field === 'periodLength')) {
      setOnboardingError(currentScope, error.field, error.message);
    } else {
      const formError = currentScope.querySelector('[data-form-error]');
      if (formError) { formError.textContent = userMessage(error); formError.hidden = false; }
    }
    if (currentScope.isConnected) {
      setAriaDisabled(skipButton, false);
      setOnboardingSubmitState(currentScope);
    }
  } finally {
    if (currentScope.isConnected) setOnboardingSubmitState(currentScope);
  }
}

async function skipOnboarding() {
  if (state.busy) return;
  const scope = getOnboardingScope();
  state.busy = true;
  const skipButton = APP_ROOT.querySelector('[data-action="skip-onboarding"]');
  const submit = scope ? scope.querySelector('[data-testid="onboarding-submit"]') : null;
  setAriaDisabled(skipButton, true);
  setAriaDisabled(submit, true);
  try {
    await store.completeOnboarding();
    state.busy = false;
    renderApp({ focusSelector: '[data-page-title]' });
  } catch (error) {
    state.busy = false;
    if (scope && scope.isConnected) {
      const formError = scope.querySelector('[data-form-error]');
      if (formError) { formError.textContent = userMessage(error); formError.hidden = false; }
      setAriaDisabled(skipButton, false);
      setOnboardingSubmitState(scope);
    } else {
      showErrorToast(userMessage(error));
    }
  }
}

const SETTING_INFO = {
  cycleLength: { min: LIMITS.minCycleLength, max: LIMITS.maxCycleLength, label: '平均周期长度', unit: '天' },
  periodLength: { min: LIMITS.minPeriodLength, max: LIMITS.maxPeriodLength, label: '经期天数', unit: '天' },
};

function findSettingError(field) {
  return APP_ROOT.querySelector('.settings-card [data-error-for="' + field + '"]');
}

function showSettingError(field, message) {
  const node = findSettingError(field);
  if (!node) return;
  node.textContent = message || '';
  node.hidden = !message;
}

async function commitFertilityToggle(control) {
  const previous = store.settings.showFertility;
  const value = control.getAttribute('aria-checked') !== 'true';
  control.setAttribute('aria-checked', value ? 'true' : 'false');
  showSettingError('showFertility', '');
  if (value === previous) return;
  try {
    await store.updateSettings({ showFertility: value });
  } catch (error) {
    control.setAttribute('aria-checked', previous ? 'true' : 'false');
    showSettingError('showFertility', userMessage(error) + ' 已恢复上次设置。');
  }
}

function openDatePicker(field) {
  const base = isDateString(field.dataset.value) ? field.dataset.value : currentToday();
  const initial = dateParts(base);
  const view = { year: initial.year, month: initial.month };
  function bodyHtml() {
    return renderPickerBody(field, view.year, view.month);
  }
  function focusTarget(selector) {
    const target = entry.sheet.querySelector(selector);
    if (target) {
      try { target.focus({ preventScroll: true }); } catch { target.focus(); }
    }
  }
  try { field.focus({ preventScroll: true }); } catch { /* 忽略 */ }
  const entry = sheets.open({
    html: sheetHeader('date-picker-title', '选择日期', field.dataset.label || '') + '<div data-picker-body-wrap>' + bodyHtml() + '</div>',
    labelledBy: 'date-picker-title',
    initialFocus: '[data-testid="picker-day-' + base + '"]:not([aria-disabled="true"])',
  });
  const wrap = entry.sheet.querySelector('[data-picker-body-wrap]');
  const min = field.dataset.min || '';
  const max = field.dataset.max || '';
  const minParts = isDateString(min) ? dateParts(min) : null;
  const maxParts = isDateString(max) ? dateParts(max) : null;
  const minMonthIndex = minParts ? minParts.year * 12 + minParts.month : 13;
  const maxMonthIndex = maxParts ? maxParts.year * 12 + maxParts.month : 9999 * 12 + 12;
  function focusDay(preferredDay = null) {
    const selectors = [];
    if (preferredDay !== null) {
      const day = Math.min(preferredDay, daysInMonth(view.year, view.month));
      selectors.push('[data-testid="picker-day-' + formatDateParts(view.year, view.month, day) + '"]:not([aria-disabled="true"])');
    }
    const selected = field.dataset.value || '';
    if (isDateString(selected)) {
      const parts = dateParts(selected);
      if (parts.year === view.year && parts.month === view.month) {
        selectors.push('[data-testid="picker-day-' + selected + '"]:not([aria-disabled="true"])');
      }
    }
    const today = currentToday();
    const todayParts = dateParts(today);
    if (todayParts.year === view.year && todayParts.month === view.month) {
      selectors.push('[data-testid="picker-day-' + today + '"]:not([aria-disabled="true"])');
    }
    selectors.push('[data-picker-action="pick"]:not([aria-disabled="true"])');
    for (const selector of selectors) {
      if (focusTarget(selector)) return;
    }
  }
  function shiftMonth(delta, preferredDay = null, focusAction = null) {
    const targetIndex = view.year * 12 + view.month + delta;
    if (targetIndex < minMonthIndex || targetIndex > maxMonthIndex) return false;
    let month = view.month + delta;
    let year = view.year;
    if (month < 1) { month = 12; year -= 1; }
    if (month > 12) { month = 1; year += 1; }
    if (year < 1 || year > 9999) return false;
    view.year = year;
    view.month = month;
    wrap.innerHTML = bodyHtml();
    if (!focusAction || !focusTarget('[data-picker-action="' + focusAction + '"]:not([aria-disabled="true"])')) {
      focusDay(preferredDay);
    }
    return true;
  }
  const pickerSwipe = attachSwipeGesture(entry.overlay, '[data-picker-stage]', (direction) => {
    shiftMonth(direction === 'left' ? 1 : -1);
  });
  entry.sheet.addEventListener('click', (event) => {
    if (pickerSwipe.shouldSuppressClick(event)) return;
    const control = event.target.closest('[data-picker-action]');
    if (!control || isAriaDisabled(control)) return;
    const action = control.dataset.pickerAction;
    if (action === 'prev' || action === 'next') {
      shiftMonth(action === 'next' ? 1 : -1, null, action);
    } else if (action === 'today') {
      const todayParts = dateParts(currentToday());
      view.year = todayParts.year;
      view.month = todayParts.month;
      wrap.innerHTML = bodyHtml();
      focusDay(todayParts.day);
    } else if (action === 'pick') {
      setDateFieldValue(field, control.dataset.date, { notify: true });
      sheets.closeTop();
    }
  });
  entry.sheet.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const day = event.target.closest('[data-picker-action="pick"]');
    if (!day) return;
    event.preventDefault();
    shiftMonth(event.key === 'ArrowRight' ? 1 : -1, dateParts(day.dataset.date).day);
  });
}

function renderPickerBody(field, year, month) {
  const selected = field.dataset.value || '';
  const min = field.dataset.min || '';
  const max = field.dataset.max || '';
  const minParts = isDateString(min) ? dateParts(min) : null;
  const maxParts = isDateString(max) ? dateParts(max) : null;
  const viewMonthIndex = year * 12 + month;
  const minMonthIndex = minParts ? minParts.year * 12 + minParts.month : 13;
  const maxMonthIndex = maxParts ? maxParts.year * 12 + maxParts.month : 9999 * 12 + 12;
  const prevDisabled = viewMonthIndex <= minMonthIndex;
  const nextDisabled = viewMonthIndex >= maxMonthIndex;
  const today = currentToday();
  const lead = weekdayIndexMonday(formatDateParts(year, month, 1));
  const total = daysInMonth(year, month);
  const cells = [];
  for (let index = 0; index < lead; index += 1) cells.push('<span class="cal-cell" aria-hidden="true"></span>');
  for (let day = 1; day <= total; day += 1) {
    const date = formatDateParts(year, month, day);
    const disabled = (min && date < min) || (max && date > max);
    let className = 'cal-day picker-day';
    if (date === today) className += ' today';
    if (date === selected) className += ' is-selected';
    cells.push(
      '<div class="' + className + '" role="button" ' + (disabled ? 'aria-disabled="true" tabindex="-1"' : 'tabindex="0"') + ' data-picker-action="pick" data-date="' + date + '" data-testid="picker-day-' + date + '" aria-label="' + escapeHtml(formatMonthDay(date) + ' ' + formatWeekday(date)) + '"><span class="num">' + day + '</span></div>'
    );
  }
  return [
    '<div data-picker-body data-picker-year="' + year + '" data-picker-month="' + month + '">',
    '  <div class="picker-head"><div class="cal-title" aria-live="polite">' + formatYearMonth(year, month) + '</div><div class="picker-nav">',
    '    <div role="button" ' + (prevDisabled ? 'aria-disabled="true" tabindex="-1"' : 'tabindex="0"') + ' class="picker-nav-btn" data-picker-action="prev" data-testid="picker-prev" aria-label="上个月">' + icon('chevron-left', { size: 18 }) + '</div>',
    '    <div role="button" ' + (nextDisabled ? 'aria-disabled="true" tabindex="-1"' : 'tabindex="0"') + ' class="picker-nav-btn" data-picker-action="next" data-testid="picker-next" aria-label="下个月">' + icon('chevron-right', { size: 18 }) + '</div>',
    '  </div></div>',
    '  <div class="picker-stage" data-picker-stage>',
    '    <div class="cal-weekdays" aria-hidden="true"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>',
    '    <div class="cal-grid picker-grid" role="group" aria-label="选择日期，左右滑动或按左右方向键切换月份" aria-describedby="date-picker-swipe-hint">' + cells.join('') + '</div>',
    '  </div>',
    '  <div class="picker-foot"><span class="picker-swipe-hint" id="date-picker-swipe-hint">左右滑动切换月份</span><div role="button" tabindex="0" class="btn outline small" data-picker-action="today" data-testid="picker-today">回到今天</div></div>',
    '</div>',
  ].join('');
}

function sheetHeader(titleId, title, subtitle) {
  return [
    '<div class="sheet-handle"></div>',
    '<div class="sheet-header">',
    '  <div><h2 class="sheet-title" id="' + titleId + '" tabindex="-1" data-autofocus>' + escapeHtml(title) + '</h2>' + (subtitle ? '<p class="sheet-sub">' + escapeHtml(subtitle) + '</p>' : '') + '</div>',
    '  <div role="button" tabindex="0" class="sheet-close" data-action="close-sheet" data-testid="sheet-close" aria-label="关闭">' + icon('x', { size: 18 }) + '</div>',
    '</div>',
  ].join('');
}

function openPredictionHelp() {
  const forecast = computeForecast(store.periods, store.settings, currentToday());
  sheets.open({
    html: sheetHeader('prediction-sheet-title', '预测怎么算的？', '只使用本机保存的经期记录') + renderPredictionHelp(forecast),
    labelledBy: 'prediction-sheet-title',
  });
}

function openInstallGuide() {
  sheets.open({
    html: sheetHeader('install-sheet-title', '安装到主屏幕', '在 iPhone Safari 中手动添加') + renderInstallGuide(),
    labelledBy: 'install-sheet-title',
  });
}

function openMessageSheet(title, message) {
  sheets.open({
    html: [
      sheetHeader('message-sheet-title', title),
      '<p class="info-copy">' + escapeHtml(message) + '</p>',
      '<div class="confirm-actions"><div role="button" tabindex="0" class="btn primary" data-action="close-sheet">知道了</div></div>',
    ].join(''),
    labelledBy: 'message-sheet-title',
  });
}

function openEndPeriodSheet(record) {
  const today = currentToday();
  const html = [
    sheetHeader('end-period-title', '记录经期结束', '这次经期还没有记录结束日'),
    '<div class="sheet-form" data-testid="end-period-form">',
    '  <div class="field">',
    '    <div class="field-label">结束日期</div>',
    '    ' + renderDateField({ id: 'end-period-date', testId: 'end-period-date', label: '结束日期', value: today, min: record.start, max: today, describedBy: 'end-period-error' }),
    '    <p class="field-error" id="end-period-error" data-error-for="end" role="alert" hidden></p>',
    '  </div>',
    '  <p class="form-error" data-form-error role="alert" hidden></p>',
    '  <div class="form-actions"><div role="button" tabindex="0" class="btn primary full" data-testid="end-period-save">' + icon('circle-check', { size: 18 }) + '<span>保存</span></div></div>',
    '</div>',
  ].join('');
  const entry = sheets.open({ html, labelledBy: 'end-period-title', initialFocus: '#end-period-date' });
  const scope = entry.sheet;
  const dateField = scope.querySelector('#end-period-date');
  const save = scope.querySelector('[data-testid="end-period-save"]');
  save.addEventListener('click', async () => {
    if (state.busy || isAriaDisabled(save)) return;
    clearFieldErrors(scope);
    const date = dateField.dataset.value || '';
    if (!date) {
      setFieldError(scope, 'end', '请选择结束日期');
      dateField.setAttribute('aria-invalid', 'true');
      dateField.focus();
      return;
    }
    state.busy = true;
    setAriaDisabled(save, true);
    const before = periodSnapshot();
    try {
      const plan = await store.savePeriod({ start: record.start, end: date }, { editingId: record.id });
      state.busy = false;
      sheets.closeAll({ restoreFocus: false });
      renderApp({ focusSelector: '[data-page-title]' });
      showUndoToast('已记录：经期结束', before, plan.periods);
    } catch (error) {
      state.busy = false;
      if (save.isConnected) setAriaDisabled(save, false);
      if (error instanceof ValidationError && error.field === 'end') {
        setFieldError(scope, 'end', error.message);
        dateField.setAttribute('aria-invalid', 'true');
        dateField.focus();
      } else {
        const formError = scope.querySelector('[data-form-error]');
        if (formError) { formError.textContent = userMessage(error); formError.hidden = false; }
      }
    }
  });
}

function openRecordEditor(options) {
  const { mode, recordId = null, start = null, defaultOngoing = false } = options;
  const today = currentToday();
  const editingId = mode === 'edit' ? recordId : null;
  let existing = null;
  if (editingId) {
    existing = store.periods.find((item) => item.id === editingId) || null;
    if (!existing) {
      showErrorToast('要编辑的记录不存在，可能已被删除');
      return;
    }
  }
  const startValue = existing ? existing.start : (start && isDateString(start) && start <= today ? start : today);
  let endTouched = Boolean(existing);
  let endValue;
  let ongoing = false;
  if (existing) {
    ongoing = existing.end === null;
    endValue = existing.end !== null ? existing.end : suggestEndDate({ start: startValue, periodLength: store.settings.periodLength, periods: store.periods, editingId, today });
  } else {
    endValue = suggestEndDate({ start: startValue, periodLength: store.settings.periodLength, periods: store.periods, today });
    ongoing = Boolean(defaultOngoing) && canBeOngoing(store.periods, { editingId: null, start: startValue });
  }
  let canOpenCurrent = canBeOngoing(store.periods, { editingId, start: startValue });
  if (!canOpenCurrent) ongoing = false;
  const title = editingId ? '编辑经期' : '补记经期';
  const html = [
    sheetHeader('record-sheet-title', title),
    '<div class="sheet-form" data-testid="record-form">',
    '  <div class="field">',
    '    <div class="field-label">开始日期</div>',
    '    ' + renderDateField({ id: 'record-start', label: '开始日期', value: startValue, max: today, describedBy: 'record-start-error' }),
    '    <p class="field-error" id="record-start-error" data-error-for="start" role="alert" hidden></p>',
    '  </div>',
    '  <div class="toggle-row' + (canOpenCurrent ? '' : ' is-disabled') + '" data-ongoing-row>',
    '    <div><strong id="record-ongoing-label">尚未结束</strong><small id="record-ongoing-hint">' + (canOpenCurrent ? '只有最近一次经期可以尚未结束；之后可在首页记录结束日。' : '这不是最近一次经期，请填写结束日期') + '</small></div>',
    '    <div class="switch-control" id="record-ongoing" data-testid="record-ongoing" role="switch" tabindex="0" aria-checked="' + (ongoing ? 'true' : 'false') + '" aria-labelledby="record-ongoing-label" aria-describedby="record-ongoing-hint"' + (canOpenCurrent ? '' : ' aria-disabled="true"') + '><span class="switch-track"></span></div>',
    '  </div>',
    '  <p class="field-error" data-error-for="ongoing" role="alert" hidden></p>',
    '  <div class="field" data-end-field' + (ongoing ? ' hidden' : '') + '>',
    '    <div class="field-label">结束日期</div>',
    '    ' + renderDateField({ id: 'record-end', label: '结束日期', value: endValue, min: startValue, max: today, describedBy: 'record-end-error' }),
    '    <p class="field-error" id="record-end-error" data-error-for="end" role="alert" hidden></p>',
    '  </div>',
    '  <p class="inline-note" data-auto-close hidden></p>',
    '  <p class="form-error" data-form-error role="alert" hidden></p>',
    '  <div class="form-actions">',
    '    <div role="button" tabindex="0" class="btn primary full" data-testid="record-save">' + icon('circle-check', { size: 18 }) + '<span>保存</span></div>',
    editingId ? '    <div role="button" tabindex="0" class="btn danger full" data-testid="record-delete">' + icon('trash', { size: 17 }) + '<span>删除这次经期记录</span></div>' : '',
    '  </div>',
    '</div>',
  ].join('');
  const entry = sheets.open({ html, labelledBy: 'record-sheet-title', initialFocus: '#record-start' });
  const scope = entry.sheet;
  const startPicker = scope.querySelector('#record-start');
  const endPicker = scope.querySelector('#record-end');
  const endField = scope.querySelector('[data-end-field]');
  const ongoingControl = scope.querySelector('#record-ongoing');
  const ongoingRow = scope.querySelector('[data-ongoing-row]');
  const ongoingHint = scope.querySelector('#record-ongoing-hint');
  const autoCloseNote = scope.querySelector('[data-auto-close]');
  const save = scope.querySelector('[data-testid="record-save"]');
  const deleteButton = scope.querySelector('[data-testid="record-delete"]');

  function ongoingIsOn() {
    return ongoingControl.getAttribute('aria-checked') === 'true' && !isAriaDisabled(ongoingControl);
  }
  function setOngoingControl(on, disabled) {
    ongoingControl.setAttribute('aria-checked', on ? 'true' : 'false');
    setAriaDisabled(ongoingControl, disabled);
  }
  function updateDateBounds() {
    const start = startPicker.dataset.value || '';
    endPicker.dataset.min = isDateString(start) && start <= today ? start : '';
    endPicker.dataset.max = today;
  }
  function updateAutoCloseNote() {
    const start = startPicker.dataset.value || '';
    const earlierOpen = isDateString(start) ? store.periods.find((item) => item.id !== editingId && item.end === null && item.start < start) : null;
    if (earlierOpen) {
      autoCloseNote.hidden = false;
      autoCloseNote.textContent = '保存后，上一次进行中的经期将结束于 ' + formatMonthDay(addDays(start, -1)) + '。';
    } else {
      autoCloseNote.hidden = true;
      autoCloseNote.textContent = '';
    }
  }
  function refreshOngoing() {
    const start = startPicker.dataset.value || '';
    const validStart = isDateString(start) && start <= today;
    canOpenCurrent = validStart && canBeOngoing(store.periods, { editingId, start });
    if (!canOpenCurrent) {
      setOngoingControl(false, true);
      ongoingRow.classList.add('is-disabled');
      ongoingHint.textContent = validStart ? '这不是最近一次经期，请填写结束日期' : '请先选择不晚于今天的开始日期';
      endField.hidden = false;
    } else {
      setAriaDisabled(ongoingControl, false);
      ongoingRow.classList.remove('is-disabled');
      ongoingHint.textContent = '只有最近一次经期可以尚未结束；之后可在首页记录结束日。';
      endField.hidden = ongoingIsOn();
    }
    updateDateBounds();
    updateAutoCloseNote();
  }
  function updateEndDefault() {
    const start = startPicker.dataset.value || '';
    if (!endTouched && isDateString(start) && start <= today) {
      const suggested = suggestEndDate({ start, periodLength: store.settings.periodLength, periods: store.periods, editingId, today });
      paintDateField(endPicker, suggested);
    }
  }
  startPicker.addEventListener('change', () => {
    startPicker.setAttribute('aria-invalid', 'false');
    setFieldError(scope, 'start', '');
    refreshOngoing();
    updateEndDefault();
    setFieldError(scope, 'ongoing', '');
  });
  endPicker.addEventListener('change', () => {
    endTouched = true;
    endPicker.setAttribute('aria-invalid', 'false');
    setFieldError(scope, 'end', '');
  });
  ongoingControl.addEventListener('click', () => {
    if (isAriaDisabled(ongoingControl)) return;
    const next = !ongoingIsOn();
    setOngoingControl(next, false);
    endField.hidden = next;
    if (!next && !endPicker.dataset.value) {
      endTouched = false;
      updateEndDefault();
    }
    setFieldError(scope, 'ongoing', '');
  });
  if (deleteButton) {
    deleteButton.addEventListener('click', () => {
      if (editingId) openDeleteConfirm(editingId);
    });
  }
  refreshOngoing();

  save.addEventListener('click', async () => {
    if (state.busy || isAriaDisabled(save)) return;
    clearFieldErrors(scope);
    const startVal = startPicker.dataset.value || '';
    const isOngoing = ongoingIsOn();
    const endVal = isOngoing ? null : (endPicker.dataset.value || '');
    if (!startVal) {
      setFieldError(scope, 'start', '请选择开始日期');
      startPicker.setAttribute('aria-invalid', 'true');
      startPicker.focus();
      return;
    }
    if (!isOngoing && !endVal) {
      setFieldError(scope, 'end', '请选择结束日期');
      endPicker.setAttribute('aria-invalid', 'true');
      endPicker.focus();
      return;
    }
    state.busy = true;
    setAriaDisabled(save, true);
    const before = periodSnapshot();
    try {
      const plan = await store.savePeriod({ start: startVal, end: endVal }, { editingId });
      state.busy = false;
      const autoClosed = plan.autoClosed && plan.autoClosed.length ? plan.autoClosed[0] : null;
      const message = '已保存' + (autoClosed ? '；已将上一次经期的结束日更新为 ' + formatMonthDay(autoClosed.end) : '');
      sheets.closeAll({ restoreFocus: false });
      renderApp({ focusSelector: '[data-page-title]' });
      showToast(message);
    } catch (error) {
      state.busy = false;
      if (save.isConnected) setAriaDisabled(save, false);
      if (error instanceof ValidationError) {
        if (error.field === 'start' || error.field === 'end') {
          setFieldError(scope, error.field, error.message);
          const picker = error.field === 'start' ? startPicker : endPicker;
          picker.setAttribute('aria-invalid', 'true');
          picker.focus();
        } else if (error.field === 'ongoing') {
          setFieldError(scope, 'ongoing', error.message);
        } else {
          const formError = scope.querySelector('[data-form-error]');
          if (formError) { formError.textContent = error.message; formError.hidden = false; }
        }
      } else {
        const formError = scope.querySelector('[data-form-error]');
        if (formError) { formError.textContent = userMessage(error); formError.hidden = false; }
      }
    }
  });
}

function openDeleteConfirm(recordId) {
  const record = store.periods.find((item) => item.id === recordId);
  if (!record) {
    showErrorToast('要删除的记录不存在，可能已被删除');
    return;
  }
  const html = [
    sheetHeader('confirm-delete-title', '删除这次经期记录？', '删除后无法恢复，确定删除？'),
    '<p class="info-copy">' + escapeHtml(formatMonthDayRange(record.start, record.end || record.start)) + '</p>',
    '<p class="form-error" data-form-error role="alert" hidden></p>',
    '<div class="confirm-actions"><div role="button" tabindex="0" class="btn outline" data-action="close-sheet" data-testid="confirm-cancel" data-autofocus>取消</div><div role="button" tabindex="0" class="btn danger-solid" data-testid="confirm-ok">确认删除</div></div>',
  ].join('');
  const entry = sheets.open({ html, labelledBy: 'confirm-delete-title', initialFocus: '[data-testid="confirm-cancel"]' });
  const ok = entry.sheet.querySelector('[data-testid="confirm-ok"]');
  const cancel = entry.sheet.querySelector('[data-testid="confirm-cancel"]');
  ok.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    setAriaDisabled(ok, true);
    if (cancel) setAriaDisabled(cancel, true);
    try {
      await store.deletePeriod(recordId);
      state.busy = false;
      sheets.closeAll({ restoreFocus: false });
      renderApp({ focusSelector: '[data-page-title]' });
      showToast('已删除这次经期记录');
    } catch (error) {
      state.busy = false;
      if (cancel) setAriaDisabled(cancel, false);
      const button = entry.sheet.querySelector('[data-testid="confirm-ok"]');
      if (button) setAriaDisabled(button, false);
      const formError = entry.sheet.querySelector('[data-form-error]');
      if (formError) { formError.textContent = userMessage(error); formError.hidden = false; }
    }
  });
}

function openClearConfirm() {
  const html = [
    sheetHeader('confirm-clear-title', '清空所有数据？', '清空后会删除全部经期记录、设置与界面状态，并回到首次引导。'),
    '<p class="info-copy">此操作无法恢复。如果还想保留记录，请先取消并导出备份。</p>',
    '<p class="form-error" data-form-error role="alert" hidden></p>',
    '<div class="confirm-actions"><div role="button" tabindex="0" class="btn outline" data-action="close-sheet" data-testid="confirm-cancel" data-autofocus>取消</div><div role="button" tabindex="0" class="btn danger-solid" data-testid="confirm-ok">确认清空</div></div>',
  ].join('');
  const entry = sheets.open({ html, labelledBy: 'confirm-clear-title', initialFocus: '[data-testid="confirm-cancel"]' });
  const ok = entry.sheet.querySelector('[data-testid="confirm-ok"]');
  const cancel = entry.sheet.querySelector('[data-testid="confirm-cancel"]');
  ok.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    setAriaDisabled(ok, true);
    if (cancel) setAriaDisabled(cancel, true);
    try {
      await store.clearAll();
      state.busy = false;
      state.tab = 'home';
      state.calendar = getYearMonth(currentToday());
      state.selectedDate = null;
      sheets.closeAll({ restoreFocus: false });
      renderApp();
    } catch (error) {
      state.busy = false;
      if (cancel) setAriaDisabled(cancel, false);
      const button = entry.sheet.querySelector('[data-testid="confirm-ok"]');
      if (button) setAriaDisabled(button, false);
      const formError = entry.sheet.querySelector('[data-form-error]');
      if (formError) { formError.textContent = userMessage(error); formError.hidden = false; }
    }
  });
}

function openImportConfirm(parsed) {
  const html = [
    sheetHeader('confirm-import-title', '导入备份', '将用备份替换当前全部 ' + parsed.periods.length + ' 条记录，是否继续？'),
    '<p class="info-copy">导入会整体替换当前记录与周期设置，不是合并。导入后不再显示首次引导。</p>',
    '<p class="form-error" data-form-error role="alert" hidden></p>',
    '<div class="confirm-actions"><div role="button" tabindex="0" class="btn outline" data-action="close-sheet" data-testid="confirm-cancel" data-autofocus>取消</div><div role="button" tabindex="0" class="btn primary" data-testid="confirm-ok">确认导入</div></div>',
  ].join('');
  const entry = sheets.open({ html, labelledBy: 'confirm-import-title', initialFocus: '[data-testid="confirm-cancel"]' });
  const ok = entry.sheet.querySelector('[data-testid="confirm-ok"]');
  const cancel = entry.sheet.querySelector('[data-testid="confirm-cancel"]');
  ok.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    setAriaDisabled(ok, true);
    if (cancel) setAriaDisabled(cancel, true);
    try {
      await store.replaceAll({ periods: parsed.periods, settings: parsed.settings });
      state.busy = false;
      sheets.closeAll({ restoreFocus: false });
      state.selectedDate = null;
      renderApp({ focusSelector: '[data-page-title]' });
      showToast('导入成功');
    } catch (error) {
      state.busy = false;
      if (cancel) setAriaDisabled(cancel, false);
      const button = entry.sheet.querySelector('[data-testid="confirm-ok"]');
      if (button) setAriaDisabled(button, false);
      const formError = entry.sheet.querySelector('[data-form-error]');
      if (formError) { formError.textContent = userMessage(error); formError.hidden = false; }
    }
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function exportBackup() {
  try {
    const today = currentToday();
    const backup = buildBackup({ periods: store.periods, settings: store.settings, today, now: new Date() });
    const blob = new Blob([backup.text], { type: 'application/json' });
    let shared = false;
    if (typeof File === 'function' && navigator.share && navigator.canShare) {
      try {
        const file = new File([blob], backup.filename, { type: 'application/json' });
        if (navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: '月迹备份' });
            shared = true;
          } catch (error) {
            if (error && error.name === 'AbortError') return;
          }
        }
      } catch (error) {
        console.error(error);
      }
    }
    if (!shared) downloadBlob(blob, backup.filename);
  } catch (error) {
    showErrorToast('导出失败：' + userMessage(error));
  }
}

async function handleImportFile(file, input) {
  if (input) input.value = '';
  if (!file) return;
  let text;
  try {
    text = await file.text();
  } catch (error) {
    openMessageSheet('无法读取备份文件', '读取文件时出错，请重新选择备份文件再试。');
    return;
  }
  let parsed;
  try {
    parsed = parseBackup(text, { today: currentToday() });
  } catch (error) {
    openMessageSheet('无法导入备份', userMessage(error) + ' 当前数据没有改变。');
    return;
  }
  openImportConfirm(parsed);
}

async function startTodayPeriod() {
  if (state.busy) return;
  state.busy = true;
  const before = periodSnapshot();
  try {
    const plan = await store.savePeriod({ start: currentToday(), end: null });
    const autoClosed = plan.autoClosed && plan.autoClosed.length ? plan.autoClosed[0] : null;
    const message = '已记录：今天开始' + (autoClosed ? '；已将上一次经期的结束日更新为 ' + formatMonthDay(autoClosed.end) : '');
    renderApp({ focusSelector: '[data-page-title]' });
    showUndoToast(message, before, plan.periods);
  } catch (error) {
    showErrorToast(userMessage(error));
  } finally {
    state.busy = false;
  }
}

async function finishOngoingPeriod(record, endDate = null) {
  if (state.busy) return;
  state.busy = true;
  const before = periodSnapshot();
  try {
    const plan = await store.savePeriod({ start: record.start, end: endDate || currentToday() }, { editingId: record.id });
    renderApp({ focusSelector: '[data-page-title]' });
    showUndoToast('已记录：经期结束', before, plan.periods);
  } catch (error) {
    showErrorToast(userMessage(error));
  } finally {
    state.busy = false;
  }
}

function handleEndPeriodAction() {
  const active = getActivePeriod(store.periods);
  if (!active) {
    showErrorToast('当前没有进行中的经期记录');
    return;
  }
  const today = currentToday();
  const duration = diffDays(today, active.start) + 1;
  if (duration > LIMITS.longOngoingDays) {
    openEndPeriodSheet(active);
    return;
  }
  finishOngoingPeriod(active, today);
}

function applyOfflineDom() {
  const pill = APP_ROOT.querySelector('[data-offline-pill]');
  if (pill && navigator.onLine === false) pill.outerHTML = renderOfflinePill(state.offline);
  const block = APP_ROOT.querySelector('[data-offline-block]');
  if (block) block.innerHTML = renderOfflineBlockInner(state.offline);
}

function setOfflineStatus(status, reason = '') {
  if (state.offline.status === status && state.offline.reason === reason) return;
  state.offline = { status, reason };
  applyOfflineDom();
}

function checkWorkerCache(worker) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.onmessage = null;
      reject(new Error('离线缓存状态查询超时'));
    }, 3000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      const data = event.data;
      if (data && data.type === 'YUEJI_CACHE_STATUS_RESULT') {
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      } else {
        reject(new Error('离线缓存返回了无法识别的状态'));
      }
    };
    try {
      worker.postMessage({ type: 'YUEJI_CACHE_STATUS' }, [channel.port2]);
    } catch (error) {
      clearTimeout(timer);
      reject(error);
    }
  });
}

async function refreshOfflineStatus() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  if (state.offline.status === 'unsupported') return;
  let registration;
  try {
    registration = await navigator.serviceWorker.getRegistration();
  } catch (error) {
    return;
  }
  const worker = registration && registration.active;
  if (!worker) {
    if (state.offline.status !== 'error') {
      setOfflineStatus('preparing', '首次需联网打开一次，正在准备离线资源。');
    }
    return;
  }
  try {
    const result = await checkWorkerCache(worker);
    if (result.ready) {
      setOfflineStatus('ready');
    } else {
      setOfflineStatus('preparing', '首次需联网打开一次，正在准备离线资源（已缓存 ' + (result.total - result.missingCount) + '/' + result.total + '）。');
    }
  } catch (error) {
    // 保留上一次可确认的状态；正在准备时等待下一次检查。
  }
}

async function initOffline() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    setOfflineStatus('unsupported', '当前环境不支持离线缓存。请通过 HTTPS 打开，并使用支持 Service Worker 的浏览器。');
    return;
  }
  setOfflineStatus('preparing', '首次需联网打开一次，正在准备离线资源。');
  let registration;
  try {
    registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
  } catch (error) {
    setOfflineStatus('error', '离线缓存注册失败：' + (error && error.message ? error.message : '未知错误') + '。请确认通过 HTTPS 联网打开后刷新重试。');
    return;
  }
  function watchWorker(worker) {
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated' || worker.state === 'redundant') refreshOfflineStatus();
    });
  }
  watchWorker(registration.installing);
  watchWorker(registration.waiting);
  if (registration.active) watchWorker(registration.active);
  registration.addEventListener('updatefound', () => watchWorker(registration.installing));
  navigator.serviceWorker.addEventListener('controllerchange', () => refreshOfflineStatus());
  const result = await Promise.race([
    navigator.serviceWorker.ready.then(() => 'ready'),
    new Promise((resolve) => setTimeout(() => resolve('timeout'), 15000)),
  ]);
  if (result === 'ready') {
    await refreshOfflineStatus();
    return;
  }
  if (registration.active) {
    try {
      const cached = await checkWorkerCache(registration.active);
      if (cached.ready) { setOfflineStatus('ready'); return; }
    } catch (error) { /* 继续按超时处理 */ }
  }
  setOfflineStatus('error', '离线缓存准备超时。请保持联网并刷新页面重试。');
  navigator.serviceWorker.ready.then(() => refreshOfflineStatus()).catch(() => {});
}

function handleConnectionChange() {
  if (sheets.size === 0 && ready) renderApp();
  else state.pendingRender = true;
  refreshOfflineStatus();
}

function syncTodayIfChanged() {
  const today = currentToday();
  if (today === state.lastToday) return false;
  const previous = getYearMonth(state.lastToday);
  if (state.calendar.year === previous.year && state.calendar.month === previous.month) {
    state.calendar = getYearMonth(today);
  }
  state.selectedDate = null;
  state.lastToday = today;
  return true;
}

function handleVisibility() {
  if (document.visibilityState && document.visibilityState !== 'visible') return;
  if (syncTodayIfChanged()) {
    if (sheets.size === 0 && ready) renderApp();
    else state.pendingRender = true;
  }
  refreshOfflineStatus();
}

let midnightTimer = null;
function scheduleMidnightRefresh() {
  if (midnightTimer) clearTimeout(midnightTimer);
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2, 0);
  const delay = Math.max(1000, next.getTime() - now.getTime());
  midnightTimer = setTimeout(() => {
    if (syncTodayIfChanged()) {
      if (sheets.size === 0 && ready) renderApp();
      else state.pendingRender = true;
    }
    scheduleMidnightRefresh();
  }, delay);
}

function switchTab(tab) {
  state.tab = tab;
  if (tab === 'settings') refreshOfflineStatus();
  renderApp({ focusSelector: '[data-page-title]' });
}

function changeMonth(delta, focusSelector) {
  let year = state.calendar.year;
  let month = state.calendar.month + delta;
  if (month < 1) { month = 12; year -= 1; }
  if (month > 12) { month = 1; year += 1; }
  if (year < 1 || year > 9999) return;
  state.calendar = { year, month };
  state.selectedDate = null;
  const targetSelector = focusSelector === undefined
    ? '[data-testid="calendar-' + (delta < 0 ? 'prev' : 'next') + '"]'
    : focusSelector;
  renderApp({ focusSelector: targetSelector });
}

function goCalendarToday() {
  const today = currentToday();
  state.calendar = getYearMonth(today);
  state.selectedDate = today;
  renderApp({ focusSelector: '[data-testid="day-' + today + '"]' });
}

async function handleClick(event) {
  if (homeCalendarSwipe && event.target.closest('[data-home-calendar-stage]') && homeCalendarSwipe.shouldSuppressClick(event)) return;
  const switchControl = event.target.closest('[role="switch"][data-setting-toggle]');
  if (switchControl) {
    if (isAriaDisabled(switchControl)) return;
    await commitFertilityToggle(switchControl);
    return;
  }
  const stepperButton = event.target.closest('[data-stepper-action]');
  if (stepperButton) {
    const stepper = stepperButton.closest('.num-stepper');
    if (stepper) await adjustStepper(stepper, stepperButton.dataset.stepperAction === 'inc' ? 1 : -1);
    return;
  }
  const trigger = event.target.closest('[data-action]');
  if (!trigger || isAriaDisabled(trigger)) return;
  const action = trigger.dataset.action;
  try {
    switch (action) {
      case 'switch-tab':
        switchTab(trigger.dataset.tab);
        break;
      case 'close-sheet':
        sheets.closeTop();
        break;
      case 'open-date-picker':
        openDatePicker(trigger);
        break;
      case 'submit-onboarding':
        await submitOnboarding(trigger.closest('[data-form="onboarding"]'));
        break;
      case 'open-prediction-help':
        openPredictionHelp();
        break;
      case 'open-install-guide':
        openInstallGuide();
        break;
      case 'dismiss-install-hint':
        try {
          await store.updateUi({ installHintDismissed: true });
          renderApp({ focusSelector: '[data-testid="how-calculated"]' });
        } catch (error) {
          showErrorToast(userMessage(error));
        }
        break;
      case 'select-day': {
        const date = trigger.dataset.date;
        state.selectedDate = date;
        renderApp({ focusSelector: '[data-testid="day-' + date + '"]' });
        break;
      }
      case 'calendar-prev':
        changeMonth(-1);
        break;
      case 'calendar-next':
        changeMonth(1);
        break;
      case 'calendar-today':
        goCalendarToday();
        break;
      case 'start-today':
        await startTodayPeriod();
        break;
      case 'end-period':
        handleEndPeriodAction();
        break;
      case 'open-add-period':
        openRecordEditor({ mode: 'add', start: currentToday(), defaultOngoing: false });
        break;
      case 'add-from-date': {
        const date = trigger.dataset.date;
        openRecordEditor({ mode: 'add', start: date, defaultOngoing: date === currentToday() });
        break;
      }
      case 'open-edit-period':
        openRecordEditor({ mode: 'edit', recordId: trigger.dataset.id });
        break;
      case 'delete-period':
        openDeleteConfirm(trigger.dataset.id);
        break;
      case 'export-backup':
        await exportBackup();
        break;
      case 'import-backup': {
        const fileInput = document.getElementById('import-file');
        if (!fileInput) { showErrorToast('找不到导入入口，请刷新页面后重试'); break; }
        fileInput.click();
        break;
      }
      case 'clear-all':
        openClearConfirm();
        break;
      case 'skip-onboarding':
        await skipOnboarding();
        break;
      default:
        break;
    }
  } catch (error) {
    console.error(error);
    showErrorToast(userMessage(error));
  }
}

function handleKeydown(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.matches('[data-stepper-value]')) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
      event.preventDefault();
      adjustStepper(target.closest('.num-stepper'), 1);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
      event.preventDefault();
      adjustStepper(target.closest('.num-stepper'), -1);
      return;
    }
  }
  if (event.key === 'Enter' || event.key === ' ') {
    if (target.matches('[role="button"], [role="switch"]')) {
      if (isAriaDisabled(target)) return;
      event.preventDefault();
      target.click();
    }
  }
}

async function handleChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.matches('[data-date-field]')) {
    const onboarding = target.closest('[data-form="onboarding"]');
    if (onboarding) {
      target.setAttribute('aria-invalid', 'false');
      setFieldError(onboarding, 'start', '');
      setOnboardingSubmitState(onboarding);
    }
    return;
  }
  if (target.id === 'import-file') {
    const file = target.files && target.files[0] ? target.files[0] : null;
    await handleImportFile(file, target);
  }
}

function wireEvents() {
  if (state.eventsWired) return;
  state.eventsWired = true;
  document.addEventListener('click', handleClick);
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener('change', handleChange);
  homeCalendarSwipe = attachSwipeGesture(APP_ROOT, '[data-home-calendar-stage]', (direction) => {
    changeMonth(direction === 'left' ? 1 : -1, null);
  });
  window.addEventListener('online', handleConnectionChange);
  window.addEventListener('offline', handleConnectionChange);
  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pageshow', handleVisibility);
}

async function init() {
  try {
    await store.open();
  } catch (error) {
    renderFatal(error);
    return;
  }
  ready = true;
  state.calendar = getYearMonth(currentToday());
  state.lastToday = currentToday();
  state.installMode = isStandaloneMode() ? 'standalone' : 'browser';
  wireEvents();
  renderApp();
  scheduleMidnightRefresh();
  initOffline().catch((error) => {
    console.error(error);
    setOfflineStatus('error', '离线缓存初始化失败，请刷新页面后重试。');
  });
}

init();

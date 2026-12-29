import { icon } from './icons.js';
import { APP_VERSION } from './version.js';
import {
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
  getYearMonth,
  weekdayIndexMonday,
} from './core/date.js';
import { getDayInfo } from './core/model.js';

const DISCLAIMER = '预测基于你的记录估算，仅供参考，不用于避孕、助孕或医疗诊断。周期受压力、疾病、作息等影响。';

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderDateField(options) {
  const { id, testId = id, label, value = '', min = '', max = '', describedBy = '' } = options;
  const hasValue = Boolean(value);
  const display = hasValue ? value.replaceAll('-', '/') : '请选择日期';
  return [
    '<div class="date-input-wrap' + (hasValue ? '' : ' is-empty') + '" id="' + escapeHtml(id) + '" data-testid="' + escapeHtml(testId) + '" role="button" tabindex="0" data-action="open-date-picker" data-date-field data-label="' + escapeHtml(label) + '" data-value="' + escapeHtml(value) + '" data-min="' + escapeHtml(min) + '" data-max="' + escapeHtml(max) + '" aria-label="' + escapeHtml(label + '：' + display) + '"' + (describedBy ? ' aria-describedby="' + escapeHtml(describedBy) + '"' : '') + '>',
    '  <span class="date-field-text" data-date-text>' + escapeHtml(display) + '</span>',
    '  <span class="date-field-icon">' + icon('calendar-days', { size: 18 }) + '</span>',
    '</div>',
  ].join('');
}

export function renderNumberStepper(options) {
  const { id, testId = id, label, field, value, min, max, describedBy = '' } = options;
  return [
    '<div class="num-stepper" role="group" data-stepper-field="' + escapeHtml(field) + '" data-min="' + min + '" data-max="' + max + '" data-valid="' + value + '">',
    '  <div role="button" tabindex="0" class="stepper-btn" data-stepper-action="dec" data-testid="' + escapeHtml(testId) + '-dec" aria-label="减少' + escapeHtml(label) + '">−</div>',
    '  <div class="stepper-value" id="' + escapeHtml(id) + '" data-testid="' + escapeHtml(testId) + '" role="spinbutton" tabindex="0" aria-label="' + escapeHtml(label) + '" aria-valuemin="' + min + '" aria-valuemax="' + max + '" aria-valuenow="' + value + '" data-stepper-value' + (describedBy ? ' aria-describedby="' + escapeHtml(describedBy) + '"' : '') + '>' + value + '</div>',
    '  <div role="button" tabindex="0" class="stepper-btn" data-stepper-action="inc" data-testid="' + escapeHtml(testId) + '-inc" aria-label="增加' + escapeHtml(label) + '">+</div>',
    '</div>',
  ].join('');
}

function brandHeader(action) {
  return [
    '<header class="app-header">',
    '  <div class="brand"><span class="brand-mark">' + icon('calendar-heart', { size: 22 }) + '</span><div class="brand-title">月迹<span class="brand-sub">MY CYCLE</span></div></div>',
    action || '',
    '</header>',
  ].join('');
}

export function renderTabbar(active) {
  const tab = (name, label, iconName, testId) => {
    const current = active === name ? ' aria-current="page"' : '';
    return '<div role="button" tabindex="0" class="tab' + (active === name ? ' is-active' : '') + '" data-action="switch-tab" data-tab="' + name + '" data-testid="' + testId + '"' + current + '><span class="tab-icon">' + icon(iconName, { size: 24 }) + '</span><span>' + label + '</span></div>';
  };
  return [
    '<nav class="tabbar" aria-label="主导航">',
    tab('home', '首页', 'house', 'tab-home'),
    tab('records', '记录', 'notebook-text', 'tab-records'),
    tab('settings', '设置', 'settings', 'tab-settings'),
    '</nav>',
  ].join('');
}

export function renderOnboarding(options) {
  const { today, settings } = options;
  return [
    '<main class="onboarding-main" id="main">',
    '  <div class="brand-mark big">' + icon('calendar-heart', { size: 40 }) + '</div>',
    '  <h1>月迹</h1>',
    '  <p class="onboarding-lead">只属于你的经期记录本</p>',
    '  <div class="card form-card" data-form="onboarding" role="group" aria-label="首次使用设置">',
    '    <div class="field">',
    '      <div class="field-label" id="onboarding-start-label">上次月经开始日期</div>',
    '      ' + renderDateField({ id: 'onboarding-start', testId: 'onboarding-start', label: '上次月经开始日期', value: '', max: today, describedBy: 'onboarding-start-hint onboarding-start-error' }),
    '      <p class="field-hint" id="onboarding-start-hint">不确定可以先选今天，之后在首页日历里修改。</p>',
    '      <p class="field-error" id="onboarding-start-error" data-error-for="start" role="alert" hidden></p>',
    '    </div>',
    '    <div class="field">',
    '      <div class="field-label">平均周期长度</div>',
    '      <div class="input-unit">' + renderNumberStepper({ id: 'onboarding-cycle', testId: 'onboarding-cycle', label: '平均周期长度', field: 'cycleLength', value: settings.cycleLength, min: 15, max: 60, describedBy: 'onboarding-cycle-hint onboarding-cycle-error' }) + '<span>天</span></div>',
    '      <p class="field-hint" id="onboarding-cycle-hint">两次月经开始日的间隔</p>',
    '      <p class="field-error" id="onboarding-cycle-error" data-error-for="cycleLength" role="alert" hidden></p>',
    '    </div>',
    '    <div class="field">',
    '      <div class="field-label">经期持续天数</div>',
    '      <div class="input-unit">' + renderNumberStepper({ id: 'onboarding-period', testId: 'onboarding-period', label: '经期持续天数', field: 'periodLength', value: settings.periodLength, min: 1, max: 15, describedBy: 'onboarding-period-hint onboarding-period-error' }) + '<span>天</span></div>',
    '      <p class="field-hint" id="onboarding-period-hint">常见为 2–8 天</p>',
    '      <p class="field-error" id="onboarding-period-error" data-error-for="periodLength" role="alert" hidden></p>',
    '    </div>',
    '    <p class="form-error" data-form-error role="alert" hidden></p>',
    '    <div role="button" tabindex="0" class="btn primary full" data-action="submit-onboarding" data-testid="onboarding-submit" aria-disabled="true">开始使用</div>',
    '  </div>',
    '  <div class="skip-row"><div role="button" tabindex="0" class="btn ghost" data-action="skip-onboarding" data-testid="onboarding-skip">先跳过</div></div>',
    '  <ul class="trust-list">',
    '    <li>' + icon('shield-check', { size: 16 }) + '<span>数据只保存在这台设备上，不需要账号，也不会上传。</span></li>',
    '    <li>' + icon('calendar-heart', { size: 16 }) + '<span>所有预测均为估算，仅供参考，不用于医疗诊断。</span></li>',
    '  </ul>',
    '</main>',
  ].join('');
}

function factRow(label, value, side) {
  return [
    '<div class="fact">',
    '  <span class="fact-label">' + escapeHtml(label) + '</span>',
    '  <span class="fact-value">' + escapeHtml(value) + '</span>',
    side ? '  <span class="fact-side">' + escapeHtml(side) + '</span>' : '',
    '</div>',
  ].join('');
}

function heroShortDate(date, today) {
  const year = dateParts(date).year;
  const todayYear = dateParts(today).year;
  return (year !== todayYear ? year + '年' : '') + formatMonthDay(date);
}

function heroShortRange(start, end, today) {
  const startYear = dateParts(start).year;
  const endYear = dateParts(end).year;
  const startText = heroShortDate(start, today);
  const endText = endYear === startYear ? formatMonthDay(end) : endYear + '年' + formatMonthDay(end);
  return startText + '–' + endText;
}

function renderFacts(forecast, today) {
  if (!forecast.hasRecords) return '';
  const rows = [];
  if (forecast.nextWindow) {
    const window = forecast.nextWindow;
    const away = diffDays(window.start, today);
    let side = '';
    if (away > 0) side = '还有 ' + away + ' 天';
    else if (away === 0) side = '今天开始';
    else side = '预计期内';
    rows.push(factRow('下次经期（估算）', heroShortDate(window.start, today), side));
  }
  if (forecast.fertilityEnabled && forecast.nextFertility) {
    const next = forecast.nextFertility;
    const ovulationAway = diffDays(next.ovulation, today);
    let ovSide = '';
    if (ovulationAway > 0) ovSide = ovulationAway + ' 天后';
    else if (ovulationAway === 0) ovSide = '今天';
    else ovSide = Math.abs(ovulationAway) + ' 天前';
    rows.push(factRow('排卵日（估算）', heroShortDate(next.ovulation, today), ovSide));
    rows.push(factRow('易孕期（估算）', heroShortRange(next.fertileStart, next.fertileEnd, today), ''));
  }
  return '<div class="facts">' + rows.join('') + '</div>';
}

function heroCopy(forecast, today) {
  const status = forecast.status;
  if ((status.type === 'countdown' || status.type === 'in-range') && forecast.fertilityEnabled && forecast.nextFertility) {
    const next = forecast.nextFertility;
    if (today === next.ovulation) {
      return { title: '排卵日（估算）', subtitle: '按周期估算的日期，仅供参考。' };
    }
    if (today >= next.fertileStart && today <= next.fertileEnd) {
      const away = diffDays(next.ovulation, today);
      const subtitle = away > 0
        ? '距估算排卵日还有 ' + away + ' 天。'
        : '估算排卵日已过 ' + Math.abs(away) + ' 天。';
      return { title: '易孕期（估算）', subtitle };
    }
  }
  return { title: status.title, subtitle: status.subtitle };
}

function trackX(value) {
  return Math.max(0, Math.min(180, value)).toFixed(2);
}

function renderCycleTrack(forecast, cycleDay) {
  if (!forecast.hasRecords || !cycleDay) return '';
  const cycle = forecast.cycle.value;
  const periodWidth = trackX((forecast.period.value / cycle) * 180);
  const todayCenter = Math.max(0, Math.min(180, ((cycleDay - 1 + 0.5) / cycle) * 180));
  const markerX = trackX(todayCenter - 0.8);
  const parts = ['<rect x="0" y="1" width="180" height="8" rx="4" ry="4" fill="rgba(255,255,255,.26)"/>'];
  parts.push('<rect x="0" y="1" width="' + periodWidth + '" height="8" rx="4" ry="4" fill="rgba(255,255,255,.78)"/>');
  if (forecast.fertilityEnabled) {
    const fertileStartIndex = Math.max(0, cycle - 19);
    const fertileEndIndex = cycle - 10;
    const fertileLeft = trackX((fertileStartIndex / cycle) * 180);
    const fertileWidth = trackX(((fertileEndIndex - fertileStartIndex + 1) / cycle) * 180);
    const ovulationCenter = trackX(((cycle - 14 + 0.5) / cycle) * 180);
    parts.push('<rect x="' + fertileLeft + '" y="1" width="' + fertileWidth + '" height="8" rx="4" ry="4" fill="rgba(255,240,205,.85)"/>');
    parts.push('<circle cx="' + ovulationCenter + '" cy="5" r="2.2" fill="#ffe39a" stroke="rgba(255,255,255,.6)" stroke-width="0.8"/>');
  }
  parts.push('<rect x="' + markerX + '" y="0" width="1.6" height="10" rx="0.8" ry="5" fill="#ffffff"/>');
  const caption = '<div class="cycle-caption" aria-hidden="true"><span>经期</span>' + (forecast.fertilityEnabled ? '<span>易孕期</span>' : '') + '<span>下次经期</span></div>';
  return '<div class="cycle-track-wrap" aria-hidden="true"><svg class="cycle-track-svg" viewBox="0 0 180 10" focusable="false">' + parts.join('') + '</svg></div>' + caption;
}

function offlineIsReady(offline) {
  return Boolean(offline) && offline.status === 'ready';
}

export function renderOfflinePill(offline) {
  const text = offlineIsReady(offline) ? '当前离线 · 照常记录' : '当前离线 · 离线缓存未就绪';
  return '<p class="offline-notice" data-offline-pill data-testid="offline-pill" role="status">' + icon('wifi-off', { size: 17 }) + '<span>' + text + '</span></p>';
}

export function renderInstallBanner() {
  return [
    '<aside class="install-banner" data-testid="install-banner" aria-label="安装提示">',
    '  <span class="notice-icon">' + icon('smartphone', { size: 18 }) + '</span>',
    '  <div class="install-copy"><strong>添加到主屏幕，断网也能用</strong><div role="button" tabindex="0" class="inline-link" data-action="open-install-guide">查看步骤</div></div>',
    '  <div role="button" tabindex="0" class="banner-close" data-action="dismiss-install-hint" data-testid="install-dismiss" aria-label="关闭安装提示">' + icon('x', { size: 16 }) + '</div>',
    '</aside>',
  ].join('');
}

function legendItem(kind, label) {
  return '<span class="legend-item"><i class="swatch ' + kind + '"></i>' + label + '</span>';
}

function renderCalendar(options) {
  const { periods, forecast, today, calendar, selectedDate } = options;
  const year = calendar.year;
  const month = calendar.month;
  const current = getYearMonth(today);
  const isCurrent = year === current.year && month === current.month;
  const firstDate = formatDateParts(year, month, 1);
  const lead = weekdayIndexMonday(firstDate);
  const total = daysInMonth(year, month);
  const cells = [];
  for (let index = 0; index < lead; index += 1) cells.push('<span class="cal-cell" aria-hidden="true"></span>');
  for (let day = 1; day <= total; day += 1) {
    const date = formatDateParts(year, month, day);
    const info = getDayInfo(date, periods, forecast, today);
    let className = 'cal-day';
    if (info.actual) className += ' period';
    else if (info.predicted) className += ' predicted-period';
    else if (info.ovulation) className += ' ovulation';
    else if (info.fertile) className += ' fertile';
    if (date === today) className += ' today';
    if (date === selectedDate) className += ' is-selected';
    let aria = formatMonthDay(date) + ' ' + formatWeekday(date) + (date === today ? ' 今天' : '') + '，' + info.statusLabel;
    if (info.ovulation || info.fertile || info.predicted) aria += '（估算）';
    cells.push(
      '<div role="button" tabindex="0" class="' + className + '" data-action="select-day" data-date="' + date + '" data-testid="day-' + date + '" aria-label="' + escapeHtml(aria) + '" aria-pressed="' + (date === selectedDate ? 'true' : 'false') + '"><span class="num">' + day + '</span></div>'
    );
  }
  const nav = [];
  if (!isCurrent) nav.push('<div role="button" tabindex="0" class="cal-today-btn" data-action="calendar-today" data-testid="calendar-today">回到今天</div>');
  nav.push('<div role="button" tabindex="0" data-action="calendar-prev" data-testid="calendar-prev" aria-label="上个月">' + icon('chevron-left', { size: 18 }) + '</div>');
  nav.push('<div role="button" tabindex="0" data-action="calendar-next" data-testid="calendar-next" aria-label="下个月">' + icon('chevron-right', { size: 18 }) + '</div>');
  const legends = [legendItem('period', '经期')];
  if (forecast.hasRecords) legends.push(legendItem('predicted', '预计经期'));
  if (forecast.fertilityEnabled) {
    legends.push(legendItem('fertile', '易孕期'));
    legends.push(legendItem('ovulation', '排卵日'));
  }
  legends.push(legendItem('today', '今天'));
  return [
    '<section class="card calendar-card" aria-label="月历" data-testid="calendar">',
    '  <div class="cal-header"><span class="cal-title" data-testid="calendar-title">' + formatYearMonth(year, month) + '</span><div class="cal-nav">' + nav.join('') + '</div></div>',
    '  <div class="cal-swipe-stage" data-home-calendar-stage>',
    '    <div class="cal-weekdays" aria-hidden="true"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>',
    '    <div class="cal-grid" role="group" aria-label="' + formatYearMonth(year, month) + '日期">' + cells.join('') + '</div>',
    '  </div>',
    '  <div class="legend" aria-label="图例">' + legends.join('') + '</div>',
    '</section>',
  ].join('');
}

function renderDayDetail(options) {
  const { date, periods, forecast, today } = options;
  const info = getDayInfo(date, periods, forecast, today);
  const title = formatMonthDay(date) + ' ' + formatWeekday(date);
  const parts = [
    '<section class="card day-detail" data-testid="day-detail" aria-label="日期详情">',
    '  <div class="day-detail-head"><h2>' + escapeHtml(title) + '</h2><span class="day-status">' + escapeHtml(info.statusLabel) + '</span></div>',
  ];
  if (info.actual) {
    const record = info.actual.record;
    const copy = record.end === null
      ? '开始 ' + formatMonthDay(record.start) + ' · 进行中'
      : '开始 ' + formatMonthDay(record.start) + ' · 结束 ' + formatMonthDay(record.end);
    parts.push(
      '  <p class="day-main">' + escapeHtml(copy) + '</p>',
      '  <div class="detail-actions">',
      '    <div role="button" tabindex="0" class="btn outline small" data-action="open-edit-period" data-id="' + escapeHtml(record.id) + '" data-testid="day-edit">' + icon('pencil', { size: 16 }) + '<span>编辑本次经期</span></div>',
      '    <div role="button" tabindex="0" class="btn danger small" data-action="delete-period" data-id="' + escapeHtml(record.id) + '" data-testid="day-delete">' + icon('trash', { size: 16 }) + '<span>删除本次经期</span></div>',
      '  </div>',
    );
  } else {
    if (info.predicted) {
      if (info.predicted.ongoing) {
        const basis = info.predicted.usingFallbackPeriod ? '按设置的经期天数估算' : '按平均经期估算';
        parts.push('  <p>本次经期预计持续到 ' + escapeHtml(formatMonthDay(info.predicted.end)) + '（' + basis + '）</p>');
      } else {
        parts.push('  <p>预计经期：' + escapeHtml(formatMonthDayRange(info.predicted.start, info.predicted.end)) + '（' + (info.predicted.preliminary ? '初步估算' : '按平均周期估算') + '）</p>');
      }
    }
    if (info.ovulation) parts.push('  <p>排卵日（估算）：' + escapeHtml(formatMonthDay(info.ovulation.date)) + '</p>');
    if (info.fertile) parts.push('  <p>易孕期（估算）：' + escapeHtml(formatMonthDayRange(info.fertile.start, info.fertile.end)) + '</p>');
    if (info.ovulation || info.fertile) parts.push('  <p class="detail-disclaimer">估算仅供参考，不用于避孕或医疗诊断。</p>');
    if (!info.predicted && !info.ovulation && !info.fertile) {
      parts.push('  <p>' + (date > today ? '这一天没有经期记录，也没有预测标记。' : '这一天还没有经期记录。') + '</p>');
    }
    if (date <= today) {
      parts.push(
        '  <div class="detail-actions"><div role="button" tabindex="0" class="btn primary small" data-action="add-from-date" data-date="' + date + '" data-testid="day-add">' + icon('droplet', { size: 16 }) + '<span>从这天开始经期</span></div></div>',
      );
    }
  }
  parts.push('</section>');
  return parts.join('');
}

export function renderHome(options) {
  const { periods, forecast, today, calendar, selectedDate } = options;
  const status = forecast.status;
  const notices = [];
  if (options.isOffline) notices.push(renderOfflinePill(options.offline));
  if (options.showInstallBanner) notices.push(renderInstallBanner());
  let chip = '还没有记录';
  let cycleDay = null;
  if (forecast.hasRecords) {
    cycleDay = ((Math.max(0, diffDays(today, forecast.lastStart)) % forecast.cycle.value) + 1);
    chip = '周期第 ' + cycleDay + ' 天';
  }
  const copy = heroCopy(forecast, today);
  const actions = [];
  if (status.primary === 'start') {
    actions.push('<div role="button" tabindex="0" class="btn primary" data-action="start-today" data-testid="primary-action">' + icon('droplet', { size: 18 }) + '<span>' + escapeHtml(status.primaryLabel) + '</span></div>');
  } else if (status.primary === 'end') {
    actions.push('<div role="button" tabindex="0" class="btn primary" data-action="end-period" data-testid="primary-action">' + icon('circle-check', { size: 18 }) + '<span>' + escapeHtml(status.primaryLabel) + '</span></div>');
  }
  if (status.secondary === 'add') {
    actions.push('<div role="button" tabindex="0" class="btn outline" data-action="open-add-period" data-testid="secondary-action">' + icon('calendar-plus', { size: 18 }) + '<span>' + escapeHtml(status.secondaryLabel) + '</span></div>');
  } else if (status.secondary === 'edit') {
    actions.push('<div role="button" tabindex="0" class="btn outline" data-action="open-edit-period" data-id="' + escapeHtml(status.recordId) + '" data-testid="secondary-action">' + icon('pencil', { size: 18 }) + '<span>' + escapeHtml(status.secondaryLabel) + '</span></div>');
  }
  const detail = selectedDate ? renderDayDetail({ date: selectedDate, periods, forecast, today }) : '';
  return [
    brandHeader('<div role="button" tabindex="0" class="icon-btn" data-action="open-prediction-help" data-testid="how-calculated" aria-label="预测怎么算的">' + icon('circle-question-mark', { size: 20 }) + '</div>'),
    '<main class="main" id="main">',
    notices.length ? '<div class="notice-stack">' + notices.join('') + '</div>' : '',
    '<section class="hero" aria-labelledby="hero-title" data-testid="hero">',
    '  <div class="hero-meta"><span>今天 · ' + escapeHtml(formatLongDateWithWeekday(today).replace('周', '星期')) + '</span><span class="hero-chip" data-testid="hero-chip">' + escapeHtml(chip) + '</span></div>',
    '  <h1 class="hero-title" id="hero-title" tabindex="-1" data-page-title data-testid="home-title">' + escapeHtml(copy.title) + '</h1>',
    '  <p class="hero-sub" data-testid="home-subtitle">' + escapeHtml(copy.subtitle) + '</p>',
    '  ' + renderCycleTrack(forecast, cycleDay),
    '  ' + renderFacts(forecast, today),
    '</section>',
    status.volatilityNote ? '<p class="prediction-note" data-testid="prediction-note">' + escapeHtml(status.volatilityNote) + '</p>' : '',
    '<div class="quick-row' + (actions.length === 1 ? ' is-single' : '') + '">' + actions.join('') + '</div>',
    renderCalendar({ periods, forecast, today, calendar, selectedDate }),
    detail,
    '<p class="privacy-note">' + icon('shield-check', { size: 16 }) + '<span>所有记录只保存在这台手机的浏览器里，不会上传到任何服务器。请偶尔在设置里「导出备份」留一份。</span></p>',
    '<p class="disclaimer">' + DISCLAIMER + '</p>',
    '</main>',
    renderTabbar('home'),
  ].join('');
}

export function renderRecords(options) {
  const { periods, forecast, today } = options;
  const ordered = [...periods].sort((left, right) => left.start.localeCompare(right.start) || left.id.localeCompare(right.id));
  const previousById = new Map();
  for (let index = 0; index < ordered.length; index += 1) {
    previousById.set(ordered[index].id, index > 0 ? ordered[index - 1] : null);
  }
  const descending = [...ordered].reverse();
  const statValue = (value) => value === null || value === undefined ? '—' : escapeHtml(String(value)) + '<span class="unit">天</span>';
  const rows = descending.map((item) => {
    const previous = previousById.get(item.id);
    let badge = '首次记录';
    if (previous) {
      const days = diffDays(item.start, previous.start);
      badge = days >= 15 && days <= 90 ? '周期 ' + days + ' 天' : '间隔 ' + days + ' 天';
    }
    const duration = diffDays(item.end ?? today, item.start) + 1;
    const parts = dateParts(item.start);
    const monthText = parts.month + '月';
    const range = formatRecordRange(item.start, item.end, today);
    const tag = item.end === null ? '<span class="tag">进行中</span>' : '';
    return [
      '<div role="button" tabindex="0" class="record-card" data-action="open-edit-period" data-id="' + escapeHtml(item.id) + '" data-testid="record-item" aria-label="编辑 ' + escapeHtml(range) + ' 的经期">',
      '  <span class="date-tile"><span class="day">' + parts.day + '</span><span class="month">' + monthText + '</span></span>',
      '  <span class="record-main"><span class="record-range">' + escapeHtml(range) + '</span><span class="record-meta"><span>持续 ' + duration + ' 天</span>' + tag + '</span></span>',
      '  <span class="record-side"><span class="cycle-badge">' + escapeHtml(badge) + '</span><span class="edit-dot">' + icon('pencil', { size: 14 }) + '</span></span>',
      '</div>',
    ].join('');
  });
  const list = rows.length
    ? rows.join('')
    : [
        '<section class="empty-card" data-testid="records-empty">',
        '  <span class="empty-icon">' + icon('calendar-heart', { size: 28 }) + '</span>',
        '  <h2>还没有经期记录</h2>',
        '  <p>记下第一次经期后，这里会出现历史与统计。</p>',
        '  <div class="empty-actions"><div role="button" tabindex="0" class="btn primary small" data-action="start-today" data-testid="empty-start">' + icon('droplet', { size: 16 }) + '<span>今天来月经了</span></div><div role="button" tabindex="0" class="btn outline small" data-action="open-add-period" data-testid="empty-add">' + icon('calendar-plus', { size: 16 }) + '<span>补记经期</span></div></div>',
        '</section>',
      ].join('');
  return [
    brandHeader('<div role="button" tabindex="0" class="icon-btn" data-action="open-add-period" data-testid="header-add" aria-label="补记经期">' + icon('calendar-plus', { size: 20 }) + '</div>'),
    '<main class="main" id="main">',
    '  <div class="page-head"><h1 tabindex="-1" data-page-title data-testid="records-title">记录</h1><p>经期历史与统计</p></div>',
    '  <section class="stats-card" aria-label="经期统计">',
    '    <div class="stat"><span class="stat-icon">' + icon('chart-column', { size: 17 }) + '</span><div class="stat-value" data-testid="stat-cycle">' + statValue(forecast.stats.averageCycle) + '</div><div class="stat-label">平均周期</div></div>',
    '    <div class="stat"><span class="stat-icon">' + icon('droplets', { size: 17 }) + '</span><div class="stat-value" data-testid="stat-period">' + statValue(forecast.stats.averagePeriod) + '</div><div class="stat-label">平均经期</div></div>',
    '    <div class="stat"><span class="stat-icon">' + icon('list-checks', { size: 17 }) + '</span><div class="stat-value" data-testid="stat-count">' + forecast.stats.count + '</div><div class="stat-label">记录次数</div></div>',
    '  </section>',
    '  <div class="records-head"><h2>经期历史</h2><span class="records-count">共 ' + periods.length + ' 次</span></div>',
    list,
    '  <section class="backup-card" aria-label="导出备份">',
    '    <span class="backup-icon">' + icon('shield-check', { size: 18 }) + '</span>',
    '    <div class="backup-copy"><strong>数据只保存在本机</strong><p>建议定期导出备份。换手机、清除网站数据或删除主屏幕图标前，尤其要先留一份。</p><div role="button" tabindex="0" class="btn outline small" data-action="export-backup" data-testid="records-export">' + icon('download', { size: 16 }) + '<span>导出备份</span></div></div>',
    '  </section>',
    '</main>',
    renderTabbar('records'),
  ].join('');
}

function offlineView(offline) {
  if (!offline) return { label: '离线缓存：正在准备', description: '正在检查离线资源。', cls: 'cache-pill-pending' };
  if (offline.status === 'ready') return { label: '离线缓存：已就绪', description: '已缓存全部应用资源，断网也能照常记录。', cls: '' };
  if (offline.status === 'preparing') return { label: '离线缓存：正在准备', description: offline.reason || '首次需联网打开一次，正在准备离线资源。', cls: 'cache-pill-pending' };
  return { label: '离线缓存：不可用', description: offline.reason || '请通过 HTTPS 联网打开后刷新重试。', cls: 'cache-pill-error' };
}

export function renderOfflineBlockInner(offline) {
  const view = offlineView(offline);
  return [
    '<div class="card-head">' + icon('wifi-off', { size: 18 }) + '<h2 id="offline-settings-title">离线状态</h2></div>',
    '<p class="status-line"><span class="cache-pill ' + view.cls + '" data-testid="offline-setting">' + '<span class="cache-dot"></span>' + view.label + '</span></p>',
    '<p class="about-copy" data-testid="offline-description">' + escapeHtml(view.description) + '</p>',
  ].join('');
}

export function renderSettings(options) {
  const { settings, offline, installMode } = options;
  const installText = installMode === 'standalone' ? '已在主屏幕 App 中运行' : '当前在浏览器中打开';
  return [
    brandHeader(''),
    '<main class="main" id="main">',
    '  <div class="page-head"><h1 tabindex="-1" data-page-title data-testid="settings-title">设置</h1><p>周期、显示与数据</p></div>',
    '  <section class="card settings-card" aria-labelledby="cycle-settings-title">',
    '    <div class="card-head">' + icon('sliders-horizontal', { size: 18 }) + '<h2 id="cycle-settings-title">周期设置</h2></div>',
    '    <div class="setting-row">',
    '      <div class="setting-meta"><strong>平均周期长度</strong><small>两次月经开始日的间隔（15–60 天）</small></div>',
    '      <div class="num-field">' + renderNumberStepper({ id: 'setting-cycle', testId: 'setting-cycle', label: '平均周期长度', field: 'cycleLength', value: settings.cycleLength, min: 15, max: 60, describedBy: 'setting-cycle-error' }) + '<span>天</span></div>',
    '    </div>',
    '    <p class="field-error" id="setting-cycle-error" data-error-for="cycleLength" role="alert" hidden></p>',
    '    <div class="setting-row">',
    '      <div class="setting-meta"><strong>经期天数</strong><small>每次经期一般持续（1–15 天）</small></div>',
    '      <div class="num-field">' + renderNumberStepper({ id: 'setting-period', testId: 'setting-period', label: '经期天数', field: 'periodLength', value: settings.periodLength, min: 1, max: 15, describedBy: 'setting-period-error' }) + '<span>天</span></div>',
    '    </div>',
    '    <p class="field-error" id="setting-period-error" data-error-for="periodLength" role="alert" hidden></p>',
    '    <p class="setting-note">有足够记录后，预测会优先使用你的实际周期；修改不会改变已保存的经期记录。</p>',
    '  </section>',
    '  <section class="card settings-card" aria-labelledby="display-settings-title">',
    '    <div class="card-head"><h2 id="display-settings-title">显示</h2></div>',
    '    <div class="toggle-row">',
    '      <div><strong id="fertility-label">显示排卵日与易孕期（估算）</strong><small>仅供了解，不用于避孕或医疗诊断。</small></div>',
    '      <div class="switch-control" id="setting-fertility" data-testid="setting-fertility" data-setting-toggle="showFertility" role="switch" tabindex="0" aria-checked="' + (settings.showFertility ? 'true' : 'false') + '" aria-labelledby="fertility-label"><span class="switch-track"></span></div>',
    '    </div>',
    '    <p class="field-error" data-error-for="showFertility" role="alert" hidden></p>',
    '  </section>',
    '  <section class="card settings-card" aria-labelledby="data-settings-title">',
    '    <div class="card-head">' + icon('shield-check', { size: 18 }) + '<h2 id="data-settings-title">数据与备份</h2></div>',
    '    <p class="data-copy">所有数据仅保存在本机浏览器存储中。删除主屏幕图标、清除网站数据或更换设备可能造成数据丢失，请定期导出备份。</p>',
    '    <div class="btn-row"><div role="button" tabindex="0" class="btn outline small" data-action="export-backup" data-testid="export-backup">' + icon('download', { size: 16 }) + '<span>导出备份</span></div><div role="button" tabindex="0" class="btn outline small" data-action="import-backup" data-testid="import-backup">' + icon('upload', { size: 16 }) + '<span>导入备份</span></div></div>',
    '    <div class="btn-row"><div role="button" tabindex="0" class="btn danger small" data-action="clear-all" data-testid="clear-all">' + icon('trash', { size: 16 }) + '<span>清空所有数据</span></div></div>',
    '    <input id="import-file" class="import-input" data-testid="import-file" type="file" accept="application/json,.json" tabindex="-1" aria-hidden="true">',
    '  </section>',
    '  <section class="card settings-card" aria-labelledby="install-settings-title">',
    '    <div class="card-head">' + icon('smartphone', { size: 18 }) + '<h2 id="install-settings-title">安装到主屏幕</h2></div>',
    '    <p class="status-line">' + icon('smartphone', { size: 17 }) + '<span data-testid="install-status">' + installText + '</span></p>',
    '    <div role="button" tabindex="0" class="btn soft small full" data-action="open-install-guide" data-testid="install-guide">' + icon('smartphone', { size: 16 }) + '<span>查看安装步骤</span></div>',
    '  </section>',
    '  <section class="card settings-card" aria-labelledby="offline-settings-title"><div data-offline-block>' + renderOfflineBlockInner(offline) + '</div></section>',
    '  <section class="card settings-card" aria-labelledby="about-settings-title">',
    '    <div class="card-head">' + icon('info', { size: 18 }) + '<h2 id="about-settings-title">关于与免责声明</h2></div>',
    '    <p class="about-copy"><span class="version-chip">版本 ' + APP_VERSION + '</span><br>本应用仅用于个人经期记录。所有预测均为估算，仅供参考，不构成医疗建议、诊断或治疗，不能用于避孕或确认排卵。如周期明显异常或有健康顾虑，请咨询医生。</p>',
    '    <p class="about-copy">不收集、不上传任何数据；无账号、无广告、无第三方统计。</p>',
    '  </section>',
    '</main>',
    renderTabbar('settings'),
  ].join('');
}

export function renderPredictionHelp(forecast) {
  const final = '<div class="disclaimer-box">预测是估算，不用于避孕、助孕或医疗诊断。压力、疾病、作息等都会影响周期。</div>';
  if (!forecast.hasRecords) {
    return '<div class="info-copy"><p>只使用本机保存的经期记录来估算。</p><p>还没有经期记录；记下第一次经期后开始估算。</p>' + final + '</div>';
  }
  const parts = ['<div class="info-copy">', '<p>只使用本机保存的经期记录来估算。</p>'];
  const cycle = forecast.cycle;
  if (cycle.validCycles.length > 0) {
    parts.push('<p><strong>最近最多 6 个有效周期</strong>：均值、开始区间与波动共用这一组。</p>');
    parts.push('<ul class="cycle-list">' + cycle.validCycles.map((item) => '<li>' + escapeHtml(formatMonthDay(item.from)) + ' → ' + escapeHtml(formatMonthDay(item.to)) + ' · ' + item.days + ' 天</li>').join('') + '</ul>');
    if (cycle.olderValidExcluded > 0) parts.push('<p>另有 ' + cycle.olderValidExcluded + ' 个更早的有效周期未参与本次估算（只取最近最多 6 个）。</p>');
  } else {
    parts.push('<p>还没有有效周期（相邻经期开始日间隔 15–90 天），暂用设置中的 ' + forecast.settings.cycleLength + ' 天作为回退值，标注为「初步估算」。</p>');
  }
  if (cycle.ignoredIntervals.length > 0) {
    parts.push('<p><strong>未参与估算的间隔：</strong></p>');
    parts.push('<ul class="ignored-list">' + cycle.ignoredIntervals.map((item) => '<li>' + escapeHtml(formatMonthDay(item.from)) + ' → ' + escapeHtml(formatMonthDay(item.to)) + '：' + item.days + ' 天（' + item.reasonText + '，' + (item.reason === 'short' ? '不作为有效周期' : '可能漏记，不作为有效周期') + '）</li>').join('') + '</ul>');
  } else {
    parts.push('<p>没有被忽略的间隔；按相邻经期开始日的间隔计算。</p>');
  }
  parts.push('<p>平均周期 C = <strong>' + cycle.value + ' 天</strong>' + (cycle.preliminary ? '（初步估算）' : '') + '；平均经期 P = <strong>' + forecast.period.value + ' 天</strong>' + (forecast.period.usingFallback ? '（暂用设置值）' : '') + '。</p>');
  if (forecast.expectedStart) {
    parts.push('<p>预计开始：<strong>' + escapeHtml(formatMonthDayRange(forecast.expectedStart.rangeStart, forecast.expectedStart.rangeEnd)) + '</strong>' + (cycle.preliminary ? '，初步估算' : '') + '；下一个均值经期窗口：<strong>' + (forecast.nextWindow ? escapeHtml(formatMonthDayRange(forecast.nextWindow.start, forecast.nextWindow.end)) : '—') + '</strong>。</p>');
  }
  if (cycle.n >= 2) {
    const level = cycle.volatilityLevel === 'steady' ? '波动 ≤7 天' : cycle.volatilityLevel === 'some' ? '周期有些波动（8–14 天）' : '波动较大（>14 天）';
    parts.push('<p>有效周期波动：最大 ' + cycle.rangeDays[1] + ' 天 − 最小 ' + cycle.rangeDays[0] + ' 天 = ' + cycle.volatilityDays + ' 天，' + level + '。</p>');
  }
  if (forecast.fertilityEnabled) {
    parts.push('<p>排卵日 = 预计经期开始日 S − 14 天；易孕期 = [S − 19 天, S − 10 天]，共 10 天。首页显示下一个易孕期结束日不早于今天的估算窗口。</p>');
  } else if (forecast.fertilityReason === 'short-cycle') {
    parts.push('<p>平均周期为 ' + cycle.value + ' 天（不足 21 天），周期较短，暂不估算排卵日与易孕期。</p>');
  }
  parts.push(final, '</div>');
  return parts.join('');
}

export function renderInstallGuide() {
  return [
    '<div class="info-copy">',
    '<p>在 iPhone Safari 中把月迹添加到主屏幕，之后从主屏幕图标打开。</p>',
    '<ul class="info-list">',
    '<li><span class="step-num">1</span><span>点击 Safari 底部或地址栏的 <strong>分享</strong> 按钮（方框向上箭头）。</span></li>',
    '<li><span class="step-num">2</span><span>在菜单中向下滑动，选择 <strong>添加到主屏幕</strong>。</span></li>',
    '<li><span class="step-num">3</span><span>确认名称为「月迹」；如出现「作为 Web 应用打开」开关，请保持开启；点 <strong>添加</strong>。</span></li>',
    '<li><span class="step-num">4</span><span>回到主屏幕，打开「月迹」。<strong>首次需联网</strong>，等待设置页出现「离线缓存：已就绪」后再断网使用。</span></li>',
    '</ul>',
    '<div class="notice-warm">' + icon('triangle-exclamation-point', { size: 17 }) + '<div><strong>Safari 与主屏幕 App 的存储相互隔离。</strong>如果你已在 Safari 里记录过，请先在「设置 → 数据与备份」导出备份，再在主屏幕 App 中导入。</div></div>',
    '<div class="notice-warm">' + icon('triangle-exclamation-point', { size: 17 }) + '<div><strong>删除主屏幕图标或清除网站数据可能导致本地记录丢失</strong>，请先在设置里导出备份。</div></div>',
    '</div>',
  ].join('');
}

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer } from './serve.mjs';
import { launchBrowser, sleep } from './browser.mjs';
import {
  addDays,
  compactDate,
  dateParts,
  diffDays,
  formatDateParts,
  formatMonthDay,
  formatRecordRange,
  formatWeekday,
  localToday,
} from '../src/core/date.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const TODAY = localToday(new Date());
let server;
let browser;
let baseUrl;
let origin;
let outDir;

const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : null;
};
outDir = argValue('--out') || process.env.YUEJI_E2E_OUT || join(root, 'test-results', 'e2e');
mkdirSync(outDir, { recursive: true });

async function waitUntil(fn, timeout, label) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) { lastError = error; }
    await sleep(80);
  }
  throw new Error('等待超时：' + label + (lastError ? '（' + lastError.message + '）' : ''));
}
function waitText(page, selector, expected, timeout = 5000) {
  return waitUntil(async () => (await page.text(selector)) === expected, timeout, selector + ' 文本应为 ' + expected);
}
function waitIncludes(page, selector, needle, timeout = 5000) {
  return waitUntil(async () => {
    const text = await page.text(selector);
    return Boolean(text) && text.includes(needle);
  }, timeout, selector + ' 应包含 ' + needle);
}
function waitNoText(page, selector, timeout = 5000) {
  return waitUntil(async () => !(await page.exists(selector)), timeout, selector + ' 应消失');
}
async function openFresh(options = {}) {
  const page = await browser.newPage({ userAgent: IPHONE_UA, ...options });
  await page.navigate(baseUrl);
  await page.waitForSelector('[data-testid="onboarding-submit"], [data-testid="hero"]');
  return page;
}
async function skipOnboarding(page) {
  await page.click('[data-testid="onboarding-skip"]');
  await page.waitForSelector('[data-testid="hero"]');
}
async function pickerMonth(page) {
  return page.call(() => {
    const body = document.querySelector('[data-picker-body]');
    return body ? body.dataset.pickerYear + '-' + body.dataset.pickerMonth : null;
  });
}
async function swipePicker(page, direction) {
  const before = await pickerMonth(page);
  if (!before) throw new Error('日期面板未打开');
  await page.swipe('[data-picker-stage]', direction);
  await waitUntil(async () => (await pickerMonth(page)) !== before, 2500, '日期面板滑动切换月份');
}
async function navigatePickerTo(page, iso) {
  const target = dateParts(iso);
  let guard = 0;
  while (guard < 120) {
    const view = await pickerMonth(page);
    if (!view) throw new Error('日期面板未打开');
    const [year, month] = view.split('-').map(Number);
    const diff = (target.year - year) * 12 + (target.month - month);
    if (diff === 0) break;
    await swipePicker(page, diff < 0 ? 'right' : 'left');
    guard += 1;
  }
  if (guard >= 120) throw new Error('日期面板月份导航次数过多');
}
async function pickDate(page, fieldSelector, iso) {
  await page.click(fieldSelector);
  await page.waitForSelector('#date-picker-title');
  await navigatePickerTo(page, iso);
  await page.click('[data-testid="picker-day-' + iso + '"]');
  await waitUntil(async () => !(await page.exists('#date-picker-title')), 3000, '日期面板关闭');
}
async function dateValue(page, selector) {
  return page.call((target) => {
    const el = document.querySelector(target);
    return el ? el.dataset.value || '' : null;
  }, selector);
}
async function completeOnboarding(page, options) {
  const { start } = options;
  await pickDate(page, '[data-testid="onboarding-start"]', start);
  await page.click('[data-testid="onboarding-submit"]');
  await page.waitForSelector('[data-testid="hero"]');
}
async function selectCalendarDay(page, iso) {
  const target = dateParts(iso);
  const targetTitle = target.year + '年' + target.month + '月';
  const targetIndex = target.year * 12 + target.month;
  let guard = 0;
  while ((await page.text('[data-testid="calendar-title"]')) !== targetTitle && guard < 24) {
    const currentTitle = await page.text('[data-testid="calendar-title"]');
    const current = currentTitle.match(/\d+/g).map(Number);
    await page.click(current[0] * 12 + current[1] < targetIndex ? '[data-testid="calendar-next"]' : '[data-testid="calendar-prev"]');
    await waitUntil(async () => (await page.text('[data-testid="calendar-title"]')) !== currentTitle, 2500, '日历切换月份');
    guard += 1;
  }
  if (guard >= 24) throw new Error('日历月份导航次数过多');
  await page.click('[data-testid="day-' + iso + '"]');
  await page.waitForSelector('[data-testid="day-detail"]');
}
async function goTab(page, tab) {
  await page.click('[data-testid="tab-' + tab + '"]');
  await page.waitForSelector('[data-testid="' + tab + '-title"]');
}
async function assertCleanPage(page) {
  assert.deepEqual(page.pageErrors, [], '页面不应出现未捕获异常');
  assert.deepEqual(page.thirdPartyRequests(origin), [], '不应向第三方发起请求');
}
async function shot(page, name) {
  await sleep(300);
  await page.screenshot(join(outDir, name));
}
async function inputChecked(page, selector) {
  return page.call((target) => document.querySelector(target).getAttribute('aria-checked') === 'true', selector);
}
async function inputDisabled(page, selector) {
  return page.call((target) => document.querySelector(target).getAttribute('aria-disabled') === 'true', selector);
}
async function pressEscapeAndWaitClosed(page, titleSelector) {
  await page.press('Escape');
  await waitUntil(async () => !(await page.exists(titleSelector)), 3000, titleSelector + ' 应关闭');
}

before(async () => {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs')], { cwd: root, stdio: 'inherit' });
  server = await startStaticServer({ dir: join(root, 'dist'), port: 0, host: '127.0.0.1' });
  baseUrl = server.url;
  origin = new URL(baseUrl).origin;
  browser = await launchBrowser();
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolveClose) => server.server.close(resolveClose));
});

test('首次打开：引导、跳过、三栏导航与持久化', { timeout: 45000 }, async () => {
  const page = await openFresh();
  try {
    assert.equal(await page.exists('[data-testid="onboarding-submit"]'), true);
    assert.equal(await inputDisabled(page, '[data-testid="onboarding-submit"]'), true);
    assert.equal(await page.exists('.tabbar'), false);
    assert.equal(await page.count('button, form, input[type="date"], input[type="number"], input[type="checkbox"]'), 0, '引导页不应包含原生按钮、表单、日期、数字或复选框');
    assert.equal(await page.text('#onboarding-start .date-field-text'), '请选择日期');
    assert.equal(await page.call(() => document.querySelector('#onboarding-start').classList.contains('is-empty')), true);
    await shot(page, '01-onboarding.png');
    await skipOnboarding(page);
    await waitText(page, '[data-testid="home-title"]', '记录你的第一次经期');
    const tabs = await page.call(() => Array.from(document.querySelectorAll('.tabbar .tab')).map((el) => el.textContent.replace(/\s+/g, ' ').trim()));
    assert.deepEqual(tabs, ['首页', '记录', '设置']);
    assert.equal(await page.exists('[data-testid="install-banner"]'), true);
    assert.equal(await page.exists('[data-testid="offline-pill"]'), false);
    assert.equal(await page.exists('[data-testid="primary-action"]'), true);
    assert.equal(await page.text('[data-testid="primary-action"]'), '今天来月经了');
    assert.equal(await page.count('.facts .fact'), 0);
    await page.reload();
    await page.waitForSelector('[data-testid="hero"]');
    await waitText(page, '[data-testid="home-title"]', '记录你的第一次经期');
    assert.equal(await page.exists('[data-form="onboarding"]'), false);
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('日期面板保留左右按钮并支持滑动与方向键切换月份', { timeout: 60000 }, async () => {
  const page = await openFresh();
  try {
    await page.click('#onboarding-start');
    await page.waitForSelector('#date-picker-title');
    assert.equal(await page.exists('[data-testid="picker-prev"]'), true, '应保留上月按钮');
    assert.equal(await page.exists('[data-testid="picker-next"]'), true, '应保留下月按钮');
    assert.equal(await page.text('#date-picker-swipe-hint'), '左右滑动切换月份');
    const initialMonth = await pickerMonth(page);
    await shot(page, '11-date-picker-swipe.png');

    await page.click('[data-testid="picker-prev"]');
    const previousMonth = await pickerMonth(page);
    assert.notEqual(previousMonth, initialMonth, '上月按钮应切到上个月');
    assert.equal(await dateValue(page, '#onboarding-start'), '', '按钮切月不应选中日期');
    await page.click('[data-testid="picker-next"]');
    await waitUntil(async () => (await pickerMonth(page)) === initialMonth, 3000, '下月按钮应回到原月份');

    await swipePicker(page, 'right');
    assert.equal(await pickerMonth(page), previousMonth);
    assert.notEqual(previousMonth, initialMonth, '向右滑动应切到上个月');
    assert.equal(await dateValue(page, '#onboarding-start'), '', '滑动切月不应误选日期');
    assert.equal(await page.exists('#date-picker-title'), true, '滑动后日期面板应保持打开');

    await swipePicker(page, 'left');
    assert.equal(await pickerMonth(page), initialMonth, '向左滑动应回到原月份');
    assert.equal(await dateValue(page, '#onboarding-start'), '', '反向滑动仍不应误选日期');

    await page.focus('[data-testid="picker-day-' + TODAY + '"]');
    await page.press('ArrowLeft');
    await waitUntil(async () => (await pickerMonth(page)) === previousMonth, 3000, '方向键左键切到上个月');
    assert.equal(await dateValue(page, '#onboarding-start'), '', '方向键切月不应选中日期');
    await page.press('ArrowRight');
    await waitUntil(async () => (await pickerMonth(page)) === initialMonth, 3000, '方向键右键回到原月份');

    await page.click('[data-testid="picker-day-' + TODAY + '"]');
    await waitUntil(async () => !(await page.exists('#date-picker-title')), 3000, '日期面板关闭');
    assert.equal(await dateValue(page, '#onboarding-start'), TODAY);
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('首页月历保留左右按钮并支持左右滑动切月', { timeout: 60000 }, async () => {
  const page = await openFresh();
  try {
    await skipOnboarding(page);
    await waitText(page, '[data-testid="home-title"]', '记录你的第一次经期');
    const initialTitle = await page.text('[data-testid="calendar-title"]');
    assert.equal(await page.exists('[data-testid="calendar-prev"]'), true);
    assert.equal(await page.exists('[data-testid="calendar-next"]'), true);

    await page.click('[data-testid="calendar-next"]');
    await waitUntil(async () => (await page.text('[data-testid="calendar-title"]')) !== initialTitle, 3000, '首页月历按钮切到下个月');
    const nextTitle = await page.text('[data-testid="calendar-title"]');
    await page.click('[data-testid="calendar-prev"]');
    await waitUntil(async () => (await page.text('[data-testid="calendar-title"]')) === initialTitle, 3000, '首页月历按钮回到当前月');

    await page.swipe('[data-home-calendar-stage]', 'left');
    await waitUntil(async () => (await page.text('[data-testid="calendar-title"]')) === nextTitle, 3000, '首页月历左滑切到下个月');
    assert.equal(await page.exists('[data-testid="day-detail"]'), false, '首页滑动切月不应误选日期');
    await page.swipe('[data-home-calendar-stage]', 'right');
    await waitUntil(async () => (await page.text('[data-testid="calendar-title"]')) === initialTitle, 3000, '首页月历右滑回到当前月');
    assert.equal(await page.exists('[data-testid="day-detail"]'), false, '首页反向滑动不应误选日期');
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('参考风格首页主卡：易孕期（估算）、周期第 N 天、周期条与三行事实', { timeout: 45000 }, async () => {
  const page = await openFresh();
  try {
    const start = addDays(TODAY, -10);
    await completeOnboarding(page, { start });
    await waitText(page, '[data-testid="home-title"]', '易孕期（估算）');
    assert.equal(await page.text('[data-testid="home-subtitle"]'), '距估算排卵日还有 4 天。');
    assert.equal(await page.text('[data-testid="hero-chip"]'), '周期第 11 天');
    assert.equal(await page.exists('.cycle-track-svg'), true);
    assert.equal(await page.count('.cycle-track-svg rect'), 4);
    assert.equal(await page.count('.cycle-track-svg circle'), 1);
    const trackShape = await page.call(() => {
      const svg = document.querySelector('.cycle-track-svg');
      const rect = svg.getBoundingClientRect();
      return {
        viewBox: svg.getAttribute('viewBox'),
        ratio: rect.width / rect.height,
        radii: Array.from(svg.querySelectorAll('rect')).map((el) => el.getAttribute('rx')),
      };
    });
    assert.equal(trackShape.viewBox, '0 0 180 10');
    assert.ok(trackShape.ratio > 17 && trackShape.ratio < 19, '周期条应按 18:1 等比缩放：' + trackShape.ratio);
    assert.equal(trackShape.radii.length, 4);
    assert.ok(trackShape.radii.every((value) => Number(value) > 0), '周期条每段都必须有圆角');
    assert.equal(await page.text('.cycle-caption'), '经期易孕期下次经期');
    const facts = await page.text('.facts');
    assert.ok(facts.includes('下次经期（估算）'));
    assert.ok(facts.includes(formatMonthDay(addDays(start, 28))));
    assert.ok(facts.includes('还有 18 天'));
    assert.ok(facts.includes('排卵日（估算）'));
    assert.ok(facts.includes('4 天后'));
    assert.ok(facts.includes('易孕期（估算）'));
    assert.equal(await page.count('.facts .fact'), 3);
    assert.equal(await page.text('.hero-meta'), '今天 · ' + formatMonthDay(TODAY) + ' ' + formatWeekday(TODAY).replace('周', '星期') + '周期第 11 天');
    await shot(page, '02-home-fertile.png');
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('首次引导验收场景 2：生成记录、首页、预测说明与记录列表', { timeout: 45000 }, async () => {
  const page = await openFresh();
  try {
    const start = addDays(TODAY, -28);
    await completeOnboarding(page, { start });
    await waitText(page, '[data-testid="home-title"]', '预计今天开始');
    assert.equal(await page.text('[data-testid="home-subtitle"]'), '预计开始区间：' + formatMonthDay(TODAY));
    assert.equal(await page.text('[data-testid="hero-chip"]'), '周期第 1 天');
    const facts = await page.text('.facts');
    assert.ok(facts.includes('今天开始'));
    assert.ok(facts.includes('排卵日（估算）'));
    assert.ok(facts.includes('易孕期（估算）'));
    assert.equal(await page.exists('.cycle-track-svg'), true);
    await page.click('[data-testid="how-calculated"]');
    await page.waitForSelector('#prediction-sheet-title');
    const helpText = await page.text('.sheet');
    assert.ok(helpText.includes('预测怎么算的？'));
    assert.ok(helpText.includes('平均周期 C = 28 天'));
    assert.ok(helpText.includes('初步估算'));
    assert.ok(helpText.includes('预测是估算'));
    await shot(page, '03-prediction-help.png');
    await page.press('Escape');
    await waitNoText(page, '#prediction-sheet-title');
    await goTab(page, 'records');
    assert.equal(await page.text('[data-testid="stat-cycle"]'), '—');
    assert.equal(await page.text('[data-testid="stat-period"]'), '5天');
    assert.equal(await page.text('[data-testid="stat-count"]'), '1');
    assert.equal(await page.count('[data-testid="record-item"]'), 1);
    assert.ok((await page.text('[data-testid="record-item"]')).includes(formatRecordRange(start, addDays(start, 4), TODAY)));
    await shot(page, '04-records.png');
    await page.reload();
    await page.waitForSelector('[data-testid="hero"]');
    await waitText(page, '[data-testid="home-title"]', '预计今天开始');
    assert.equal(await page.exists('form[data-form="onboarding"]'), false);
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('首次引导逾期场景 3：首页已推迟 11 天，预测说明列出被忽略情况', { timeout: 45000 }, async () => {
  const page = await openFresh();
  try {
    const start = addDays(TODAY, -39);
    await completeOnboarding(page, { start });
    await waitText(page, '[data-testid="home-title"]', '预计已推迟 11 天');
    assert.equal(await page.text('[data-testid="home-subtitle"]'), '原预计开始区间：' + formatMonthDay(addDays(start, 28)) + '；记录后会重新计算');
    assert.equal(await page.text('[data-testid="hero-chip"]'), '周期第 ' + ((39 % 28) + 1) + ' 天');
    assert.ok((await page.text('.facts')).includes('还有 17 天'));
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('进行中经期剩余预计日随设置与手动结束更新', { timeout: 60000 }, async () => {
  const page = await openFresh();
  try {
    const start = addDays(TODAY, -4);
    const tomorrow = addDays(TODAY, 1);
    await pickDate(page, '[data-testid="onboarding-start"]', start);
    await page.click('[data-testid="onboarding-period-inc"]');
    await waitText(page, '#onboarding-period', '6');
    await page.click('[data-testid="onboarding-submit"]');
    await page.waitForSelector('[data-testid="hero"]');
    await waitText(page, '[data-testid="home-title"]', '经期第 5 天');
    await waitIncludes(page, '[data-testid="home-subtitle"]', '预计结束 ' + formatMonthDay(tomorrow));

    await selectCalendarDay(page, tomorrow);
    await waitText(page, '[data-testid="day-detail"] .day-status', '预计经期');
    assert.equal(await page.call((selector) => document.querySelector(selector).classList.contains('predicted-period'), '[data-testid="day-' + tomorrow + '"]'), true);
    await waitIncludes(page, '[data-testid="day-detail"]', '本次经期预计持续到 ' + formatMonthDay(tomorrow));
    await waitIncludes(page, '[data-testid="day-detail"]', '按设置的经期天数估算');
    await shot(page, '10-ongoing-predicted.png');

    await goTab(page, 'settings');
    assert.equal(await page.text('#setting-period'), '6');
    await page.click('[data-testid="setting-period-dec"]');
    await waitText(page, '#setting-period', '5');
    await sleep(250);
    await goTab(page, 'home');
    await waitText(page, '[data-testid="home-title"]', '经期第 5 天');
    await waitIncludes(page, '[data-testid="home-subtitle"]', '预计结束 ' + formatMonthDay(TODAY));
    await selectCalendarDay(page, tomorrow);
    await waitText(page, '[data-testid="day-detail"] .day-status', '无标记');
    await waitIncludes(page, '[data-testid="day-detail"]', '没有预测标记');

    await goTab(page, 'settings');
    await page.click('[data-testid="setting-period-inc"]');
    await waitText(page, '#setting-period', '6');
    await sleep(250);
    await goTab(page, 'home');
    await waitIncludes(page, '[data-testid="home-subtitle"]', '预计结束 ' + formatMonthDay(tomorrow));
    await selectCalendarDay(page, tomorrow);
    await waitText(page, '[data-testid="day-detail"] .day-status', '预计经期');

    await page.click('[data-testid="primary-action"]');
    await waitText(page, '[data-testid="home-title"]', '本次经期已结束');
    await waitIncludes(page, '[data-testid="home-subtitle"]', formatMonthDay(start));
    await selectCalendarDay(page, tomorrow);
    await waitText(page, '[data-testid="day-detail"] .day-status', '无标记');
    assert.equal(await page.call((selector) => document.querySelector(selector).classList.contains('predicted-period'), '[data-testid="day-' + tomorrow + '"]'), false);
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('开始/结束/5 秒撤销与刷新后持久化', { timeout: 45000 }, async () => {
  const page = await openFresh();
  try {
    await skipOnboarding(page);
    await waitText(page, '[data-testid="home-title"]', '记录你的第一次经期');
    await page.click('[data-testid="primary-action"]');
    await waitText(page, '[data-testid="home-title"]', '经期第 1 天');
    await waitIncludes(page, '[data-testid="toast"]', '已记录：今天开始');
    await page.click('[data-testid="toast-action"]');
    await waitText(page, '[data-testid="home-title"]', '记录你的第一次经期');
    await waitText(page, '[data-testid="toast"]', '已撤销');
    await page.click('[data-testid="primary-action"]');
    await waitText(page, '[data-testid="home-title"]', '经期第 1 天');
    await page.click('[data-testid="primary-action"]');
    await waitText(page, '[data-testid="home-title"]', '本次经期已结束');
    await waitIncludes(page, '[data-testid="toast"]', '已记录：经期结束');
    await page.click('[data-testid="toast-action"]');
    await waitText(page, '[data-testid="home-title"]', '经期第 1 天');
    await page.click('[data-testid="primary-action"]');
    await waitText(page, '[data-testid="home-title"]', '本次经期已结束');
    await sleep(350);
    await page.reload();
    await page.waitForSelector('[data-testid="hero"]');
    await waitText(page, '[data-testid="home-title"]', '本次经期已结束');
    assert.equal(await page.exists('[data-testid="primary-action"]'), false);
    assert.equal(await page.text('[data-testid="secondary-action"]'), '编辑本次经期');
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('进行中超过 10 天：结束时先选结束日，默认今天且不显示医学警告', { timeout: 45000 }, async () => {
  const page = await openFresh();
  try {
    await skipOnboarding(page);
    const start = addDays(TODAY, -12);
    await page.click('[data-testid="secondary-action"]');
    await page.waitForSelector('[data-testid="record-form"]');
    await pickDate(page, '[data-testid="record-start"]', start);
    await page.click('[data-testid="record-ongoing"]');
    assert.equal(await inputChecked(page, '[data-testid="record-ongoing"]'), true);
    await page.click('[data-testid="record-save"]');
    await waitNoText(page, '[data-testid="record-form"]');
    await waitText(page, '[data-testid="home-title"]', '经期第 13 天');
    await page.click('[data-testid="primary-action"]');
    await page.waitForSelector('[data-testid="end-period-date"]');
    assert.equal(await dateValue(page, '[data-testid="end-period-date"]'), TODAY);
    assert.equal(await page.call(() => document.querySelector('[data-testid="end-period-date"]').dataset.min), start);
    assert.equal(await page.call(() => document.querySelector('[data-testid="end-period-date"]').dataset.max), TODAY);
    assert.equal((await page.text('.sheet')).includes('疾病'), false);
    await shot(page, '05-end-date-sheet.png');
    await page.click('[data-testid="end-period-save"]');
    await waitNoText(page, '[data-testid="end-period-date"]');
    await waitText(page, '[data-testid="home-title"]', '本次经期已结束');
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('日历补记、重叠与倒序错误、删除确认与空状态', { timeout: 45000 }, async () => {
  const page = await openFresh();
  try {
    await skipOnboarding(page);
    const parts = dateParts(TODAY);
    const target = parts.day > 1 ? formatDateParts(parts.year, parts.month, parts.day - 1) : TODAY;
    await page.click('[data-testid="day-' + target + '"]');
    await page.waitForSelector('[data-testid="day-detail"]');
    assert.equal(await page.exists('[data-testid="day-add"]'), true);
    await shot(page, '08-day-detail.png');
    await page.click('[data-testid="day-add"]');
    await page.waitForSelector('[data-testid="record-form"]');
    assert.equal(await dateValue(page, '[data-testid="record-start"]'), target);
    assert.notEqual(await dateValue(page, '[data-testid="record-end"]'), '');
    assert.equal(await page.call(() => Array.from(document.querySelectorAll('[data-testid="record-form"] .date-input-wrap')).every((el) => !el.classList.contains('is-empty'))), true);
    await pickDate(page, '[data-testid="record-end"]', target);
    await page.click('[data-testid="record-save"]');
    await waitNoText(page, '[data-testid="record-form"]');
    await page.waitForSelector('[data-testid="day-edit"]');
    await goTab(page, 'records');
    assert.equal(await page.count('[data-testid="record-item"]'), 1);
    assert.ok((await page.text('[data-testid="record-item"]')).includes(formatRecordRange(target, target, TODAY)));
    await goTab(page, 'home');
    await page.click('[data-testid="secondary-action"]');
    await page.waitForSelector('[data-testid="record-form"]');
    await pickDate(page, '[data-testid="record-start"]', target);
    await pickDate(page, '[data-testid="record-end"]', target);
    await page.click('[data-testid="record-save"]');
    await waitIncludes(page, '[data-testid="record-form"] [data-form-error]', '重叠');
    await page.click('[data-testid="sheet-close"]');
    await waitNoText(page, '[data-testid="record-form"]');
    await page.click('[data-testid="secondary-action"]');
    await page.waitForSelector('[data-testid="record-form"]');
    await pickDate(page, '[data-testid="record-start"]', target);
    const previousDay = addDays(target, -1);
    await page.click('[data-testid="record-end"]');
    await page.waitForSelector('#date-picker-title');
    await navigatePickerTo(page, target);
    const targetParts = dateParts(target);
    const previousParts = dateParts(previousDay);
    if (previousParts.year === targetParts.year && previousParts.month === targetParts.month) {
      assert.equal(await page.call((selector) => document.querySelector(selector).getAttribute('aria-disabled'), '[data-testid="picker-day-' + previousDay + '"]'), 'true', '开始日之前的日期应在自绘日期面板中禁用');
    } else {
      const before = await pickerMonth(page);
      await page.swipe('[data-picker-stage]', 'right');
      await sleep(200);
      assert.equal(await pickerMonth(page), before, '不能滑动到开始日之前的月份');
    }
    await pressEscapeAndWaitClosed(page, '#date-picker-title');
    await page.press('Escape');
    await waitNoText(page, '[data-testid="record-form"]');
    await page.waitForSelector('[data-testid="day-delete"]');
    await page.click('[data-testid="day-delete"]');
    await page.waitForSelector('#confirm-delete-title');
    await page.click('[data-testid="confirm-cancel"]');
    await waitNoText(page, '#confirm-delete-title');
    assert.equal(await page.exists('[data-testid="day-edit"]'), true);
    await page.click('[data-testid="day-delete"]');
    await page.waitForSelector('#confirm-delete-title');
    await page.click('[data-testid="confirm-ok"]');
    await waitNoText(page, '#confirm-delete-title');
    await waitText(page, '[data-testid="toast"]', '已删除这次经期记录');
    await waitUntil(async () => (await page.exists('[data-testid="day-add"]')) && !(await page.exists('[data-testid="day-edit"]')), 3000, '日期详情回到可补记状态');
    await goTab(page, 'records');
    await page.waitForSelector('[data-testid="records-empty"]');
    assert.equal(await page.count('[data-testid="record-item"]'), 0);
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('新增更晚记录自动结束前一条，非最新记录禁用尚未结束', { timeout: 45000 }, async () => {
  const page = await openFresh();
  try {
    await skipOnboarding(page);
    await page.click('[data-testid="secondary-action"]');
    await page.waitForSelector('[data-testid="record-form"]');
    await pickDate(page, '[data-testid="record-start"]', addDays(TODAY, -3));
    await page.click('[data-testid="record-ongoing"]');
    await page.click('[data-testid="record-save"]');
    await waitNoText(page, '[data-testid="record-form"]');
    await waitText(page, '[data-testid="home-title"]', '经期第 4 天');
    await page.click('[data-testid="secondary-action"]');
    await page.waitForSelector('[data-testid="record-form"]');
    await page.click('[data-testid="record-ongoing"]');
    await page.click('[data-testid="record-save"]');
    await waitNoText(page, '[data-testid="record-form"]');
    await waitIncludes(page, '[data-testid="toast"]', '已将上一次经期的结束日更新为 ' + formatMonthDay(addDays(TODAY, -1)));
    await goTab(page, 'records');
    assert.equal(await page.count('[data-testid="record-item"]'), 2);
    const cards = await page.call(() => Array.from(document.querySelectorAll('[data-testid="record-item"]')).map((el) => el.textContent.replace(/\s+/g, ' ').trim()));
    assert.ok(cards[0].includes('进行中') && cards[0].includes('持续 1 天'), '最新记录应进行中且持续 1 天：' + cards[0]);
    assert.ok(cards[1].includes('持续 3 天'), '被自动结束的记录应持续 3 天：' + cards[1]);
    await page.call(() => document.querySelectorAll('[data-testid="record-item"]')[1].click());
    await page.waitForSelector('[data-testid="record-form"]');
    assert.equal(await inputDisabled(page, '[data-testid="record-ongoing"]'), true);
    assert.ok((await page.text('#record-ongoing-hint')).includes('这不是最近一次经期，请填写结束日期'));
    await page.press('Escape');
    await waitNoText(page, '[data-testid="record-form"]');
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('设置即时保存、数字步进键盘操作与排卵/易孕期开关持久化', { timeout: 45000 }, async () => {
  const page = await openFresh();
  try {
    const start = addDays(TODAY, -10);
    await completeOnboarding(page, { start });
    await waitText(page, '[data-testid="home-title"]', '易孕期（估算）');
    assert.equal(await page.count('.facts .fact'), 3);
    assert.ok((await page.text('.legend')).includes('易孕期'));
    await goTab(page, 'settings');
    await shot(page, '09-settings.png');
    assert.equal(await page.count('button, form, input[type="date"], input[type="number"], input[type="checkbox"]'), 0, '设置页不应包含原生按钮、表单、数字输入或复选框');
    assert.equal(await page.count('input'), 1, '设置页只应保留隐藏的文件导入输入');
    assert.equal(await page.call(() => document.querySelector('input').id), 'import-file');
    assert.equal(await page.text('[data-testid="install-status"]'), '当前在浏览器中打开');
    assert.equal(await inputChecked(page, '#setting-fertility'), true);
    await page.click('#setting-fertility');
    await waitUntil(async () => (await inputChecked(page, '#setting-fertility')) === false, 2000, '关闭易孕期开关');
    await sleep(220);
    await goTab(page, 'home');
    await waitUntil(async () => (await page.count('.facts .fact')) === 1, 3000, '关闭后只剩下次经期事实');
    assert.equal((await page.text('.legend')).includes('易孕期'), false);
    assert.equal((await page.text('.legend')).includes('排卵日'), false);
    await page.reload();
    await page.waitForSelector('[data-testid="hero"]');
    await waitUntil(async () => (await page.count('.facts .fact')) === 1, 3000, '刷新后开关状态仍保存');
    await goTab(page, 'settings');
    assert.equal(await inputChecked(page, '#setting-fertility'), false);
    assert.equal(await page.text('#setting-cycle'), '28');
    await page.click('[data-testid="setting-cycle-inc"]');
    await waitText(page, '#setting-cycle', '29');
    await sleep(250);
    await page.click('[data-testid="setting-cycle-inc"]');
    await waitText(page, '#setting-cycle', '30');
    await page.focus('#setting-cycle');
    await page.press('ArrowUp');
    await waitText(page, '#setting-cycle', '31');
    await page.press('ArrowDown');
    await waitText(page, '#setting-cycle', '30');
    assert.equal(await page.call(() => document.querySelector('#setting-cycle').getAttribute('aria-valuenow')), '30');
    await sleep(300);
    await page.reload();
    await page.waitForSelector('[data-testid="hero"]');
    await goTab(page, 'settings');
    assert.equal(await page.text('#setting-cycle'), '30');
    assert.equal(await inputChecked(page, '#setting-fertility'), false);
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('导出、清空、导入恢复与非法备份整体拒绝', { timeout: 60000 }, async () => {
  const page = await openFresh();
  try {
    const start = addDays(TODAY, -28);
    await completeOnboarding(page, { start });
    await waitText(page, '[data-testid="home-title"]', '预计今天开始');
    const downloadDir = join(outDir, 'downloads-' + Date.now());
    mkdirSync(downloadDir, { recursive: true });
    await page.setDownloadPath(downloadDir);
    await goTab(page, 'settings');
    await page.click('[data-testid="export-backup"]');
    const backupName = 'yueji-backup-' + compactDate(TODAY) + '.json';
    const backupPath = join(downloadDir, backupName);
    await waitUntil(() => existsSync(backupPath), 6000, '下载备份文件');
    const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
    assert.equal(backup.app, 'yueji');
    assert.equal(backup.schema, 1);
    assert.equal(backup.data.periods.length, 1);
    assert.deepEqual(backup.data.settings, { cycleLength: 28, periodLength: 5, showFertility: true });
    await page.click('[data-testid="clear-all"]');
    await page.waitForSelector('#confirm-clear-title');
    await page.click('[data-testid="confirm-cancel"]');
    await waitNoText(page, '#confirm-clear-title');
    await page.click('[data-testid="clear-all"]');
    await page.waitForSelector('#confirm-clear-title');
    await page.click('[data-testid="confirm-ok"]');
    await page.waitForSelector('[data-testid="onboarding-submit"]');
    assert.equal(await page.exists('.tabbar'), false);
    assert.equal(await page.exists('[data-testid="hero"]'), false);
    await skipOnboarding(page);
    await goTab(page, 'settings');
    await page.uploadFile('#import-file', backupPath);
    await page.waitForSelector('#confirm-import-title');
    assert.ok((await page.text('#confirm-import-title')).includes('导入备份'));
    assert.ok((await page.text('.sheet-sub')).includes('当前全部 1 条记录'));
    await shot(page, '06-import-confirm.png');
    await page.click('[data-testid="confirm-ok"]');
    await waitNoText(page, '#confirm-import-title');
    await waitText(page, '[data-testid="toast"]', '导入成功');
    await goTab(page, 'home');
    await waitText(page, '[data-testid="home-title"]', '预计今天开始');
    await goTab(page, 'records');
    assert.equal(await page.count('[data-testid="record-item"]'), 1);
    const badPath = join(outDir, 'bad-import.json');
    writeFileSync(badPath, '{"app":"yueji", schema: 1, data: ', 'utf8');
    const futurePath = join(outDir, 'future-import.json');
    writeFileSync(futurePath, JSON.stringify({
      app: 'yueji', schema: 1, exportedAt: new Date().toISOString(),
      data: {
        settings: { cycleLength: 28, periodLength: 5, showFertility: true },
        periods: [{ id: 'x', start: addDays(TODAY, 1), end: null }],
      },
    }), 'utf8');
    await goTab(page, 'settings');
    await page.uploadFile('#import-file', badPath);
    await page.waitForSelector('#message-sheet-title');
    assert.ok((await page.text('.sheet')).includes('这不是有效的备份文件'));
    await page.press('Escape');
    await waitNoText(page, '#message-sheet-title');
    await page.uploadFile('#import-file', futurePath);
    await page.waitForSelector('#message-sheet-title');
    assert.ok((await page.text('.sheet')).includes('不能晚于今天'));
    await page.press('Escape');
    await waitNoText(page, '#message-sheet-title');
    await goTab(page, 'records');
    assert.equal(await page.count('[data-testid="record-item"]'), 1);
    await assertCleanPage(page);
  } finally { await page.close(); }
});

test('离线缓存就绪、断网刷新、离线新增并在再次刷新后保留', { timeout: 60000 }, async () => {
  const page = await openFresh();
  try {
    await skipOnboarding(page);
    await goTab(page, 'settings');
    await waitText(page, '[data-testid="offline-setting"]', '离线缓存：已就绪', 15000);
    await page.waitFor('navigator.serviceWorker.controller !== null', { timeout: 8000, label: 'Service Worker 接管页面' });
    await goTab(page, 'home');
    assert.equal(await page.exists('[data-testid="offline-pill"]'), false);
    await page.setOffline(true);
    await page.waitForSelector('[data-testid="offline-pill"]');
    await waitText(page, '[data-testid="offline-pill"]', '当前离线 · 照常记录');
    await page.reload();
    await page.waitForSelector('[data-testid="hero"]');
    await waitText(page, '[data-testid="home-title"]', '记录你的第一次经期');
    await waitText(page, '[data-testid="offline-pill"]', '当前离线 · 照常记录', 10000);
    await page.click('[data-testid="primary-action"]');
    await waitText(page, '[data-testid="home-title"]', '经期第 1 天');
    await page.reload();
    await page.waitForSelector('[data-testid="hero"]');
    await waitText(page, '[data-testid="home-title"]', '经期第 1 天', 10000);
    await waitText(page, '[data-testid="offline-pill"]', '当前离线 · 照常记录', 10000);
    await shot(page, '07-home-offline.png');
    await page.setOffline(false);
    await waitUntil(async () => !(await page.exists('[data-testid="offline-pill"]')), 4000, '恢复联网后首页隐藏离线标签');
    assert.deepEqual(page.thirdPartyRequests(origin), []);
    assert.deepEqual(page.pageErrors, []);
  } finally { await page.close(); }
});

test('iOS 安装提示、主屏幕状态、弹层焦点恢复与触控尺寸', { timeout: 60000 }, async () => {
  const page = await openFresh();
  try {
    await skipOnboarding(page);
    assert.equal(await page.exists('[data-testid="install-banner"]'), true);
    await page.focus('[data-testid="secondary-action"]');
    await page.click('[data-testid="secondary-action"]');
    await page.waitForSelector('[data-testid="record-form"]');
    assert.equal(await page.text('[role="dialog"] .sheet-title'), '补记经期');
    assert.equal(await page.evaluate('document.activeElement.id'), 'record-start');
    assert.equal(await page.call(() => document.querySelector('[role="dialog"]').getAttribute('aria-modal')), 'true');
    await page.press('Escape');
    await waitNoText(page, '[data-testid="record-form"]');
    assert.equal(await page.evaluate('document.activeElement.dataset.testid'), 'secondary-action');
    await page.click('[data-testid="install-dismiss"]');
    await waitNoText(page, '[data-testid="install-banner"]');
    await page.reload();
    await page.waitForSelector('[data-testid="hero"]');
    assert.equal(await page.exists('[data-testid="install-banner"]'), false);
    await goTab(page, 'settings');
    assert.equal(await page.text('[data-testid="install-status"]'), '当前在浏览器中打开');

    async function collectTargets() {
      return page.call(() => Array.from(document.querySelectorAll('[role="button"], [role="switch"], [role="spinbutton"], [tabindex="0"], a[href], input:not([type="hidden"]), select, textarea'))
        .filter((el) => {
          if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
          if (el.classList.contains('skip-link') || el.classList.contains('import-input') || el.classList.contains('visually-hidden') || el.closest('.visually-hidden')) return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        })
        .map((el) => ({ tag: el.tagName, text: (el.getAttribute('aria-label') || el.textContent || el.name || '').replace(/\s+/g, ' ').trim().slice(0, 32), width: Math.round(el.getBoundingClientRect().width), height: Math.round(el.getBoundingClientRect().height) })));
    }
    for (const [tab, title] of [['home', '记录你的第一次经期'], ['records', '记录'], ['settings', '设置']]) {
      await goTab(page, tab);
      if (tab === 'home') await waitText(page, '[data-testid="home-title"]', title);
      const targets = await collectTargets();
      const tooSmall = targets.filter((item) => item.width < 44 || item.height < 44);
      assert.deepEqual(tooSmall, [], tab + ' 存在小于 44px 的可点元素');
    }
    await assertCleanPage(page);
  } finally { await page.close(); }

  const standalone = await openFresh({ initScripts: ["Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get() { return true; } });"] });
  try {
    await skipOnboarding(standalone);
    await waitText(standalone, '[data-testid="home-title"]', '记录你的第一次经期');
    assert.equal(await standalone.exists('[data-testid="install-banner"]'), false);
    await goTab(standalone, 'settings');
    assert.equal(await standalone.text('[data-testid="install-status"]'), '已在主屏幕 App 中运行');
    await assertCleanPage(standalone);
  } finally { await standalone.close(); }
});

process.on('exit', () => {
  if (existsSync(join(outDir, 'fixtures'))) { /* 输出目录保留供复核 */ }
});

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function findChrome() {
  const candidates = [
    process.env.YUEJI_CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) || null;
}

async function waitForLaunch(profileDir, child) {
  const portFile = join(profileDir, 'DevToolsActivePort');
  const started = Date.now();
  while (Date.now() - started < 15000) {
    if (child.exitCode !== null) throw new Error('Chrome 提前退出：' + child.exitCode);
    if (existsSync(portFile)) {
      const text = readFileSync(portFile, 'utf8').trim();
      if (text) {
        const port = Number(text.split('\n')[0]);
        if (Number.isInteger(port) && port > 0) return port;
      }
    }
    await sleep(80);
  }
  throw new Error('等待 Chrome 调试端口超时');
}

class CdpConnection {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message || 'CDP 命令失败'));
        else pending.resolve(message.result);
        return;
      }
      for (const listener of [...this.listeners]) {
        try { listener(message); } catch { /* 监听器错误不影响连接 */ }
      }
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }
  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  waitForEvent(method, predicate, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(listener);
        reject(new Error('等待页面事件超时：' + method));
      }, timeoutMs);
      const listener = (message) => {
        if (message.method === method && (!predicate || predicate(message))) {
          clearTimeout(timer);
          this.listeners.delete(listener);
          resolve(message.params);
        }
      };
      this.listeners.add(listener);
    });
  }
}

class CdpPage {
  constructor(connection, targetId, sessionId, browserContextId, viewport, userAgent) {
    this.connection = connection;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.browserContextId = browserContextId;
    this.viewport = viewport;
    this.userAgent = userAgent;
    this.requests = [];
    this.requestUrls = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.failedRequests = [];
  }

  send(method, params = {}) {
    return this.connection.send(method, params, this.sessionId);
  }

  browserSend(method, params = {}) {
    return this.connection.send(method, params);
  }

  async init(options = {}) {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Log.enable');
    await this.send('Network.enable');
    await this.send('DOM.enable');
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: this.viewport.width,
      height: this.viewport.height,
      deviceScaleFactor: this.viewport.dpr,
      mobile: this.viewport.mobile,
    });
    if (this.viewport.mobile) {
      await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    }
    if (this.userAgent) {
      await this.send('Emulation.setUserAgentOverride', { userAgent: this.userAgent, platform: this.viewport.mobile ? 'iPhone' : 'Win32' });
    }
    this.connection.on((message) => {
      if (message.sessionId !== this.sessionId) return;
      if (message.method === 'Network.requestWillBeSent') {
        const request = message.params.request;
        this.requestUrls.set(message.params.requestId, request.url);
        this.requests.push({ url: request.url, method: request.method, type: message.params.type });
      } else if (message.method === 'Network.loadingFailed') {
        this.failedRequests.push({ url: this.requestUrls.get(message.params.requestId) || '', errorText: message.params.errorText });
      } else if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails;
        this.pageErrors.push((details.exception && details.exception.description) || details.text || '页面异常');
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        const text = message.params.args.map((arg) => arg.value !== undefined ? String(arg.value) : (arg.description || '')).join(' ');
        this.consoleErrors.push(text);
      } else if (message.method === 'Log.entryAdded' && message.params.entry && message.params.entry.level === 'error') {
        this.consoleErrors.push(message.params.entry.text || '');
      }
    });
    if (options.initScripts && options.initScripts.length) {
      for (const source of options.initScripts) {
        await this.send('Page.addScriptToEvaluateOnNewDocument', { source });
      }
    }
  }

  async evaluate(expression, options = {}) {
    const response = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: options.awaitPromise !== false,
      returnByValue: options.returnByValue !== false,
      userGesture: options.userGesture !== false,
    });
    if (response.exceptionDetails) {
      const details = response.exceptionDetails;
      throw new Error('页面脚本错误：' + ((details.exception && details.exception.description) || details.text || '未知错误'));
    }
    return response.result ? response.result.value : undefined;
  }

  call(fn, ...args) {
    return this.evaluate('(' + fn.toString() + ').apply(null, ' + JSON.stringify(args) + ')');
  }

  async waitFor(expression, options = {}) {
    const timeout = options.timeout ?? 5000;
    const started = Date.now();
    let lastError = null;
    while (Date.now() - started < timeout) {
      try {
        const value = await this.evaluate(expression);
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(options.interval ?? 70);
    }
    const label = options.label || expression.slice(0, 120);
    throw new Error('等待超时：' + label + (lastError ? '（' + lastError.message + '）' : ''));
  }

  waitForSelector(selector, options = {}) {
    const expression = '(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return false; ' + (options.visible ? 'if (el.getClientRects().length === 0) return false;' : '') + ' return true; })()';
    return this.waitFor(expression, { ...options, label: '选择器 ' + selector });
  }

  async navigate(url) {
    const loaded = this.connection.waitForEvent('Page.loadEventFired', (message) => message.sessionId === this.sessionId, 20000);
    const response = await this.send('Page.navigate', { url });
    if (response.errorText) throw new Error('打开页面失败：' + response.errorText);
    await loaded;
    await this.waitFor('document.readyState === "complete"', { timeout: 8000 });
  }

  async reload() {
    const loaded = this.connection.waitForEvent('Page.loadEventFired', (message) => message.sessionId === this.sessionId, 20000);
    await this.send('Page.reload', { ignoreCache: false });
    await loaded;
    await this.waitFor('document.readyState === "complete"', { timeout: 8000 });
  }

  async click(selector, options = {}) {
    await this.waitForSelector(selector, { timeout: options.timeout ?? 4000, visible: options.visible !== false });
    return this.call((targetSelector) => {
      const el = document.querySelector(targetSelector);
      if (!el) throw new Error('点击目标不存在：' + targetSelector);
      if (el.getAttribute('aria-disabled') === 'true') throw new Error('点击目标已禁用：' + targetSelector);
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'nearest' });
      el.click();
      return true;
    }, selector);
  }

  async text(selector) {
    return this.call((targetSelector) => {
      const el = document.querySelector(targetSelector);
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    }, selector);
  }

  async exists(selector) {
    return this.call((targetSelector) => Boolean(document.querySelector(targetSelector)), selector);
  }

  async count(selector) {
    return this.call((targetSelector) => document.querySelectorAll(targetSelector).length, selector);
  }

  async value(selector) {
    return this.call((targetSelector) => {
      const el = document.querySelector(targetSelector);
      return el ? el.value : null;
    }, selector);
  }

  async setValue(selector, value) {
    await this.waitForSelector(selector);
    return this.call((targetSelector, nextValue) => {
      const el = document.querySelector(targetSelector);
      if (!el) throw new Error('输入目标不存在：' + targetSelector);
      if (el.disabled) throw new Error('输入目标已禁用：' + targetSelector);
      const prototype = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
      setter.call(el, String(nextValue));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value;
    }, selector, value);
  }

  async focus(selector) {
    return this.call((targetSelector) => {
      const el = document.querySelector(targetSelector);
      if (!el) throw new Error('焦点目标不存在：' + targetSelector);
      el.focus();
      return true;
    }, selector);
  }

  async press(key) {
    const codes = {
      Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
      Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 },
      Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 },
      ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38 },
      ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 },
      ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37 },
      ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 },
    };
    const info = codes[key];
    if (!info) throw new Error('未支持的按键：' + key);
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...info });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...info });
  }

  async swipe(selector, direction, options = {}) {
    if (direction !== 'left' && direction !== 'right') throw new Error('滑动方向仅支持 left 或 right');
    const rect = await this.call((target) => {
      const el = document.querySelector(target);
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const box = el.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, height: box.height };
    }, selector);
    if (!rect) throw new Error('滑动目标不存在：' + selector);
    const distance = Math.min(options.distance ?? Math.min(rect.width * 0.45, 160), rect.width - 8);
    const centerX = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const startX = direction === 'left' ? centerX + distance / 2 : centerX - distance / 2;
    const endX = direction === 'left' ? centerX - distance / 2 : centerX + distance / 2;
    const steps = options.steps ?? 8;
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y, id: 1 }] });
    for (let index = 1; index <= steps; index += 1) {
      await sleep(options.stepDelay ?? 12);
      await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: startX + (endX - startX) * (index / steps), y, id: 1 }] });
    }
    await sleep(12);
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(options.settle ?? 120);
  }

  async uploadFile(selector, filePath) {
    await this.waitForSelector(selector);
    const response = await this.send('Runtime.evaluate', {
      expression: 'document.querySelector(' + JSON.stringify(selector) + ')',
      returnByValue: false,
    });
    const objectId = response.result && response.result.objectId;
    if (!objectId) throw new Error('上传目标不存在：' + selector);
    await this.send('DOM.setFileInputFiles', { files: [filePath], objectId });
  }

  async setOffline(offline) {
    await this.send('Network.emulateNetworkConditions', {
      offline: Boolean(offline),
      latency: 0,
      downloadThroughput: offline ? 0 : -1,
      uploadThroughput: offline ? 0 : -1,
    });
    await this.waitFor('navigator.onLine === ' + (offline ? 'false' : 'true'), { timeout: 4000, label: '在线状态切换' });
  }

  async setDownloadPath(directory) {
    await this.browserSend('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: directory,
      eventsEnabled: true,
      browserContextId: this.browserContextId,
    });
  }

  async screenshot(filePath, options = {}) {
    let clip;
    if (options.fullPage) {
      const metrics = await this.send('Page.getLayoutMetrics');
      const size = metrics.cssContentSize || metrics.contentSize;
      const height = Math.ceil(size.height);
      await this.send('Emulation.setDeviceMetricsOverride', {
        width: this.viewport.width,
        height,
        deviceScaleFactor: this.viewport.dpr,
        mobile: this.viewport.mobile,
      });
      clip = { x: 0, y: 0, width: this.viewport.width, height, scale: 1 };
      await sleep(100);
    }
    const shot = await this.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: Boolean(options.fullPage),
      ...(clip ? { clip } : {}),
    });
    writeFileSync(filePath, Buffer.from(shot.data, 'base64'));
  }

  thirdPartyRequests(origin) {
    return this.requests.filter((item) => /^https?:/i.test(item.url) && new URL(item.url).origin !== origin);
  }

  httpRequests() {
    return this.requests.filter((item) => /^https?:/i.test(item.url));
  }

  async close() {
    try { await this.browserSend('Target.closeTarget', { targetId: this.targetId }); } catch { /* 忽略 */ }
    try { await this.browserSend('Target.disposeBrowserContext', { browserContextId: this.browserContextId }); } catch { /* 忽略 */ }
  }
}

export async function launchBrowser(options = {}) {
  const chromePath = options.chromePath || findChrome();
  if (!chromePath) throw new Error('未找到 Chrome。请设置环境变量 YUEJI_CHROME 指向 Chrome 或 Edge 的可执行文件。');
  const profileDir = mkdtempSync(join(tmpdir(), 'yueji-browser-'));
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--mute-audio', '--remote-debugging-port=0', '--user-data-dir=' + profileDir,
    '--window-size=1280,900', 'about:blank',
  ];
  const child = spawn(chromePath, args, { stdio: 'ignore' });
  let connection = null;
  try {
    const port = await waitForLaunch(profileDir, child);
    const version = await fetch('http://127.0.0.1:' + port + '/json/version').then((response) => response.json());
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('无法连接 Chrome 调试端口')), { once: true });
    });
    connection = new CdpConnection(ws);
    const pages = new Set();
    return {
      async newPage(pageOptions = {}) {
        const viewport = pageOptions.viewport || { width: 393, height: 852, dpr: 2, mobile: true };
        const { browserContextId } = await connection.send('Target.createBrowserContext', { disposeOnDetach: true });
        const { targetId } = await connection.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: true });
        const page = new CdpPage(connection, targetId, sessionId, browserContextId, viewport, pageOptions.userAgent || null);
        await page.init(pageOptions);
        pages.add(page);
        return page;
      },
      async close() {
        for (const page of pages) await page.close().catch(() => {});
        try { connection.ws.close(); } catch { /* 忽略 */ }
        await sleep(120);
        try { child.kill(); } catch { /* 忽略 */ }
        await sleep(160);
        try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* 忽略 */ }
      },
    };
  } catch (error) {
    if (connection) { try { connection.ws.close(); } catch { /* 忽略 */ } }
    try { child.kill(); } catch { /* 忽略 */ }
    await sleep(160);
    try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* 忽略 */ }
    throw error;
  }
}

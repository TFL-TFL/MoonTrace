import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_NAMES } from '../src/icons.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'src');
const distDir = join(root, 'dist');
const errors = [];
const notes = [];

function check(condition, message) {
  if (!condition) errors.push(message);
}
function read(file) {
  return readFileSync(file, 'utf8');
}
function walk(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}
function posix(file) {
  return relative(distDir, file).split(sep).join('/');
}
function urlFinder(text) {
  return text.match(/https?:\/\/[^\s"'<>)]+/g) || [];
}

const requiredFiles = [
  'index.html', 'app.js', 'views.js', 'storage.js', 'sheets.js', 'icons.js', 'styles.css',
  'sw.js', 'manifest.webmanifest', 'version.js', 'core/date.js', 'core/model.js', 'core/backup.js',
  'assets/lucide/LICENSE-lucide.txt', 'assets/lucide/calendar-heart.svg',
  'assets/icons/icon-180.png', 'assets/icons/icon-192.png', 'assets/icons/icon-512.png',
  'assets/icons/icon-maskable-192.png', 'assets/icons/icon-maskable-512.png',
];
for (const file of requiredFiles) check(existsSync(join(srcDir, file)), '缺少源码文件：src/' + file);
if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}

const html = read(join(srcDir, 'index.html'));
const cspParts = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self'",
  "connect-src 'self'", "manifest-src 'self'", "font-src 'self'", "object-src 'none'",
  "base-uri 'self'", "form-action 'self'",
];
for (const part of cspParts) check(html.includes(part), 'index.html 的 CSP 缺少：' + part);
check(html.includes('viewport-fit=cover'), 'index.html 缺少 viewport-fit=cover');
check(html.includes('apple-mobile-web-app-capable'), 'index.html 缺少 iOS PWA 标记');
check(html.includes('lang="zh-CN"'), 'index.html 缺少 zh-CN');
check(html.includes('href="./manifest.webmanifest"'), 'index.html 缺少 manifest 引用');
check(html.includes('href="./assets/icons/icon-180.png?v=2"'), 'index.html 缺少 180 图标引用');
for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
  check(/\bsrc\s*=/.test(match[1]), 'index.html 存在内联脚本');
}
for (const match of html.matchAll(/(?:href|src)="\.\/([^"#]+)"/g)) {
  const assetPath = match[1].split('?')[0];
  check(existsSync(join(srcDir, assetPath)), 'index.html 引用了不存在的资源：' + match[1]);
}

const manifest = JSON.parse(read(join(srcDir, 'manifest.webmanifest')));
check(manifest.name === '月迹' && manifest.short_name === '月迹', 'manifest 名称不是月迹');
check(manifest.display === 'standalone', 'manifest display 不是 standalone');
check(manifest.start_url === './' && manifest.scope === './', 'manifest start_url/scope 应为相对路径 ./');
check(Array.isArray(manifest.icons) && manifest.icons.length === 4, 'manifest 应包含 4 个图标');
check(manifest.icons.some((item) => item.purpose === 'maskable'), 'manifest 缺少 maskable 图标');
for (const icon of manifest.icons || []) {
  const file = join(srcDir, icon.src.replace(/^\.\//, '').replace(/\?.*$/, ''));
  check(existsSync(file), 'manifest 图标不存在：' + icon.src);
}

const allSourceFiles = walk(srcDir);
const sourceCodeFiles = allSourceFiles.filter((file) => ['.js', '.html', '.css', '.webmanifest'].includes(extname(file)));
for (const file of sourceCodeFiles) {
  const text = read(file);
  const badUrls = urlFinder(text).filter((url) => url !== 'http://www.w3.org/2000/svg');
  check(badUrls.length === 0, '源码包含外部 URL：' + relative(root, file) + ' → ' + badUrls.join(', '));
}
for (const file of allSourceFiles.filter((item) => item.endsWith('.js'))) {
  const text = read(file);
  check(!/localStorage|sessionStorage/.test(text), '源码不应使用 localStorage/sessionStorage：' + relative(root, file));
  check(!/Notification\.requestPermission|getUserMedia|geolocation\.getCurrentPosition|contacts\.select/.test(text), '源码不应请求权限：' + relative(root, file));
  for (const match of text.matchAll(/\bicon\(\s*'([a-z0-9-]+)'/g)) {
    check(ICON_NAMES.includes(match[1]), '使用了不存在的图标：' + match[1] + '（' + relative(root, file) + '）');
  }
  for (const match of text.matchAll(/(?:from|import\()\s*['"](\.\.?\/[^'"]+)['"]/g)) {
    const target = resolve(dirname(file), match[1]);
    check(existsSync(target), 'JS import 指向不存在的文件：' + match[1] + '（' + relative(root, file) + '）');
  }
}
for (const file of allSourceFiles.filter((item) => item.endsWith('.html'))) {
  const text = read(file);
  check(!/\sstyle\s*=/.test(text), 'HTML 不应使用内联 style（会被 CSP 拦截）：' + relative(root, file));
  check(!/\son[a-z]+\s*=/i.test(text), 'HTML 不应使用内联事件处理器：' + relative(root, file));
}
for (const file of allSourceFiles.filter((item) => item.endsWith('.js'))) {
  check(!/\sstyle\s*=/.test(read(file)), '源码不应写入内联 style 属性：' + relative(root, file));
}
check(read(join(srcDir, 'assets', 'lucide', 'LICENSE-lucide.txt')).includes('ISC License'), '缺少 Lucide ISC 许可');
for (const oldName of ['circle-help', 'triangle-alert', 'trash-2']) {
  check(!ICON_NAMES.includes(oldName), '仍在使用旧图标名：' + oldName);
}

let dateFieldCalls = 0;
let stepperCalls = 0;
let switchCount = 0;
const fileInputs = [];
const controlFiles = allSourceFiles.filter((item) => ['.js', '.html'].includes(extname(item)));
for (const file of controlFiles) {
  const text = read(file);
  const label = relative(root, file);
  const nativeTags = [...text.matchAll(/<\/?(button|form|dialog|select|textarea|details|label|fieldset|legend|option|optgroup|datalist)\b/gi)].map((match) => match[0]);
  check(nativeTags.length === 0, '除隐藏文件选择器外不应使用原生控件：' + label + ' → ' + nativeTags.join('、'));
  const dynamicControls = text.match(/createElement\(\s*['"](button|form|input|dialog|select|textarea|details|label|fieldset|legend|option|optgroup|datalist)['"]\s*\)/gi) || [];
  check(dynamicControls.length === 0, '不应通过脚本动态创建原生表单控件：' + label + ' → ' + dynamicControls.join('、'));
  const inputTags = text.match(/<input\b[^>]*>/gi) || [];
  for (const tag of inputTags) {
    if (/\btype="file"/i.test(tag) && /\baccept="application\/json,\.json"/i.test(tag) && /\bid="import-file"/i.test(tag)) fileInputs.push(label);
    else check(false, '除隐藏文件选择器外不应使用原生 <input>：' + label + ' → ' + tag);
  }
  dateFieldCalls += (text.match(/renderDateField\(\{/g) || []).length;
  stepperCalls += (text.match(/renderNumberStepper\(\{/g) || []).length;
  switchCount += (text.match(/role="switch"/g) || []).length;
}
check(fileInputs.length === 1, '必须保留且仅保留一个隐藏文件选择器 input#import-file（用于导入备份）');
check(dateFieldCalls === 4, '自绘日期字段应为 4 处（引导 1、结束日 1、记录开始/结束 2），实际 ' + dateFieldCalls + ' 处');
check(stepperCalls === 4, '自绘数字步进器应为 4 处（引导 2、设置 2），实际 ' + stepperCalls + ' 处');
check(switchCount >= 2, '自绘开关应至少 2 处（设置页与记录编辑）');

if (!existsSync(join(distDir, 'index.html'))) {
  console.error('dist 尚未构建，请先运行 npm run build。');
  process.exit(1);
}
const distFiles = walk(distDir);
const distRelative = distFiles.map(posix).sort();
const sw = read(join(distDir, 'sw.js'));
check(!sw.includes('__YUEJI_'), 'dist/sw.js 仍残留占位符，构建注入失败');
const cacheMatch = /const CACHE_NAME = "(yueji-[a-f0-9]+)";/.exec(sw);
const assetsMatch = /const PRECACHE_ASSETS = (\[.*?\]);/.exec(sw);
check(Boolean(cacheMatch), 'dist/sw.js 缺少内容哈希缓存名');
check(Boolean(assetsMatch), 'dist/sw.js 缺少预缓存清单');
if (cacheMatch && assetsMatch) {
  let precache = [];
  try { precache = JSON.parse(assetsMatch[1]); } catch { errors.push('dist/sw.js 预缓存清单不是合法 JSON'); }
  const expected = distRelative.filter((file) => file !== 'sw.js').sort();
  const actual = [...precache].sort();
  check(JSON.stringify(actual) === JSON.stringify(expected), '预缓存清单与 dist 文件不一致（可能遗漏或多余）');
  check(precache.includes('index.html') && precache.includes('app.js') && precache.includes('styles.css') && precache.includes('core/model.js'), '预缓存清单缺少关键应用文件');
  check(precache.includes('assets/lucide/LICENSE-lucide.txt'), '预缓存清单缺少图标许可');
  check(!precache.includes('sw.js'), '预缓存清单不应包含 sw.js');
  notes.push('构建 ' + expected.length + ' 个预缓存资源，缓存名 ' + cacheMatch[1]);
}
const distHtml = read(join(distDir, 'index.html'));
const distCss = read(join(distDir, 'styles.css'));
const distApp = read(join(distDir, 'app.js'));
const distSw = sw;
for (const [label, text] of [['index.html', distHtml], ['styles.css', distCss], ['app.js', distApp], ['sw.js', distSw]]) {
  const badUrls = urlFinder(text).filter((url) => url !== 'http://www.w3.org/2000/svg');
  check(badUrls.length === 0, '构建产物包含外部 URL：' + label + ' → ' + badUrls.join(', '));
}
check(distSw.includes("request.origin !== self.location.origin") || distSw.includes("url.origin !== self.location.origin"), 'Service Worker 缺少同源请求检查');
check(distSw.includes('cache.addAll'), 'Service Worker 未原子预缓存完整清单');
check(distSw.includes('YUEJI_CACHE_STATUS_RESULT'), 'Service Worker 缺少缓存就绪查询响应');
check(distCss.includes('--rose: #d4566f') && distCss.includes('--app-bg: #fffaf8'), '构建样式缺少参考风格配色');
check(distCss.includes('.cycle-track-svg') && distCss.includes('.tabbar'), '构建样式缺少周期条或底部导航');
for (const file of ['index.html', 'app.js', 'views.js', 'storage.js', 'sheets.js', 'icons.js', 'styles.css', 'sw.js', 'manifest.webmanifest']) {
  const stat = existsSync(join(distDir, file)) ? statSync(join(distDir, file)) : null;
  check(stat && stat.size > 0, '构建产物为空：' + file);
}
const pngSizes = {
  'icon-180.png': [180, 180], 'icon-192.png': [192, 192], 'icon-512.png': [512, 512],
  'icon-maskable-192.png': [192, 192], 'icon-maskable-512.png': [512, 512],
};
for (const [file, dims] of Object.entries(pngSizes)) {
  const filePath = join(distDir, 'assets', 'icons', file);
  if (!existsSync(filePath)) { errors.push('构建产物缺少图标：' + file); continue; }
  const buffer = readFileSync(filePath);
  check(buffer.toString('ascii', 1, 4) === 'PNG' && buffer.readUInt32BE(16) === dims[0] && buffer.readUInt32BE(20) === dims[1], '图标尺寸不符：' + file);
}
const pkgText = read(join(root, 'package.json'));
const pkg = JSON.parse(pkgText);
check(pkg.type === 'module', 'package.json type 应为 module');
check(pkg.scripts && pkg.scripts.check && pkg.scripts.test && pkg.scripts['test:e2e'], 'package.json 缺少 check/test/test:e2e 脚本');
check(pkg.scripts && pkg.scripts.start && pkg.scripts.build, 'package.json 缺少 start/build 脚本');

if (errors.length > 0) {
  console.error('静态检查失败（' + errors.length + ' 项）：');
  for (const error of errors) console.error(' - ' + error);
  process.exit(1);
}
console.log('静态检查通过：' + notes.join('；'));
console.log('检查项：CSP、外部请求、内联脚本/样式、权限 API、本地存储限制、图标名称与许可、manifest、PNG 尺寸、预缓存清单一致性、自绘控件约束（仅保留隐藏文件选择器）。');

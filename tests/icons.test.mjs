import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { ICON_NAMES, icon } from '../src/icons.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lucideDir = join(root, 'src', 'assets', 'lucide');
const iconDir = join(root, 'src', 'assets', 'icons');

const REQUIRED_ICONS = [
  'calendar-heart', 'house', 'calendar-days', 'notebook-text', 'settings', 'droplet',
  'circle-check', 'calendar-plus', 'pencil', 'trash', 'circle-question-mark', 'rotate-ccw',
  'calendar-clock', 'repeat', 'egg', 'sprout', 'chart-column', 'droplets', 'list-checks',
  'sliders-horizontal', 'download', 'upload', 'smartphone', 'share', 'wifi-off', 'shield-check',
  'info', 'triangle-exclamation-point', 'x', 'chevron-left', 'chevron-right',
];

function readRgbPng(file) {
  const buffer = readFileSync(file);
  let offset = 8;
  let width = 0;
  let height = 0;
  const chunks = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 2 || data[12] !== 0) throw new Error('不支持的 PNG 格式：' + file);
    } else if (type === 'IDAT') {
      chunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const bytesPerPixel = 3;
  const stride = width * bytesPerPixel;
  const pixels = Buffer.alloc(stride * height);
  let position = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[position++];
    for (let x = 0; x < stride; x += 1) {
      const value = raw[position++];
      const left = x >= bytesPerPixel ? pixels[y * stride + x - bytesPerPixel] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= bytesPerPixel ? pixels[(y - 1) * stride + x - bytesPerPixel] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const pa = Math.abs(estimate - left);
        const pb = Math.abs(estimate - up);
        const pc = Math.abs(estimate - upLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) {
        throw new Error('不支持的 PNG 过滤器：' + filter);
      }
      pixels[y * stride + x] = (value + predictor) & 255;
    }
  }
  return { width, height, pixels };
}

test('所有使用到的 Lucide 官方 1.96.0 图标文件都存在', () => {
  const official = readdirSync(lucideDir).filter((name) => name.endsWith('.svg')).sort();
  assert.deepEqual(official, [...REQUIRED_ICONS].sort().map((name) => name + '.svg'));
  assert.deepEqual([...ICON_NAMES].sort(), [...REQUIRED_ICONS].sort());
  for (const name of REQUIRED_ICONS) {
    assert.equal(existsSync(join(lucideDir, name + '.svg')), true, name);
    assert.equal(existsSync(join(lucideDir, name + '.svg')), true, name);
  }
});

test('内联图标逐字保留官方路径与 24×24 结构', () => {
  for (const name of REQUIRED_ICONS) {
    const source = readFileSync(join(lucideDir, name + '.svg'), 'utf8');
    assert.match(source, /viewBox="0 0 24 24"/, name);
    const normalized = source.trim().replace(/<svg\b[^>]*>/, '').replace(/<\/svg>$/, '').replace(/\s+/g, ' ').trim();
    const rendered = icon(name, { size: 24 });
    assert.match(rendered, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/, name);
    assert.ok(rendered.includes(normalized), name + ' 的官方图形内容被改动');
    assert.match(rendered, /aria-hidden="true" focusable="false"/);
  }
});

test('装饰图标可用，显式标签图标带 role 与 aria-label，未知图标报错', () => {
  const labelled = icon('droplet', { size: 18, label: '来月经了' });
  assert.match(labelled, /role="img" aria-label="来月经了"/);
  assert.match(labelled, /class="icon icon-droplet"/);
  assert.throws(() => icon('not-a-real-icon'), /未知图标/);
  const plain = icon('x', { size: 16 });
  assert.match(plain, /width="16" height="16"/);
});

test('ISC 与 Feather 衍生部分许可随图标一起分发', () => {
  const license = readFileSync(join(lucideDir, 'LICENSE-lucide.txt'), 'utf8');
  assert.match(license, /ISC License/);
  assert.match(license, /Copyright \(c\) 2026 Lucide Icons and Contributors/);
  assert.match(license, /Feather/);
  assert.match(license, /MIT License/);
  assert.match(license, /Permission to use, copy, modify/);
});

test('不使用已弃用或旧名图标', () => {
  const forbidden = ['circle-help', 'triangle-alert', 'trash-2'];
  const source = readFileSync(join(root, 'src', 'icons.js'), 'utf8');
  for (const name of forbidden) {
    assert.equal(REQUIRED_ICONS.includes(name), false, name);
    assert.equal(existsSync(join(lucideDir, name + '.svg')), false, name);
    assert.equal(source.includes('"' + name + '"'), false, name);
  }
});

test('PWA 图标齐全且 PNG 尺寸正确', () => {
  const expected = {
    'icon-180.png': [180, 180],
    'icon-192.png': [192, 192],
    'icon-512.png': [512, 512],
    'icon-maskable-192.png': [192, 192],
    'icon-maskable-512.png': [512, 512],
  };
  for (const [file, [width, height]] of Object.entries(expected)) {
    const buffer = readFileSync(join(iconDir, file));
    assert.equal(buffer.toString('ascii', 1, 4), 'PNG', file);
    assert.equal(buffer.readUInt32BE(16), width, file);
    assert.equal(buffer.readUInt32BE(20), height, file);
  }
  assert.equal(readFileSync(join(root, 'src', 'manifest.webmanifest'), 'utf8').includes('calendar-heart'), false);
});

test('各尺寸 PWA 图标都包含可见的心形日历图案，不是纯色底图', () => {
  const expected = ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png'];
  for (const file of expected) {
    const { width, height, pixels } = readRgbPng(join(iconDir, file));
    let lightPixels = 0;
    for (let index = 0; index < pixels.length; index += 3) {
      if (pixels[index] >= 235 && pixels[index + 1] >= 230 && pixels[index + 2] >= 225) lightPixels += 1;
    }
    const ratio = lightPixels / (width * height);
    assert.ok(ratio > 0.03, file + ' 缺少图标图案（亮色像素占比 ' + ratio.toFixed(4) + '）');
  }
});

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findChrome, launchBrowser, sleep } from './browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconDir = join(root, 'src', 'assets', 'lucide');
const outDir = join(root, 'src', 'assets', 'icons');
const sourceSvg = readFileSync(join(iconDir, 'calendar-heart.svg'), 'utf8').trim();
const chromePath = findChrome();

if (!chromePath) {
  console.error('未找到 Chrome。请设置 YUEJI_CHROME 后重新运行 npm run pwa-icons。');
  process.exit(1);
}

const palette = {
  from: '#d4566f',
  to: '#b23b55',
  glow: 'rgba(255, 244, 235, 0.24)',
  icon: '#fff9f4',
};

const variants = [
  { file: 'icon-180.png', size: 180, iconFraction: 0.62 },
  { file: 'icon-192.png', size: 192, iconFraction: 0.62 },
  { file: 'icon-512.png', size: 512, iconFraction: 0.62 },
  { file: 'icon-maskable-192.png', size: 192, iconFraction: 0.48 },
  { file: 'icon-maskable-512.png', size: 512, iconFraction: 0.48 },
];

function pngSize(file) {
  const buffer = readFileSync(file);
  if (buffer.toString('ascii', 1, 4) !== 'PNG') throw new Error('不是 PNG：' + file);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function buildHtml(size, iconFraction) {
  const iconSize = Math.round(size * iconFraction);
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8"><style>',
    'html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}',
    '.tile{width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 30% 22%, ' + palette.glow + ' 0, transparent 42%),linear-gradient(145deg,' + palette.from + ',' + palette.to + ');color:' + palette.icon + '}',
    '.tile svg{width:' + iconSize + 'px;height:' + iconSize + 'px;display:block}',
    '</style></head><body><div class="tile">' + sourceSvg + '</div></body></html>',
  ].join('');
}

const workDir = mkdtempSync(join(tmpdir(), 'yueji-pwa-icons-'));
const browser = await launchBrowser({ chromePath });
try {
  for (const variant of variants) {
    const htmlPath = join(workDir, 'icon.html');
    const outputPath = join(outDir, variant.file);
    writeFileSync(htmlPath, buildHtml(variant.size, variant.iconFraction), 'utf8');
    const page = await browser.newPage({ viewport: { width: variant.size, height: variant.size, dpr: 1, mobile: false } });
    try {
      await page.navigate(pathToFileURL(htmlPath).href);
      await sleep(80);
      await page.screenshot(outputPath);
    } finally {
      await page.close();
    }
    const actual = pngSize(outputPath);
    if (actual.width !== variant.size || actual.height !== variant.size) {
      throw new Error(variant.file + ' 尺寸不符：' + actual.width + '×' + actual.height);
    }
    console.log('已生成 ' + variant.file + '（' + actual.width + '×' + actual.height + '）');
  }
} finally {
  await browser.close().catch(() => {});
  rmSync(workDir, { recursive: true, force: true });
}

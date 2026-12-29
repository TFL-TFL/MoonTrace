import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconDir = join(root, 'src', 'assets', 'lucide');
const outDir = join(root, 'src', 'assets', 'icons');
const sourceSvg = readFileSync(join(iconDir, 'calendar-heart.svg'), 'utf8').trim();
const chrome = process.env.YUEJI_CHROME || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
] .map((item) => item.trim()).find((item) => existsSync(item));

if (!chrome) {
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
try {
  for (const variant of variants) {
    const htmlPath = join(workDir, 'icon.html');
    const outputPath = join(outDir, variant.file);
    writeFileSync(htmlPath, buildHtml(variant.size, variant.iconFraction), 'utf8');
    const result = spawnSync(chrome, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--disable-extensions',
      '--force-device-scale-factor=1',
      '--window-size=' + variant.size + ',' + variant.size,
      '--user-data-dir=' + join(workDir, 'profile'),
      '--screenshot=' + outputPath,
      pathToFileURL(htmlPath).href,
    ], { encoding: 'utf8' });
    if (result.status !== 0) {
      throw new Error('Chrome 渲染失败：' + (result.stderr || '未知错误'));
    }
    const actual = pngSize(outputPath);
    if (actual.width !== variant.size || actual.height !== variant.size) {
      throw new Error(variant.file + ' 尺寸不符：' + actual.width + '×' + actual.height);
    }
    console.log('已生成 ' + variant.file + '（' + actual.width + '×' + actual.height + '）');
  }
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'src');
const distDir = join(root, 'dist');

function walk(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
cpSync(srcDir, distDir, { recursive: true });

const assets = walk(distDir)
  .map((file) => relative(distDir, file).split(sep).join('/'))
  .filter((file) => file !== 'sw.js')
  .sort((left, right) => {
    if (left === 'index.html') return -1;
    if (right === 'index.html') return 1;
    return left.localeCompare(right);
  });

const template = readFileSync(join(srcDir, 'sw.js'), 'utf8');
const cacheToken = '__YUEJI_CACHE_NAME__';
const assetsToken = '__YUEJI_PRECACHE_ASSETS__';
if (!template.includes(cacheToken) || !template.includes(assetsToken)) {
  throw new Error('src/sw.js 缺少缓存注入占位符');
}
if (assets.some((asset) => /['\r\n]/.test(asset))) {
  throw new Error('预缓存资源路径包含非法字符');
}

const hash = createHash('sha256');
for (const asset of assets) {
  hash.update(asset);
  hash.update('\0');
  hash.update(readFileSync(join(distDir, asset)));
  hash.update('\0');
}
hash.update(template);
const cacheName = 'yueji-' + hash.digest('hex').slice(0, 16);
const sw = template
  .replaceAll("'" + cacheToken + "'", JSON.stringify(cacheName))
  .replaceAll(assetsToken, JSON.stringify(assets));
writeFileSync(join(distDir, 'sw.js'), sw, 'utf8');

console.log('构建完成：' + assets.length + ' 个预缓存资源 → dist/');
console.log('缓存版本：' + cacheName);

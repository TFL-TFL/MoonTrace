import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconDir = join(root, 'src', 'assets', 'lucide');
const output = join(root, 'src', 'icons.js');

const files = readdirSync(iconDir)
  .filter((name) => name.endsWith('.svg'))
  .sort((a, b) => a.localeCompare(b, 'en'));

const bodies = [];
for (const file of files) {
  const name = file.slice(0, -4);
  const source = readFileSync(join(iconDir, file), 'utf8');
  const match = /^<svg\b[^>]*>([\s\S]*?)<\/svg>\s*$/i.exec(source);
  if (!match) throw new Error('无法解析官方 SVG: ' + file);
  if (!/viewBox="0 0 24 24"/.test(source)) throw new Error('非 24×24 图标: ' + file);
  bodies.push('  ' + JSON.stringify(name) + ': ' + JSON.stringify(match[1].trim().replace(/\n\s*/g, ' ')) + ',');
}

const content = [
  '// 自动生成：scripts/generate-icons.mjs；请勿手工修改。',
  '// 图标来自 lucide-icons/lucide 官方 tag 1.96.0，ISC License，详见 assets/lucide/LICENSE-lucide.txt。',
  'const ICON_BODIES = Object.freeze({',
  ...bodies,
  '});',
  '',
  'export const ICON_NAMES = Object.freeze(Object.keys(ICON_BODIES));',
  '',
  'function escapeAttribute(value) {',
  '  return String(value).replace(/&/g, \'&amp;\').replace(/</g, \'&lt;\').replace(/>/g, \'&gt;\').replace(/\"/g, \'&quot;\');',
  '}',
  '',
  'export function icon(name, options = {}) {',
  '  const body = ICON_BODIES[name];',
  '  if (!body) throw new Error(\'未知图标：\' + name);',
  '  const { size = 20, className = \'\', label = \'\' } = options;',
  '  const dimension = Number.isFinite(size) ? size : 20;',
  '  const classes = [\'icon\', \'icon-\' + name, className].filter(Boolean).join(\' \');',
  '  if (label) {',
  '    return \'<svg xmlns="http://www.w3.org/2000/svg" width="\' + dimension + \'" height="\' + dimension + \'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="\' + escapeAttribute(classes) + \'" role="img" aria-label="\' + escapeAttribute(label) + \'">\' + body + \'</svg>\';',
  '  }',
  '  return \'<svg xmlns="http://www.w3.org/2000/svg" width="\' + dimension + \'" height="\' + dimension + \'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="\' + escapeAttribute(classes) + \'" aria-hidden="true" focusable="false">\' + body + \'</svg>\';',
  '}',
  ''
].join('\n');
writeFileSync(output, content + '\n', 'utf8');
console.log('已生成 ' + files.length + ' 个官方图标 → src/icons.js');

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'src');
const shell = fs.readFileSync(path.join(src, 'shell.html'), 'utf8');
const css = fs.readFileSync(path.join(src, 'styles.css'), 'utf8');
const jsFiles = fs.readdirSync(src)
  .filter((name) => /^\d{2}-.*\.js$/.test(name))
  .sort();
const js = jsFiles.map((name) => {
  const file = path.join(src, name);
  return `\n/* ---------- ${name} ---------- */\n` + fs.readFileSync(file, 'utf8');
}).join('\n');
const bundle = `(() => {\n'use strict';\n${js}\n})();\n`;
const safeJs = bundle.replace(/<\/script/gi, '<\\/script');
let html = shell.replace('/*__INLINE_CSS__*/', () => css);
html = html.replace('/*__INLINE_JS__*/', () => safeJs);
if (html.includes('/*__INLINE_CSS__*/') || html.includes('/*__INLINE_JS__*/')) {
  throw new Error('inline markers were not replaced');
}

// 注入「返回大厅」入口（辩论页由大厅进入，提供回大厅的按钮）
const backCss = `\n.hall-back{display:inline-flex;align-items:center;gap:4px;margin-right:10px;padding:4px 12px;border:1px solid rgba(78,55,29,.33);border-radius:999px;background:rgba(255,252,242,.6);color:#4b3a28;font-family:var(--sans);font-size:13px;font-weight:600;text-decoration:none;white-space:nowrap;}\n.hall-back:hover{background:#fff9ea;border-color:#b58a46;}\n`;
html = html.replace('</style>', () => backCss + '</style>');
html = html.replace(
  '<header class="site-header" id="siteHeader">',
  '<header class="site-header" id="siteHeader">\n      <a href="/" class="hall-back" aria-label="返回斗蛐蛐大厅">← 大厅</a>'
);

const outDir = path.join(root, 'public');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'debate.html'), html, 'utf8');
fs.mkdirSync(path.join(root, '.build'), { recursive: true });
fs.writeFileSync(path.join(root, '.build', 'app.bundle.js'), bundle, 'utf8');
console.log(`Built public/debate.html: ${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KB, ${jsFiles.length} JS files`);
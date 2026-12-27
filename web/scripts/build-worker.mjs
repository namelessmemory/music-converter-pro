/**
 * 网页版 Cloudflare Worker 单文件打包脚本
 *
 * 读取 web/public/ 下的 5 个静态资源并内联到 web/dist/worker.js，
 * 以便快速语法校验与单文件部署（线上也可配合 Workers Static Assets 直接托管）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..');
const publicDir = path.join(webRoot, 'public');
const srcWorkerPath = path.join(webRoot, 'src', 'worker.js');
const distDir = path.join(webRoot, 'dist');
const distWorkerPath = path.join(distDir, 'worker.js');

const assets = [
  ['indexHtml', 'index.html'],
  ['kgmJs', 'kgm.js'],
  ['decryptJs', 'decrypt.js'],
  ['ffmpegWorkerJs', 'ffmpeg-worker.js'],
  ['appJs', 'app.js'],
];

const constLines = assets.map(([varName, fileName]) => {
  const content = fs.readFileSync(path.join(publicDir, fileName), 'utf8');
  return `const ${varName} = ${JSON.stringify(content)};`;
});

let workerSrc = fs.readFileSync(srcWorkerPath, 'utf8');
workerSrc = workerSrc.replace(/^import\s+\w+\s+from\s+'\.\/assets\/[^']+';\r?\n/gm, '');

const bundled = `${constLines.join('\n')}\n\n${workerSrc}`;

fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(distWorkerPath, bundled, 'utf8');

const stat = fs.statSync(distWorkerPath);
console.log(`Built ${distWorkerPath} (${(stat.size / 1024).toFixed(1)} KB)`);

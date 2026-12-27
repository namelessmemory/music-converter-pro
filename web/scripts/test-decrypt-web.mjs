/**
 * 网页版纯 JS 解密模块回归测试脚本
 *
 * 使用 Node.js 直接加载浏览器端 web/public/decrypt.js 与 web/public/kgm.js，
 * 校验其解密结果与 tests/fixtures/ 样本及桌面版实现字节级完全一致。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const fixturesDir = path.join(repoRoot, 'tests', 'fixtures');
const umDataDir = path.join(fixturesDir, 'um-src', 'testdata');

const webDecrypt = require(path.join(repoRoot, 'web', 'public', 'decrypt.js'));
const webKgm = require(path.join(repoRoot, 'web', 'public', 'kgm.js'));
const origKgm = require(path.join(repoRoot, 'app', 'MusicConverter_Pro', 'kgm.js'));

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// 1. QMC family fixture parity
const qmcCases = [
  { name: 'qmc0_static', ext: '.qmc0' },
  { name: 'mflac_map', ext: '.mflac' },
  { name: 'mflac_rc4', ext: '.mflac' },
  { name: 'mflac0_rc4', ext: '.mflac0' },
];

for (const c of qmcCases) {
  const raw = fs.readFileSync(path.join(umDataDir, `${c.name}_raw.bin`));
  let suffix = Buffer.alloc(0);
  try {
    suffix = fs.readFileSync(path.join(umDataDir, `${c.name}_suffix.bin`));
  } catch {}
  const input = new Uint8Array(Buffer.concat([raw, suffix]));
  const target = new Uint8Array(fs.readFileSync(path.join(umDataDir, `${c.name}_target.bin`)));
  const out = webDecrypt.decryptEncrypted(c.ext, input);
  assert.ok(out, `${c.name}: expected non-null output`);
  assert.ok(bytesEqual(out.data, target), `${c.name}: output mismatch (got ${out.data.length}, want ${target.length})`);
  console.log(`PASS ${c.name} ext=${out.ext} bytes=${out.data.length}`);
}

// 2. test.ncm / test.uc / test.qmc0 vs test-tone.wav
const wavTarget = new Uint8Array(fs.readFileSync(path.join(fixturesDir, 'test-tone.wav')));

for (const name of ['test.ncm', 'test.uc', 'test.qmc0']) {
  const ext = path.extname(name).toLowerCase();
  const input = new Uint8Array(fs.readFileSync(path.join(fixturesDir, name)));
  const out = webDecrypt.decryptEncrypted(ext, input);
  assert.ok(out, `${name}: expected non-null output`);
  assert.equal(out.ext, 'wav', `${name}: expected ext=wav, got ${out.ext}`);
  assert.ok(bytesEqual(out.data, wavTarget), `${name}: decoded wav mismatch`);
  console.log(`PASS ${name} ext=${out.ext} bytes=${out.data.length}`);
}

// 3. KGM & VPR parity between web/public/kgm.js and app/MusicConverter_Pro/kgm.js
function buildSynthetic(magicHeader, payloadLen) {
  const headerLen = 0x3c;
  const buf = Buffer.alloc(headerLen + payloadLen);
  Buffer.from(magicHeader).copy(buf, 0);
  buf.writeUInt32LE(headerLen, 0x10);
  for (let i = 0; i < 16; i++) buf[0x1c + i] = (i * 13 + 7) & 0xff;
  for (let i = 0; i < payloadLen; i++) buf[headerLen + i] = (i * 37 + 19) & 0xff;
  return buf;
}

for (const [label, header] of [['kgm', origKgm.KGM_HEADER], ['vpr', origKgm.VPR_HEADER]]) {
  const synth = buildSynthetic(header, 4096);
  const origOut = origKgm.decryptBuffer(synth);
  const webOut = webKgm.decryptBuffer(new Uint8Array(synth));
  assert.ok(bytesEqual(new Uint8Array(origOut), webOut), `${label}: decryptBuffer mismatch`);
  assert.equal(webKgm.inferFormat(webOut), origKgm.inferFormat(origOut), `${label}: inferFormat mismatch`);
  console.log(`PASS ${label} parity bytes=${webOut.length} format=${webKgm.inferFormat(webOut)}`);
}

// 4. Verify inferFormat headers
const headers = [
  ['mp3-id3', new Uint8Array([0x49, 0x44, 0x33, 0x03]), 'mp3'],
  ['flac', new Uint8Array([0x66, 0x4c, 0x61, 0x43]), 'flac'],
  ['ogg', new Uint8Array([0x4f, 0x67, 0x67, 0x53]), 'ogg'],
  ['wav', new Uint8Array([0x52, 0x49, 0x46, 0x46]), 'wav'],
  ['m4a', new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]), 'm4a'],
];
for (const [name, sample, expected] of headers) {
  assert.equal(webKgm.inferFormat(sample), expected, `kgm.inferFormat(${name})`);
  assert.equal(webDecrypt.sniffExt(sample), expected, `decrypt.sniffExt(${name})`);
}
console.log('PASS all inferFormat/sniffExt checks');
console.log('ALL WEB DECRYPT PARITY TESTS PASSED');

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { QmcStaticCipher } = require('../app/MusicConverter_Pro/decrypt.js');

const tmpDir = path.join(__dirname, 'fixtures');
const audio = fs.readFileSync(path.join(tmpDir, 'test-tone.wav'));

// UC
const uc = Buffer.from(audio);
for (let i = 0; i < uc.length; i++) uc[i] ^= 0xa3;
fs.writeFileSync(path.join(tmpDir, 'test.uc'), uc);

// QMC0 static
const qmc = Buffer.from(audio);
new QmcStaticCipher().decrypt(qmc, 0);
fs.writeFileSync(path.join(tmpDir, 'test.qmc0'), qmc);

// NCM
const CORE_KEY = Buffer.from('687a4852416d736f356b496e62617857', 'hex');
const META_KEY = Buffer.from('2331346C6A6B5F215C5D2630553C2728', 'hex');
const MAGIC = Buffer.from([0x43, 0x54, 0x45, 0x4e, 0x46, 0x44, 0x41, 0x4d]);
function aesEncrypt(data, key) {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

const keyData = Buffer.alloc(17);
for (let i = 0; i < 17; i++) keyData[i] = i + 1;
const cipherKey = aesEncrypt(Buffer.concat([Buffer.alloc(17), keyData]), CORE_KEY);
for (let i = 0; i < cipherKey.length; i++) cipherKey[i] ^= 0x64;

const metaText = 'music:{"musicName":"test","artist":[["t"]],"album":"a","format":"wav"}';
const cipherMeta = Buffer.from(aesEncrypt(Buffer.from(metaText, 'utf8'), META_KEY).toString('base64'), 'utf8');
const prefix = Buffer.from('163 key(Don\'t modify):', 'utf8');
const meta = Buffer.concat([prefix, cipherMeta]);
for (let i = 0; i < meta.length; i++) meta[i] ^= 0x63;

const box = new Uint8Array(256);
for (let i = 0; i < 256; i++) box[i] = i;
let j = 0;
for (let i = 0; i < 256; i++) {
  j = (box[i] + j + keyData[i % keyData.length]) & 0xff;
  const tmp = box[i];
  box[i] = box[j];
  box[j] = tmp;
}
const keyBox = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const i2 = (i + 1) & 0xff;
  const si = box[i2];
  const sj = box[(i2 + si) & 0xff];
  keyBox[i] = box[(si + sj) & 0xff];
}
const encAudio = Buffer.from(audio);
for (let i = 0; i < encAudio.length; i++) encAudio[i] ^= keyBox[i & 0xff];

const lenBuf = (value) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value, 0);
  return b;
};
const ncm = Buffer.concat([
  MAGIC,
  Buffer.alloc(2),
  lenBuf(cipherKey.length),
  cipherKey,
  lenBuf(meta.length),
  meta,
  Buffer.alloc(5),
  Buffer.alloc(4),
  Buffer.alloc(4),
  encAudio,
]);
fs.writeFileSync(path.join(tmpDir, 'test.ncm'), ncm);

console.log('ENCRYPTED TEST FILES DONE');

const fs = require('node:fs');
const path = require('node:path');
const { decryptEncrypted } = require('../app/MusicConverter_Pro/decrypt.js');

const dataDir = path.join(__dirname, 'fixtures', 'um-src', 'testdata');
const cases = [
  { name: 'qmc0_static', ext: '.qmc0' },
  { name: 'mflac_map', ext: '.mflac' },
  { name: 'mflac_rc4', ext: '.mflac' },
  { name: 'mflac0_rc4', ext: '.mflac0' },
];

for (const c of cases) {
  const raw = fs.readFileSync(path.join(dataDir, `${c.name}_raw.bin`));
  let suffix = Buffer.alloc(0);
  try {
    suffix = fs.readFileSync(path.join(dataDir, `${c.name}_suffix.bin`));
  } catch {}
  const input = Buffer.concat([raw, suffix]);
  const target = fs.readFileSync(path.join(dataDir, `${c.name}_target.bin`));
  const out = decryptEncrypted(c.ext, input);
  console.log(c.name + ' ext=' + out.ext + ' match=' + out.data.equals(target));
  if (!out.data.equals(target)) process.exitCode = 1;
}

const ucInput = Buffer.from([0xa3, 0x42, 0xa3]);
const ucOut = decryptEncrypted('.uc', ucInput);
console.log('uc xor ok=' + (ucOut.data[0] === 0 && ucOut.data[1] === 0xe1 && ucOut.data[2] === 0));
if (ucOut.data[0] !== 0 || ucOut.data[1] !== 0xe1 || ucOut.data[2] !== 0) process.exitCode = 1;

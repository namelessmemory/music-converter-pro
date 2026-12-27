/**
 * 网易云（NCM / UC）与 QQ 音乐（QMC 家族）桌面版解密模块（Node.js CommonJS）
 *
 * 使用 Node.js 内置 node:crypto 执行 AES-128-ECB 解密；
 * 对应的纯浏览器版（内置纯 JS AES-128-ECB）见 web/public/decrypt.js。
 */
const crypto = require('node:crypto');

/** 根据解密后字节流文件头魔数嗅探真实容器扩展名 */
function sniffExt(data) {
  if (data.length >= 3 && data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33) return 'mp3';
  if (data.length >= 4 && data[0] === 0x66 && data[1] === 0x4c && data[2] === 0x61 && data[3] === 0x43) return 'flac';
  if (data.length >= 4 && data[0] === 0x4f && data[1] === 0x67 && data[2] === 0x67 && data[3] === 0x53) return 'ogg';
  if (data.length >= 8 && data[4] === 0x66 && data[5] === 0x74 && data[6] === 0x79 && data[7] === 0x70) return 'm4a';
  if (data.length >= 4 && data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46) return 'wav';
  if (
    data.length >= 16 &&
    data[0] === 0x30 && data[1] === 0x26 && data[2] === 0xb2 && data[3] === 0x75 &&
    data[4] === 0x8e && data[5] === 0x66 && data[6] === 0xcf && data[7] === 0x11
  ) return 'wma';
  if (data.length >= 2 && data[0] === 0xff && (data[1] & 0xe0) === 0xe0) return 'mp3';
  return 'mp3';
}

/** AES-128-ECB 解密辅助（用于 NCM 密钥段与元数据段） */
function aesDecrypt(data, key) {
  const decipher = crypto.createDecipheriv('aes-128-ecb', key, null);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/** 解密网易云 NCM：校验魔数 -> CORE_KEY 解出 keyBox -> 跳过元数据与封面 -> 异或还原音频 */
function decryptNcm(buf) {
  const MAGIC = Buffer.from([0x43, 0x54, 0x45, 0x4e, 0x46, 0x44, 0x41, 0x4d]);
  if (buf.length < 10 || !buf.subarray(0, 8).equals(MAGIC)) {
    throw new Error('不是有效的 NCM 文件');
  }

  const CORE_KEY = Buffer.from('687a4852416d736f356b496e62617857', 'hex');
  const META_KEY = Buffer.from('2331346C6A6B5F215C5D2630553C2728', 'hex');

  let offset = 10;
  const keyLen = buf.readUInt32LE(offset);
  offset += 4;
  const cipherKey = Buffer.alloc(keyLen);
  for (let i = 0; i < keyLen; i++) cipherKey[i] = buf[offset + i] ^ 0x64;
  offset += keyLen;
  const keyPlain = aesDecrypt(cipherKey, CORE_KEY).subarray(17);

  const box = new Uint8Array(256);
  for (let i = 0; i < 256; i++) box[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (box[i] + j + keyPlain[i % keyPlain.length]) & 0xff;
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

  let format = '';
  const metaLen = buf.readUInt32LE(offset);
  offset += 4;
  if (metaLen > 0) {
    const cipherMeta = Buffer.alloc(metaLen);
    for (let i = 0; i < metaLen; i++) cipherMeta[i] = buf[offset + i] ^ 0x63;
    offset += metaLen;
    try {
      const metaBase64 = cipherMeta.subarray(22).toString('utf8');
      const metaPlain = aesDecrypt(Buffer.from(metaBase64, 'base64'), META_KEY).toString('utf8');
      const labelIndex = metaPlain.indexOf(':');
      const metaJson = metaPlain.slice(labelIndex + 1);
      const parsed = JSON.parse(metaJson);
      const meta = parsed.mainMusic || parsed;
      format = meta.format || '';
    } catch {}
  }

  const jump = buf.readUInt32LE(offset + 5) + 13;
  offset += jump;
  const audio = Buffer.from(buf.subarray(offset));
  for (let i = 0; i < audio.length; i++) audio[i] ^= keyBox[i & 0xff];
  const ext = sniffExt(audio) || format || 'mp3';
  return { data: audio, ext };
}

/** 解密网易云 UC / UC! 缓存：全文件逐字节异或 0xA3 */
function decryptUc(buf) {
  const data = Buffer.from(buf);
  for (let i = 0; i < data.length; i++) data[i] ^= 0xa3;
  return { data, ext: sniffExt(data) };
}

/** QQ 音乐 EncV2 密钥使用的 32 轮标准 TEA 分组解密器 */
class TeaCipher {
  constructor(key) {
    if (key.length !== 16) throw new Error('incorrect key size');
    const view = new DataView(key.buffer, key.byteOffset, key.length);
    this.k0 = view.getUint32(0, false);
    this.k1 = view.getUint32(4, false);
    this.k2 = view.getUint32(8, false);
    this.k3 = view.getUint32(12, false);
    this.rounds = 32;
  }

  decrypt(dst, src) {
    let v0 = src.getUint32(0, false);
    let v1 = src.getUint32(4, false);
    let sum = 0x9e3779b9 * this.rounds / 2;
    for (let i = 0; i < this.rounds / 2; i++) {
      v1 -= ((v0 << 4) + this.k2) ^ (v0 + sum) ^ ((v0 >>> 5) + this.k3);
      v0 -= ((v1 << 4) + this.k0) ^ (v1 + sum) ^ ((v1 >>> 5) + this.k1);
      sum -= 0x9e3779b9;
    }
    dst.setUint32(0, v0, false);
    dst.setUint32(4, v1, false);
  }
}

const mixKey1 = Buffer.from([0x33, 0x38, 0x36, 0x5a, 0x4a, 0x59, 0x21, 0x40, 0x23, 0x2a, 0x24, 0x25, 0x5e, 0x26, 0x29, 0x28]);
const mixKey2 = Buffer.from([0x2a, 0x2a, 0x23, 0x21, 0x28, 0x23, 0x24, 0x25, 0x26, 0x5e, 0x61, 0x31, 0x63, 0x5a, 0x2c, 0x54]);

/** 腾讯定制 CBC-like TEA 解密（处理随机填充与尾部 7 字节零校验） */
function decryptTencentTea(inBuf, key) {
  if (inBuf.length % 8 !== 0) throw new Error('inBuf size not a multiple of the block size');
  if (inBuf.length < 16) throw new Error('inBuf size too small');

  const tea = new TeaCipher(key);
  const tmpBuf = Buffer.alloc(8);
  const tmpView = new DataView(tmpBuf.buffer, tmpBuf.byteOffset, 8);
  tea.decrypt(tmpView, new DataView(inBuf.buffer, inBuf.byteOffset, 8));

  const nPadLen = tmpBuf[0] & 0x7;
  const outLen = inBuf.length - 1 - nPadLen - 2 - 7;
  const outBuf = Buffer.alloc(outLen);

  let ivPrev = Buffer.alloc(8);
  let ivCur = Buffer.from(inBuf.subarray(0, 8));
  let inBufPos = 8;
  let tmpIdx = 1 + nPadLen;

  const cryptBlock = () => {
    ivPrev = ivCur;
    ivCur = Buffer.from(inBuf.subarray(inBufPos, inBufPos + 8));
    for (let j = 0; j < 8; j++) tmpBuf[j] ^= ivCur[j];
    tea.decrypt(tmpView, tmpView);
    inBufPos += 8;
    tmpIdx = 0;
  };

  for (let i = 1; i <= 2; ) {
    if (tmpIdx < 8) {
      tmpIdx++;
      i++;
    } else {
      cryptBlock();
    }
  }

  let outPos = 0;
  while (outPos < outLen) {
    if (tmpIdx < 8) {
      outBuf[outPos] = tmpBuf[tmpIdx] ^ ivPrev[tmpIdx];
      outPos++;
      tmpIdx++;
    } else {
      cryptBlock();
    }
  }

  for (let i = 1; i <= 7; i++) {
    if (tmpBuf[tmpIdx] !== ivPrev[tmpIdx]) throw new Error('zero check failed');
  }
  return outBuf;
}

function simpleMakeKey(salt, length) {
  const keyBuf = [];
  for (let i = 0; i < length; i++) {
    const tmp = Math.tan(salt + i * 0.1);
    keyBuf[i] = 0xff & (Math.abs(tmp) * 100.0);
  }
  return keyBuf;
}

/** 解密 QQ 音乐 EncV2 前缀的双重 TEA 密钥 */
function decryptV2Key(key) {
  if (key.length < 18 || key.subarray(0, 18).toString('utf8') !== 'QQMusic EncV2,Key:') return key;
  let out = decryptTencentTea(key.subarray(18), mixKey1);
  out = decryptTencentTea(out, mixKey2);
  const decoded = Buffer.from(out.toString('utf8'), 'base64');
  if (decoded.length < 16) throw new Error('EncV2 key decode failed');
  return decoded;
}

/** 由文件尾原始 Base64 密钥派生最终的 Map / RC4 密钥 */
function qmcDeriveKey(raw) {
  const textDec = new TextDecoder();
  let rawDec = Buffer.from(textDec.decode(raw), 'base64');
  if (rawDec.length < 16) throw new Error('key length is too short');
  rawDec = decryptV2Key(rawDec);

  const simpleKey = simpleMakeKey(106, 8);
  const teaKey = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    teaKey[i << 1] = simpleKey[i];
    teaKey[(i << 1) + 1] = rawDec[i];
  }
  const sub = decryptTencentTea(rawDec.subarray(8), teaKey);
  rawDec.set(sub, 8);
  return Buffer.from(rawDec.subarray(0, 8 + sub.length));
}

// QMC 静态版本（无尾部动态密钥）使用的 256 字节密码表
const STATIC_CIPHER_BOX = Buffer.from([
  0x77, 0x48, 0x32, 0x73, 0xde, 0xf2, 0xc0, 0xc8,
  0x95, 0xec, 0x30, 0xb2, 0x51, 0xc3, 0xe1, 0xa0,
  0x9e, 0xe6, 0x9d, 0xcf, 0xfa, 0x7f, 0x14, 0xd1,
  0xce, 0xb8, 0xdc, 0xc3, 0x4a, 0x67, 0x93, 0xd6,
  0x28, 0xc2, 0x91, 0x70, 0xca, 0x8d, 0xa2, 0xa4,
  0xf0, 0x08, 0x61, 0x90, 0x7e, 0x6f, 0xa2, 0xe0,
  0xeb, 0xae, 0x3e, 0xb6, 0x67, 0xc7, 0x92, 0xf4,
  0x91, 0xb5, 0xf6, 0x6c, 0x5e, 0x84, 0x40, 0xf7,
  0xf3, 0x1b, 0x02, 0x7f, 0xd5, 0xab, 0x41, 0x89,
  0x28, 0xf4, 0x25, 0xcc, 0x52, 0x11, 0xad, 0x43,
  0x68, 0xa6, 0x41, 0x8b, 0x84, 0xb5, 0xff, 0x2c,
  0x92, 0x4a, 0x26, 0xd8, 0x47, 0x6a, 0x7c, 0x95,
  0x61, 0xcc, 0xe6, 0xcb, 0xbb, 0x3f, 0x47, 0x58,
  0x89, 0x75, 0xc3, 0x75, 0xa1, 0xd9, 0xaf, 0xcc,
  0x08, 0x73, 0x17, 0xdc, 0xaa, 0x9a, 0xa2, 0x16,
  0x41, 0xd8, 0xa2, 0x06, 0xc6, 0x8b, 0xfc, 0x66,
  0x34, 0x9f, 0xcf, 0x18, 0x23, 0xa0, 0x0a, 0x74,
  0xe7, 0x2b, 0x27, 0x70, 0x92, 0xe9, 0xaf, 0x37,
  0xe6, 0x8c, 0xa7, 0xbc, 0x62, 0x65, 0x9c, 0xc2,
  0x08, 0xc9, 0x88, 0xb3, 0xf3, 0x43, 0xac, 0x74,
  0x2c, 0x0f, 0xd4, 0xaf, 0xa1, 0xc3, 0x01, 0x64,
  0x95, 0x4e, 0x48, 0x9f, 0xf4, 0x35, 0x78, 0x95,
  0x7a, 0x39, 0xd6, 0x6a, 0xa0, 0x6d, 0x40, 0xe8,
  0x4f, 0xa8, 0xef, 0x11, 0x1d, 0xf3, 0x1b, 0x3f,
  0x3f, 0x07, 0xdd, 0x6f, 0x5b, 0x19, 0x30, 0x19,
  0xfb, 0xef, 0x0e, 0x37, 0xf0, 0x0e, 0xcd, 0x16,
  0x49, 0xfe, 0x53, 0x47, 0x13, 0x1a, 0xbd, 0xa4,
  0xf1, 0x40, 0x19, 0x60, 0x0e, 0xed, 0x68, 0x09,
  0x06, 0x5f, 0x4d, 0xcf, 0x3d, 0x1a, 0xfe, 0x20,
  0x77, 0xe4, 0xd9, 0xda, 0xf9, 0xa4, 0x2b, 0x76,
  0x1c, 0x71, 0xdb, 0x00, 0xbc, 0xfd, 0x0c, 0x6c,
  0xa5, 0x47, 0xf7, 0xf6, 0x00, 0x79, 0x4a, 0x11,
]);

/** QMC 静态密码器（老版本 qmc0 / qmc3 等） */
class QmcStaticCipher {
  getMask(offset) {
    if (offset > 0x7fff) offset %= 0x7fff;
    return STATIC_CIPHER_BOX[(offset * offset + 27) & 0xff];
  }

  decrypt(buf, offset) {
    for (let i = 0; i < buf.length; i++) buf[i] ^= this.getMask(offset + i);
  }
}

/** QMC Map 密码器（派生密钥 <= 300 字节） */
class QmcMapCipher {
  constructor(key) {
    if (key.length === 0) throw new Error('invalid key size');
    this.key = key;
    this.n = key.length;
  }

  static rotate(value, bits) {
    const rotate = (bits + 4) % 8;
    const left = value << rotate;
    const right = value >> rotate;
    return (left | right) & 0xff;
  }

  getMask(offset) {
    if (offset > 0x7fff) offset %= 0x7fff;
    const idx = (offset * offset + 71214) % this.n;
    return QmcMapCipher.rotate(this.key[idx], idx & 0x7);
  }

  decrypt(buf, offset) {
    for (let i = 0; i < buf.length; i++) buf[i] ^= this.getMask(offset + i);
  }
}

/** QMC 分段 RC4 密码器（派生密钥 > 300 字节，每 5120 字节一段） */
class QmcRC4Cipher {
  constructor(key) {
    if (key.length === 0) throw new Error('invalid key size');
    this.key = key;
    this.N = key.length;
    this.S = new Uint8Array(this.N);
    for (let i = 0; i < this.N; i++) this.S[i] = i & 0xff;
    let j = 0;
    for (let i = 0; i < this.N; i++) {
      j = (this.S[i] + j + this.key[i % this.N]) % this.N;
      const tmp = this.S[i];
      this.S[i] = this.S[j];
      this.S[j] = tmp;
    }
    this.hash = 1;
    for (let i = 0; i < this.N; i++) {
      const value = this.key[i];
      if (!value) continue;
      const nextHash = (this.hash * value) >>> 0;
      if (nextHash === 0 || nextHash <= this.hash) break;
      this.hash = nextHash;
    }
  }

  decrypt(buf, offset) {
    let toProcess = buf.length;
    let processed = 0;
    const postProcess = (len) => {
      toProcess -= len;
      processed += len;
      offset += len;
      return toProcess === 0;
    };

    if (offset < 0x80) {
      const lenSegment = Math.min(buf.length, 0x80 - offset);
      this.encFirstSegment(buf.subarray(0, lenSegment), offset);
      if (postProcess(lenSegment)) return;
    }
    if (offset % 5120 !== 0) {
      const lenSegment = Math.min(5120 - (offset % 5120), toProcess);
      this.encASegment(buf.subarray(processed, processed + lenSegment), offset);
      if (postProcess(lenSegment)) return;
    }
    while (toProcess > 5120) {
      this.encASegment(buf.subarray(processed, processed + 5120), offset);
      postProcess(5120);
    }
    if (toProcess > 0) {
      this.encASegment(buf.subarray(processed), offset);
    }
  }

  encFirstSegment(buf, offset) {
    for (let i = 0; i < buf.length; i++) {
      buf[i] ^= this.key[this.getSegmentKey(offset + i)];
    }
  }

  encASegment(buf, offset) {
    const S = this.S.slice(0);
    const skipLen = (offset % 5120) + this.getSegmentKey(Math.floor(offset / 5120));
    let j = 0;
    let k = 0;
    for (let i = -skipLen; i < buf.length; i++) {
      j = (j + 1) % this.N;
      k = (S[j] + k) % this.N;
      const tmp = S[k];
      S[k] = S[j];
      S[j] = tmp;
      if (i >= 0) {
        buf[i] ^= S[(S[j] + S[k]) % this.N];
      }
    }
  }

  getSegmentKey(id) {
    const seed = this.key[id % this.N];
    const idx = Math.floor((this.hash / ((id + 1) * seed)) * 100.0);
    return idx % this.N;
  }
}

/** QMC 解码器：识别文件尾标记（STag / QTag / 动态密钥长度 / 静态回退）并分发密码器 */
class QmcDecoder {
  constructor(file) {
    this.file = file;
    this.size = file.length;
    this.decoded = false;
    this.searchKey();
  }

  searchKey() {
    const last4 = this.file.subarray(this.size - 4);
    const text = new TextDecoder().decode(last4);
    if (text === 'STag') {
      throw new Error('文件中没有写入密钥，无法解锁');
    } else if (text === 'QTag') {
      const sizeBuf = this.file.subarray(this.size - 8, this.size - 4);
      const keySize = new DataView(sizeBuf.buffer, sizeBuf.byteOffset, 4).getUint32(0, false);
      this.audioSize = this.size - keySize - 8;
      const rawKey = this.file.subarray(this.audioSize, this.size - 8);
      const keyEnd = rawKey.indexOf(0x2c);
      if (keyEnd < 0) throw new Error('invalid key: search raw key failed');
      this.setCipher(rawKey.subarray(0, keyEnd));
    } else {
      const keySize = new DataView(last4.buffer, last4.byteOffset, 4).getUint32(0, true);
      if (keySize < 0x400) {
        this.audioSize = this.size - keySize - 4;
        this.setCipher(this.file.subarray(this.audioSize, this.size - 4));
      } else {
        this.audioSize = this.size;
        this.cipher = new QmcStaticCipher();
      }
    }
  }

  setCipher(rawKey) {
    const keyDec = qmcDeriveKey(rawKey);
    if (keyDec.length > 300) {
      this.cipher = new QmcRC4Cipher(keyDec);
    } else {
      this.cipher = new QmcMapCipher(keyDec);
    }
  }

  decrypt() {
    if (!this.cipher) throw new Error('no cipher found');
    if (!this.audioSize || this.audioSize <= 0) throw new Error('invalid audio size');
    const audioBuf = this.file.subarray(0, this.audioSize);
    if (!this.decoded) {
      this.cipher.decrypt(audioBuf, 0);
      this.decoded = true;
    }
    return audioBuf;
  }
}

function decryptQmc(buf) {
  const decoder = new QmcDecoder(buf);
  const data = Buffer.from(decoder.decrypt());
  return { data, ext: sniffExt(data) };
}

const QMC_EXTS = new Set([
  '.qmc0', '.qmc2', '.qmc3', '.qmc4', '.qmc6', '.qmc8',
  '.qmcflac', '.qmcogg', '.mflac', '.mflac0', '.mgg', '.mgg0',
  '.mggl', '.mgg1', '.mmp4', '.tkm', '.bkcmp3', '.bkcm4a',
  '.bkcflac', '.bkcwav', '.bkcape', '.bkcogg', '.bkcwma',
  '.666c6163', '.6d7033', '.6f6767', '.6d3461', '.776176',
]);

/** 统一解密入口：按扩展名路由至 NCM / UC / QMC；普通音频返回 null */
function decryptEncrypted(ext, buf) {
  if (ext === '.ncm') return decryptNcm(buf);
  if (ext === '.uc' || ext === '.uc!') return decryptUc(buf);
  if (QMC_EXTS.has(ext)) return decryptQmc(buf);
  return null;
}

module.exports = { decryptEncrypted, sniffExt, QmcStaticCipher };

/**
 * 网易云（NCM / UC）与 QQ 音乐（QMC 家族）纯浏览器解密模块
 *
 * 设计特点：
 * - 完全基于 Uint8Array + DataView 实现，无 Node.js crypto/Buffer 依赖。
 * - 因为浏览器原生 WebCrypto API 不支持 ECB 模式，本模块内置纯 JS 的 AES-128-ECB 解密与
 *   PKCS#7 去填充，用于解析 NCM 密钥段和元数据段。
 * - 同时支持浏览器全局变量（globalThis.MCDecrypt）与 CommonJS 导出（module.exports）。
 */
(function (root) {
  'use strict';

  const textDecoder = new TextDecoder('utf-8');

  // ---- 字节数组与编码工具函数 ----
  /** 将 ArrayBuffer / TypedArray 统一转换为 Uint8Array 视图 */
  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }

  function bytesEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function hexToBytes(hex) {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function base64ToBytes(str) {
    const clean = String(str).replace(/\s+/g, '');
    if (typeof atob === 'function') {
      const bin = atob(clean);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
  }

  function bytesToUtf8(bytes) {
    return textDecoder.decode(bytes);
  }

  // ---- 纯 JS AES-128-ECB 解密与 PKCS#7 去填充（WebCrypto 不支持 ECB） ----
  // 标准 AES 正向 S-Box（供密钥扩展 SubWord 使用）
  const AES_SBOX = new Uint8Array([
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
  ]);

  // 通过正向 S-Box 反向生成 InvS-Box（供解密 InvSubBytes 使用）
  const AES_INV_SBOX = new Uint8Array(256);
  for (let i = 0; i < 256; i++) AES_INV_SBOX[AES_SBOX[i]] = i;

  // AES-128 轮常量（10 轮）
  const AES_RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

  /** GF(2^8) 有限域乘法，不可约多项式 0x11b（用于 InvMixColumns） */
  function gmul(a, b) {
    let p = 0;
    let x = a;
    let y = b;
    for (let i = 0; i < 8; i++) {
      if (y & 1) p ^= x;
      const hi = x & 0x80;
      x = (x << 1) & 0xff;
      if (hi) x ^= 0x1b;
      y >>= 1;
    }
    return p;
  }

  /** AES-128 密钥扩展：16 字节主密钥 -> 176 字节（11 组轮密钥） */
  function aes128ExpandKey(key) {
    const rk = new Uint8Array(176);
    rk.set(key.subarray(0, 16), 0);
    for (let i = 16; i < 176; i += 4) {
      let t0 = rk[i - 4];
      let t1 = rk[i - 3];
      let t2 = rk[i - 2];
      let t3 = rk[i - 1];
      if (i % 16 === 0) {
        const tmp = t0;
        t0 = AES_SBOX[t1] ^ AES_RCON[i / 16];
        t1 = AES_SBOX[t2];
        t2 = AES_SBOX[t3];
        t3 = AES_SBOX[tmp];
      }
      rk[i] = rk[i - 16] ^ t0;
      rk[i + 1] = rk[i - 15] ^ t1;
      rk[i + 2] = rk[i - 14] ^ t2;
      rk[i + 3] = rk[i - 13] ^ t3;
    }
    return rk;
  }

  function addRoundKey(s, rk, offset) {
    for (let i = 0; i < 16; i++) s[i] ^= rk[offset + i];
  }

  function invShiftRows(s) {
    let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
    t = s[2]; s[2] = s[10]; s[10] = t;
    t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
  }

  function invSubBytes(s) {
    for (let i = 0; i < 16; i++) s[i] = AES_INV_SBOX[s[i]];
  }

  function invMixColumns(s) {
    for (let c = 0; c < 16; c += 4) {
      const a0 = s[c];
      const a1 = s[c + 1];
      const a2 = s[c + 2];
      const a3 = s[c + 3];
      s[c] = gmul(a0, 14) ^ gmul(a1, 11) ^ gmul(a2, 13) ^ gmul(a3, 9);
      s[c + 1] = gmul(a0, 9) ^ gmul(a1, 14) ^ gmul(a2, 11) ^ gmul(a3, 13);
      s[c + 2] = gmul(a0, 13) ^ gmul(a1, 9) ^ gmul(a2, 14) ^ gmul(a3, 11);
      s[c + 3] = gmul(a0, 11) ^ gmul(a1, 13) ^ gmul(a2, 9) ^ gmul(a3, 14);
    }
  }

  /** AES-128-ECB 分组解密并校验移除 PKCS#7 填充（1..16 字节） */
  function aes128EcbDecrypt(cipherBytes, keyBytes) {
    if (keyBytes.length !== 16) throw new Error('AES-128 key must be 16 bytes');
    if (cipherBytes.length === 0 || cipherBytes.length % 16 !== 0) {
      throw new Error('AES-128-ECB input length must be a non-zero multiple of 16');
    }
    const rk = aes128ExpandKey(keyBytes);
    const out = new Uint8Array(cipherBytes.length);
    const s = new Uint8Array(16);

    for (let off = 0; off < cipherBytes.length; off += 16) {
      s.set(cipherBytes.subarray(off, off + 16), 0);
      addRoundKey(s, rk, 160);
      for (let round = 9; round >= 1; round--) {
        invShiftRows(s);
        invSubBytes(s);
        addRoundKey(s, rk, round * 16);
        invMixColumns(s);
      }
      invShiftRows(s);
      invSubBytes(s);
      addRoundKey(s, rk, 0);
      out.set(s, off);
    }

    const pad = out[out.length - 1];
    if (pad < 1 || pad > 16 || pad > out.length) {
      throw new Error('AES-128-ECB bad PKCS#7 padding');
    }
    for (let i = out.length - pad; i < out.length; i++) {
      if (out[i] !== pad) throw new Error('AES-128-ECB invalid PKCS#7 padding');
    }
    return out.subarray(0, out.length - pad);
  }

  /** 通过音频头魔数嗅探真实容器扩展名（mp3/flac/ogg/m4a/wav/wma） */
  function sniffExt(dataInput) {
    const data = toBytes(dataInput);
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

  // ---- 网易云 NCM 格式解密 ----
  // NCM 文件魔数 "CTENFDAM" 与公开固定的核心/元数据 AES-128-ECB 密钥
  const NCM_MAGIC = new Uint8Array([0x43, 0x54, 0x45, 0x4e, 0x46, 0x44, 0x41, 0x4d]);
  const NCM_CORE_KEY = hexToBytes('687a4852416d736f356b496e62617857');
  const NCM_META_KEY = hexToBytes('2331346C6A6B5F215C5D2630553C2728');

  /**
   * 解密网易云 NCM 文件：
   * 1. 校验 8 字节魔数头，跳过 2 字节保留位；
   * 2. 异或 0x64 并用 CORE_KEY 解密密钥段，生成类似 RC4 的 256 字节 keyBox；
   * 3. 异或 0x63 并用 META_KEY 解密元数据段（失败时容错忽略，优先按音频头嗅探格式）；
   * 4. 跳过 CRC / 保留位与封面段，逐字节异或 keyBox 还原真实音频。
   */
  function decryptNcm(bufInput) {
    const buf = toBytes(bufInput);
    if (buf.length < 14 || !bytesEqual(buf.subarray(0, 8), NCM_MAGIC)) {
      throw new Error('不是有效的 NCM 文件');
    }
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

    let offset = 10;
    const keyLen = view.getUint32(offset, true);
    offset += 4;
    if (offset + keyLen > buf.length) throw new Error('NCM 文件头损坏（密钥长度越界）');
    const cipherKey = new Uint8Array(keyLen);
    for (let i = 0; i < keyLen; i++) cipherKey[i] = buf[offset + i] ^ 0x64;
    offset += keyLen;
    const keyPlain = aes128EcbDecrypt(cipherKey, NCM_CORE_KEY).subarray(17);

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
    if (offset + 4 > buf.length) throw new Error('NCM 文件头损坏（元数据长度越界）');
    const metaLen = view.getUint32(offset, true);
    offset += 4;
    if (metaLen > 0) {
      if (offset + metaLen > buf.length) throw new Error('NCM 文件头损坏（元数据越界）');
      const cipherMeta = new Uint8Array(metaLen);
      for (let i = 0; i < metaLen; i++) cipherMeta[i] = buf[offset + i] ^ 0x63;
      offset += metaLen;
      try {
        const metaBase64 = bytesToUtf8(cipherMeta.subarray(22));
        const metaPlain = bytesToUtf8(aes128EcbDecrypt(base64ToBytes(metaBase64), NCM_META_KEY));
        const labelIndex = metaPlain.indexOf(':');
        const metaJson = metaPlain.slice(labelIndex + 1);
        const parsed = JSON.parse(metaJson);
        const meta = parsed.mainMusic || parsed;
        format = meta.format || '';
      } catch {}
    }

    if (offset + 9 > buf.length) throw new Error('NCM 文件头损坏（音频偏移越界）');
    const jump = view.getUint32(offset + 5, true) + 13;
    offset += jump;
    if (offset > buf.length) throw new Error('NCM 文件头损坏（音频数据越界）');
    const audio = buf.slice(offset);
    for (let i = 0; i < audio.length; i++) audio[i] ^= keyBox[i & 0xff];
    const ext = sniffExt(audio) || format || 'mp3';
    return { data: audio, ext };
  }

  // ---- 网易云 UC / UC! 缓存解密：全文件按 0xA3 单字节异或 ----
  function decryptUc(bufInput) {
    const data = toBytes(bufInput).slice();
    for (let i = 0; i < data.length; i++) data[i] ^= 0xa3;
    return { data, ext: sniffExt(data) };
  }

  // ---- QQ 音乐 TEA 分组密码与 EncV2 密钥派生 ----
  /** 32 轮标准 TEA 解密器（使用无符号 >>> 0 保证与 C/Node 32 位运算一致） */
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
      let sum = Math.imul(0x9e3779b9, this.rounds / 2) >>> 0;
      for (let i = 0; i < this.rounds / 2; i++) {
        v1 = (v1 - ((((v0 << 4) + this.k2) ^ (v0 + sum) ^ ((v0 >>> 5) + this.k3)) >>> 0)) >>> 0;
        v0 = (v0 - ((((v1 << 4) + this.k0) ^ (v1 + sum) ^ ((v1 >>> 5) + this.k1)) >>> 0)) >>> 0;
        sum = (sum - 0x9e3779b9) >>> 0;
      }
      dst.setUint32(0, v0, false);
      dst.setUint32(4, v1, false);
    }
  }

  const mixKey1 = new Uint8Array([0x33, 0x38, 0x36, 0x5a, 0x4a, 0x59, 0x21, 0x40, 0x23, 0x2a, 0x24, 0x25, 0x5e, 0x26, 0x29, 0x28]);
  const mixKey2 = new Uint8Array([0x2a, 0x2a, 0x23, 0x21, 0x28, 0x23, 0x24, 0x25, 0x26, 0x5e, 0x61, 0x31, 0x63, 0x5a, 0x2c, 0x54]);

  /** 腾讯定制 CBC-like TEA 解密（处理随机填充长度与尾部 7 字节零校验） */
  function decryptTencentTea(inBuf, key) {
    if (inBuf.length % 8 !== 0) throw new Error('inBuf size not a multiple of the block size');
    if (inBuf.length < 16) throw new Error('inBuf size too small');

    const tea = new TeaCipher(key);
    const tmpBuf = new Uint8Array(8);
    const tmpView = new DataView(tmpBuf.buffer, tmpBuf.byteOffset, 8);
    tea.decrypt(tmpView, new DataView(inBuf.buffer, inBuf.byteOffset, 8));

    const nPadLen = tmpBuf[0] & 0x7;
    const outLen = inBuf.length - 1 - nPadLen - 2 - 7;
    const outBuf = new Uint8Array(outLen);

    let ivPrev = new Uint8Array(8);
    let ivCur = inBuf.slice(0, 8);
    let inBufPos = 8;
    let tmpIdx = 1 + nPadLen;

    const cryptBlock = () => {
      ivPrev = ivCur;
      ivCur = inBuf.slice(inBufPos, inBufPos + 8);
      for (let j = 0; j < 8; j++) tmpBuf[j] ^= ivCur[j];
      tea.decrypt(tmpView, tmpView);
      inBufPos += 8;
      tmpIdx = 0;
    };

    for (let i = 1; i <= 2;) {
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

  /** 解密 QMC EncV2 前缀的双重 TEA 包装密钥 */
  function decryptV2Key(key) {
    if (key.length < 18 || bytesToUtf8(key.subarray(0, 18)) !== 'QQMusic EncV2,Key:') return key;
    let out = decryptTencentTea(key.subarray(18), mixKey1);
    out = decryptTencentTea(out, mixKey2);
    const decoded = base64ToBytes(bytesToUtf8(out));
    if (decoded.length < 16) throw new Error('EncV2 key decode failed');
    return decoded;
  }

  /** 由文件尾原始 Base64 密钥派生出最终的 Map / RC4 解密密钥 */
  function qmcDeriveKey(raw) {
    let rawDec = base64ToBytes(bytesToUtf8(raw));
    if (rawDec.length < 16) throw new Error('key length is too short');
    rawDec = decryptV2Key(rawDec);

    const simpleKey = simpleMakeKey(106, 8);
    const teaKey = new Uint8Array(16);
    for (let i = 0; i < 8; i++) {
      teaKey[i << 1] = simpleKey[i];
      teaKey[(i << 1) + 1] = rawDec[i];
    }
    const sub = decryptTencentTea(rawDec.subarray(8), teaKey);
    const result = new Uint8Array(8 + sub.length);
    result.set(rawDec.subarray(0, 8), 0);
    result.set(sub, 8);
    return result;
  }

  // QMC 静态版本（无尾部动态密钥）使用的 256 字节密码表
  const STATIC_CIPHER_BOX = new Uint8Array([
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

  /** QMC 静态密码器（qmc0 / qmc3 等无尾密钥老格式） */
  class QmcStaticCipher {
    getMask(offset) {
      if (offset > 0x7fff) offset %= 0x7fff;
      return STATIC_CIPHER_BOX[(offset * offset + 27) & 0xff];
    }

    decrypt(buf, offset) {
      for (let i = 0; i < buf.length; i++) buf[i] ^= this.getMask(offset + i);
    }
  }

  /** QMC Map 密码器（派生密钥长度 <= 300 字节时使用，按位旋转查表异或） */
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

  /** QMC 分段 RC4 密码器（派生密钥长度 > 300 字节时使用，每 5120 字节一段） */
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
      if (this.size < 4) throw new Error('invalid QMC file size');
      const last4 = this.file.subarray(this.size - 4);
      const text = bytesToUtf8(last4);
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
      const audioBuf = this.file.slice(0, this.audioSize);
      if (!this.decoded) {
        this.cipher.decrypt(audioBuf, 0);
        this.decoded = true;
      }
      return audioBuf;
    }
  }

  function decryptQmc(bufInput) {
    const buf = toBytes(bufInput);
    const decoder = new QmcDecoder(buf);
    const data = decoder.decrypt();
    return { data, ext: sniffExt(data) };
  }

  const QMC_EXTS = new Set([
    '.qmc0', '.qmc2', '.qmc3', '.qmc4', '.qmc6', '.qmc8',
    '.qmcflac', '.qmcogg', '.mflac', '.mflac0', '.mgg', '.mgg0',
    '.mggl', '.mgg1', '.mmp4', '.tkm', '.bkcmp3', '.bkcm4a',
    '.bkcflac', '.bkcwav', '.bkcape', '.bkcogg', '.bkcwma',
    '.666c6163', '.6d7033', '.6f6767', '.6d3461', '.776176',
  ]);

  /** 解密入口：按文件扩展名路由到 NCM / UC / QMC 解密器；普通音频返回 null */
  function decryptEncrypted(ext, bufInput) {
    if (ext === '.ncm') return decryptNcm(bufInput);
    if (ext === '.uc' || ext === '.uc!') return decryptUc(bufInput);
    if (QMC_EXTS.has(ext)) return decryptQmc(bufInput);
    return null;
  }

  const api = { decryptEncrypted, sniffExt, QmcStaticCipher, QMC_EXTS };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.MCDecrypt = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);

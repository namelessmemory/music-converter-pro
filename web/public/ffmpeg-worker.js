/**
 * 浏览器端 FFmpeg WebAssembly 转码 Worker（Classic Worker）
 *
 * 关键工程设计：
 * 1. 流式下载 `/vendor/ffmpeg-core.wasm` 并实时上报加载进度，仅首次转换需要下载（约 32 MB）。
 * 2. 在 Worker 内存缓存 `cachedWasmBlob` 与 `coreImported`，WASM 崩溃恢复时无需重新下载核心文件。
 * 3. 使用 `-map 0:v:0? -c:v copy` 无损拷贝内嵌封面，避免 FFmpeg 5.1 WASM 对酷狗/网易云 FLAC
 *    中 `90k tbn` 时间基封面重编码时触发 `RuntimeError: memory access out of bounds`。
 * 4. 若封面拷贝触发 WASM 崩溃或返回非零退出码，自动重建实例并回退到纯音频 `-vn` 模式重试。
 * 5. 读取输出 MP3 时必须调用 `.slice()` 复制独立 ArrayBuffer 后再 transfer，防止 detach WASM 线性内存。
 */
'use strict';

let ffmpeg = null;          // 当前活跃的 FFmpeg WASM 实例
let loadPromise = null;     // 单例加载 Promise，防止并发重复初始化
let cachedWasmBlob = null;  // 缓存已下载的 WASM Blob，用于崩溃后秒级重建
let coreImported = false;   // ffmpeg-core.js 是否已通过 importScripts 注入
let logLines = [];          // 当前任务最近 12 行日志（失败时返回给界面展示）
let activeJobId = null;     // 当前正在执行的任务 ID（用于转发进度事件）

/** 记录 FFmpeg 日志，仅保留最近 12 行以控制内存和提示长度 */
function pushLog(line) {
  if (!line) return;
  logLines.push(String(line));
  if (logLines.length > 12) logLines.shift();
}

/** 清洗虚拟文件系统扩展名，防止异常字符破坏路径 */
function sanitizeExt(ext) {
  const s = String(ext || '').toLowerCase();
  if (/^\.[a-z0-9!]+$/.test(s) && s.length <= 12) return s;
  return '.bin';
}

/** 判断异常是否属于 WebAssembly 致命崩溃（需销毁并重建实例才能继续后续任务） */
function isWasmCrash(err) {
  if (typeof WebAssembly !== 'undefined' && err instanceof WebAssembly.RuntimeError) {
    return true;
  }
  const msg = err && err.message ? err.message : String(err || '');
  return /memory access out of bounds|unreachable|out of memory|table index is out of bounds/i.test(msg);
}

/** 流式拉取 ffmpeg-core.wasm 并按 120ms 节流向主线程发送下载进度 */
async function fetchWasmWithProgress(wasmUrl, silent) {
  const res = await fetch(wasmUrl);
  if (!res.ok) throw new Error(`下载 FFmpeg 核心失败（HTTP ${res.status}）`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!silent) {
      self.postMessage({ type: 'load-progress', loaded: buf.byteLength, total: total || buf.byteLength });
    }
    return new Blob([buf], { type: 'application/wasm' });
  }

  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastEmit = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    if (!silent) {
      const now = Date.now();
      if (now - lastEmit >= 120) {
        lastEmit = now;
        self.postMessage({ type: 'load-progress', loaded, total });
      }
    }
  }
  if (!silent) {
    self.postMessage({ type: 'load-progress', loaded, total: total || loaded });
  }
  return new Blob(chunks, { type: 'application/wasm' });
}

/** 使用缓存的 WASM Blob 初始化一个全新的 FFmpeg 实例 */
async function initFfmpegInstance(options) {
  const silent = !!(options && options.silent);
  const origin = self.location.origin;
  const coreUrl = `${origin}/vendor/ffmpeg-core.js`;
  const wasmUrl = `${origin}/vendor/ffmpeg-core.wasm`;

  if (!cachedWasmBlob) {
    cachedWasmBlob = await fetchWasmWithProgress(wasmUrl, silent);
  }

  const wasmBlobUrl = URL.createObjectURL(cachedWasmBlob);
  try {
    if (!coreImported) {
      importScripts(coreUrl);
      coreImported = true;
    }
    if (typeof self.createFFmpegCore !== 'function') {
      throw new Error('FFmpeg 核心模块加载异常');
    }
    const cfg = btoa(JSON.stringify({ wasmURL: wasmBlobUrl }));
    const instance = await self.createFFmpegCore({
      mainScriptUrlOrBlob: `${coreUrl}#${cfg}`,
    });
    if (typeof instance.setLogger === 'function') {
      instance.setLogger(({ message }) => pushLog(message));
    }
    if (typeof instance.setProgress === 'function') {
      instance.setProgress(({ progress }) => {
        if (activeJobId !== null && Number.isFinite(progress)) {
          const clamped = Math.max(0, Math.min(1, progress));
          self.postMessage({ type: 'job-progress', id: activeJobId, progress: clamped });
        }
      });
    }
    ffmpeg = instance;
  } catch (err) {
    ffmpeg = null;
    loadPromise = null;
    throw err;
  } finally {
    URL.revokeObjectURL(wasmBlobUrl);
  }
}

/** 确保 FFmpeg 实例已就绪；并发调用会复用同一个 loadPromise */
async function ensureLoaded(options) {
  if (ffmpeg) return;
  if (!loadPromise) {
    loadPromise = initFfmpegInstance(options);
  }
  await loadPromise;
}

/** 清空已损坏的实例引用，下次任务将重新创建干净的 WASM 实例 */
function resetInstance() {
  ffmpeg = null;
  loadPromise = null;
}

/** 安全删除 MEMFS 中的临时文件（忽略不存在报错） */
function safeUnlink(filePath) {
  if (!ffmpeg) return;
  try {
    ffmpeg.FS.unlink(filePath);
  } catch {}
}

/** 执行一次 FFmpeg 命令并立即 reset 内部状态 */
function runExec(args) {
  ffmpeg.setTimeout(-1);
  ffmpeg.exec(...args);
  const ret = ffmpeg.ret;
  ffmpeg.reset();
  return ret;
}

/**
 * 执行单首音频转码任务：
 * 1. 先尝试 `-c:v copy` 保留内嵌封面和 ID3v2.3 标签；
 * 2. 若返回非零或发生 WASM 崩溃，重建实例（如需要）并回退到 `-vn` 纯音频编码；
 * 3. 输出复制为独立 ArrayBuffer 后通过 Transferable 零拷贝回传主线程。
 */
async function handleConvert(msg) {
  await ensureLoaded({ silent: false });
  const bitrate = Math.max(64, Math.min(320, Number(msg.bitrate) || 320));
  const ext = sanitizeExt(msg.ext);
  const inPath = `/in${ext}`;
  const outPath = '/out.mp3';
  const inputData = msg.data instanceof Uint8Array ? msg.data : new Uint8Array(msg.data);

  logLines = [];
  activeJobId = msg.id;

  const argsWithCover = [
    '-y',
    '-i', inPath,
    '-map_metadata', '0',
    '-map', '0:a:0',
    '-map', '0:v:0?',
    '-c:a', 'libmp3lame',
    '-c:v', 'copy',
    '-b:a', `${bitrate}k`,
    '-id3v2_version', '3',
    outPath,
  ];

  const argsAudioOnly = [
    '-y',
    '-i', inPath,
    '-map_metadata', '0',
    '-map', '0:a:0',
    '-vn',
    '-c:a', 'libmp3lame',
    '-b:a', `${bitrate}k`,
    '-id3v2_version', '3',
    outPath,
  ];

  try {
    let needAudioOnly = false;
    let ret = -1;

    safeUnlink(inPath);
    safeUnlink(outPath);
    ffmpeg.FS.writeFile(inPath, inputData);

    try {
      ret = runExec(argsWithCover);
      if (ret !== 0) {
        needAudioOnly = true;
      }
    } catch (err) {
      if (!isWasmCrash(err)) throw err;
      resetInstance();
      await ensureLoaded({ silent: true });
      safeUnlink(inPath);
      safeUnlink(outPath);
      ffmpeg.FS.writeFile(inPath, inputData);
      needAudioOnly = true;
    }

    if (needAudioOnly) {
      logLines = [];
      safeUnlink(outPath);
      try {
        ret = runExec(argsAudioOnly);
      } catch (err) {
        if (isWasmCrash(err)) {
          resetInstance();
          err.wasmCrashed = true;
        }
        throw err;
      }
    }

    if (ret !== 0) {
      const detail = logLines.slice(-8).join('\n');
      throw new Error(detail || `FFmpeg 转码失败（退出码 ${ret}）`);
    }

    // 拷贝一份独立 Buffer，严禁直接 transfer WASM 线性内存视图
    const rawOut = ffmpeg.FS.readFile(outPath);
    const out = rawOut.slice();
    if (!out || out.byteLength === 0) {
      throw new Error('FFmpeg 输出为空文件');
    }

    self.postMessage({ id: msg.id, type: 'converted', data: out }, [out.buffer]);
  } finally {
    activeJobId = null;
    safeUnlink(inPath);
    safeUnlink(outPath);
    // 及时释放主线程传入的大音频引用，降低长批量转换内存峰值
    msg.data = null;
  }
}

// Worker 消息总入口：处理 load（预加载）与 convert（单曲转码）
self.onmessage = async ({ data }) => {
  if (!data || !data.type) return;
  try {
    if (data.type === 'load') {
      await ensureLoaded({ silent: !!data.silent });
      self.postMessage({ id: data.id, type: 'loaded' });
      return;
    }
    if (data.type === 'convert') {
      await handleConvert(data);
      return;
    }
    self.postMessage({ id: data.id, type: 'error', message: `未知任务类型: ${data.type}` });
  } catch (err) {
    const crashed = !!(err && err.wasmCrashed) || isWasmCrash(err);
    if (crashed) resetInstance();
    self.postMessage({
      id: data.id,
      type: 'error',
      wasmCrashed: crashed,
      message: err && err.message ? err.message : String(err),
    });
  }
};

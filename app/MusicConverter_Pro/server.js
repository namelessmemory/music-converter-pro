/**
 * 音乐转换器 Pro（Windows 桌面增强版）本地 HTTP 服务
 *
 * 架构组成：
 * - 使用 Node.js 内置 http/fs/child_process，零第三方 npm 依赖；
 * - 私有格式解密由 ./kgm.js 与 ./decrypt.js 完成，统一转码交由同目录 ffmpeg.exe；
 * - 默认监听 17890 端口（冲突时顺延至 17900），实际端口写入 port.txt；
 * - 仅限可信本机/局域网环境使用（未配置身份认证，请勿直接暴露至公网）。
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { decryptBuffer, inferFormat } = require('./kgm.js');
const { decryptEncrypted } = require('./decrypt.js');

const PORT = 17890; // 默认起始端口（被占用时最多顺延 10 次）
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const FFMPEG = path.join(ROOT, 'ffmpeg.exe');

// 后台监听的进程内状态表（关闭网页不会中断，重启 Node 进程后清空）
const watchers = new Map();
const watchTimers = new Map();
const seenFiles = new Map();

// 服务端扫描与转换支持的全部扩展名（含 5 个 QQ 音乐十六进制别名与 .kgg 提示识别）
const SUPPORTED_EXTS = new Set([
  '.kgma', '.kgm', '.vpr', '.flac', '.mp3', '.wav', '.ogg', '.opus', '.m4a',
  '.aac', '.ape', '.wv', '.dsf', '.dff', '.amr', '.aif', '.aiff', '.aifc',
  '.mka', '.mp4', '.webm', '.ac3', '.dts', '.tta', '.caf',
  '.ncm', '.uc', '.uc!', '.qmc0', '.qmc2', '.qmc3', '.qmc4', '.qmc6', '.qmc8',
  '.qmcflac', '.qmcogg', '.mflac', '.mflac0', '.mgg', '.mgg0', '.mggl', '.mgg1',
  '.mmp4', '.tkm', '.bkcmp3', '.bkcm4a', '.bkcflac', '.bkcwav', '.bkcape',
  '.bkcogg', '.bkcwma', '.666c6163', '.6d7033', '.6f6767', '.6d3461', '.776176',
  '.kgg',
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  return JSON.parse((await readBody(req)).toString('utf8'));
}

/**
 * 核心转换管线：临时目录隔离 -> 私有格式解密 -> 内容嗅探真实容器 -> FFmpeg 编码 MP3
 * finally 阶段始终递归清理临时目录，避免大文件残留在系统盘。
 */
async function convertBuffer(name, inputBuf, bitrate) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-convert-'));
  try {
    let ext = path.extname(name).toLowerCase();
    let data = inputBuf;

    if (ext === '.kgg') {
      throw new Error('KGG 格式需要酷狗账号数据库，暂无法通用解密');
    }

    if (['.kgma', '.kgm', '.vpr'].includes(ext)) {
      const decrypted = decryptBuffer(inputBuf);
      ext = '.' + inferFormat(decrypted);
      data = Buffer.from(decrypted.buffer, decrypted.byteOffset, decrypted.byteLength);
    }
    const decryptedOther = decryptEncrypted(ext, inputBuf);
    if (decryptedOther) {
      ext = '.' + decryptedOther.ext;
      data = decryptedOther.data;
    } else if (!ext) {
      ext = '.bin';
    }

    const inputPath = path.join(tmpDir, 'input' + ext);
    const outputPath = path.join(tmpDir, 'output.mp3');
    fs.writeFileSync(inputPath, data);

    const args = [
      '-y',
      '-i', inputPath,
      '-map_metadata', '0',
      '-map', '0:a:0',
      '-map', '0:v?',
      '-c:a', 'libmp3lame',
      '-c:v', 'mjpeg',
      '-b:a', bitrate + 'k',
      '-id3v2_version', '3',
      outputPath,
    ];

    await new Promise((resolve, reject) => {
      execFile(FFMPEG, args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || '').toString().split('\n').slice(-8).join('\n');
          reject(new Error(detail || err.message));
        } else {
          resolve();
        }
      });
    });

    return {
      out: fs.readFileSync(outputPath),
      outName: name.replace(/\.[^.]+$/, '') + '.mp3',
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function sendMp3(res, out, outName) {
  res.writeHead(200, {
    'Content-Type': 'audio/mpeg',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(outName)}`,
    'Content-Length': out.length,
  });
  res.end(out);
}

/** 递归扫描文件夹中所有受支持的音频文件（跳过无权限目录） */
function scanFolder(dir) {
  const files = [];
  function walk(current) {
    let entries;
    try {
      if (!fs.existsSync(current) || !fs.statSync(current).isDirectory()) return;
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!SUPPORTED_EXTS.has(ext)) continue;
        try {
          const st = fs.statSync(full);
          files.push({ name: ent.name, path: full, size: st.size, mtime: st.mtimeMs });
        } catch {}
      }
    }
  }
  walk(dir);
  return files;
}

function isPathWithin(parent, candidate) {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

/** 防止后台监听把刚输出的 MP3 当成新源文件反复转换（避免死循环） */
function shouldSkipWatchedFile(filePath, sourceDir, outputDir) {
  const source = path.resolve(sourceDir);
  const output = path.resolve(outputDir);
  const insideOutput = isPathWithin(output, filePath);
  const outputInsideSource = output !== source && isPathWithin(source, output);
  if (insideOutput && outputInsideSource) return true;
  // 输出目录就是源目录或其上级时，只排除已经生成的 MP3，源目录里的其他格式仍要转换。
  return insideOutput && path.extname(filePath).toLowerCase() === '.mp3';
}

function outputNameFor(name) {
  return name.replace(/\.[^.]+$/, '') + '.mp3';
}

/** 确保输出目录存在；兼容 Windows 盘符根目录（已存在时避免再次 mkdir 引发 EPERM） */
function ensureDirectory(dir) {
  const resolved = path.resolve(dir);
  if (fs.existsSync(resolved)) {
    if (!fs.statSync(resolved).isDirectory()) {
      throw new Error('输出路径不是文件夹：' + resolved);
    }
    // Windows 可移动盘根目录已经存在，再次 mkdir(盘符根目录) 会返回 EPERM。
    return resolved;
  }
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

function saveOutputFile(outputDir, outName, out) {
  if (!outputDir) return;
  const targetDir = ensureDirectory(outputDir);
  fs.writeFileSync(path.join(targetDir, outName), out);
}

/** 执行一次监听目录增量扫描，仅转换修改时间稳定超过 3 秒且尚未输出的新文件（固定 320 kbps） */
async function scanAndConvertWatch(dir, outputDir) {
  let current = [];
  try {
    current = scanFolder(dir);
  } catch {
    return;
  }

  const now = Date.now();
  const seen = seenFiles.get(dir) || new Map();
  const seenPaths = new Set();

  for (const file of current) {
    if (shouldSkipWatchedFile(file.path, dir, outputDir)) continue;
    seenPaths.add(file.path);
    const prev = seen.get(file.path);
    const stable = now - file.mtime > 3000;
    let shouldConvert = false;

    if (!prev) {
      seen.set(file.path, {
        size: file.size,
        mtime: file.mtime,
        stable,
        converted: false,
      });
      shouldConvert = stable;
    } else if (prev.size !== file.size || prev.mtime !== file.mtime) {
      seen.set(file.path, {
        size: file.size,
        mtime: file.mtime,
        stable,
        converted: false,
      });
      shouldConvert = stable;
    } else if (prev.stable && !prev.converted) {
      shouldConvert = true;
    } else if (!prev.stable && stable) {
      seen.set(file.path, { ...prev, stable: true });
      shouldConvert = true;
    }

    if (!shouldConvert) continue;

    const outName = outputNameFor(file.name);
    if (outputDir && fs.existsSync(path.join(path.resolve(outputDir), outName))) {
      seen.set(file.path, { ...seen.get(file.path), converted: true });
      continue;
    }

    seen.set(file.path, { ...seen.get(file.path), converted: true });
    try {
      const { out } = await convertBuffer(file.name, fs.readFileSync(file.path), 320);
      saveOutputFile(outputDir, outName, out);
      console.log(`WATCH OK ${outName}`);
    } catch (err) {
      seen.set(file.path, { ...prev, converted: false });
      console.error(`WATCH FAIL ${file.name}: ${err.stack}`);
    }
  }

  for (const p of seen.keys()) {
    if (!seenPaths.has(p)) seen.delete(p);
  }
  seenFiles.set(dir, seen);
}

/** 对 fs.watch 事件做 5 秒防抖合并，避免刚下载/写入中的文件被频繁读取 */
function scheduleScan(dir, outputDir) {
  clearTimeout(watchTimers.get(dir));
  const timer = setTimeout(() => {
    watchTimers.delete(dir);
    scanAndConvertWatch(dir, outputDir);
  }, 5000);
  watchTimers.set(dir, timer);
}

/** 启动或更新指定目录的后台递归监听 */
function startWatcher(dir, outputDir) {
  const existing = watchers.get(dir);
  if (existing) {
    existing.outputDir = outputDir;
    scheduleScan(dir, outputDir);
    return existing;
  }
  ensureDirectory(outputDir);
  const watcher = fs.watch(dir, { recursive: true }, () => scheduleScan(dir, outputDir));
  watchers.set(dir, { watcher, outputDir });
  scheduleScan(dir, outputDir);
  return watchers.get(dir);
}

function stopWatcher(dir) {
  const entry = watchers.get(dir);
  if (!entry) return;
  try {
    entry.watcher.close();
  } catch {}
  clearTimeout(watchTimers.get(dir));
  watchTimers.delete(dir);
  watchers.delete(dir);
  seenFiles.delete(dir);
}

function watchStatus() {
  return Array.from(watchers.entries()).map(([dir, entry]) => ({ path: dir, outputDir: entry.outputDir }));
}

// 按「输出目录|目标文件名」串行化写入锁，避免并发请求同时覆盖或误判重复
const outputQueues = new Map();
function withOutputLock(key, task) {
  const queue = outputQueues.get(key) || [];
  const run = queue.length ? queue[queue.length - 1] : Promise.resolve();
  let release;
  const current = run.then(() => new Promise((r) => { release = r; }));
  queue.push(current);
  outputQueues.set(key, queue);
  return run.then(async () => {
    try {
      return await task();
    } finally {
      release();
      queue.shift();
      if (queue.length === 0) outputQueues.delete(key);
    }
  });
}

/** 探测本机常见音乐软件下载/缓存目录（酷狗路径优先读取环境变量 KUGOU_MUSIC_DIR） */
function appCandidates() {
  const home = os.homedir();
  const kugouPaths = [
    process.env.KUGOU_MUSIC_DIR,
    path.join(home, 'Music', 'KugouMusic'),
    path.join(home, 'Downloads', 'KugouMusic'),
    path.join(home, 'Desktop', 'music2'),
    path.join(home, 'Desktop', 'KugouMusic'),
  ].filter(Boolean);
  const candidates = [
    {
      name: '酷狗音乐下载目录',
      paths: kugouPaths,
    },
    {
      name: '网易云音乐缓存',
      paths: [
        path.join(home, 'AppData', 'Local', 'NetEase', 'CloudMusic', 'Cache', 'Cache'),
        path.join(home, 'AppData', 'Local', 'Netease', 'CloudMusic', 'Cache'),
      ],
    },
    {
      name: 'QQ音乐下载/缓存',
      paths: [
        path.join(home, 'AppData', 'Local', 'Tencent', 'QQMusic', 'song'),
        path.join(home, 'AppData', 'Local', 'Tencent', 'QQMusic', 'Cache'),
      ],
    },
  ];
  return candidates.map((app) => {
    const existing = app.paths.find((p) => fs.existsSync(p));
    return { name: app.name, path: existing || app.paths[0], exists: !!existing };
  });
}

/** 调用 PowerShell 枚举所有已就绪的可移动磁盘（强制 UTF-8 输出以支持中文卷标） */
function listRemovableDrives() {
  return new Promise((resolve, reject) => {
    const script = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$drives = [System.IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq [System.IO.DriveType]::Removable -and $_.IsReady } | ForEach-Object { [PSCustomObject]@{ DeviceID = $_.Name.TrimEnd('\\'); VolumeName = $_.VolumeLabel; FileSystem = $_.DriveFormat; SizeGB = [math]::Round($_.TotalSize/1GB,1); FreeGB = [math]::Round($_.AvailableFreeSpace/1GB,1) } }",
      "@($drives) | ConvertTo-Json -Compress",
    ].join('; ');
    execFile('powershell.exe', ['-NoProfile', '-Command', script], { maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) {
        reject(err);
        return;
      }
      let drives = [];
      try {
        const parsed = JSON.parse(stdout.toString().trim());
        drives = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
      } catch {}
      resolve(drives);
    });
  });
}

async function handleListDrives(req, res) {
  try {
    const drives = await listRemovableDrives();
    sendJson(res, 200, { drives, appDrive: path.parse(ROOT).root.replace('\\', '').replace('/', '') });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

/**
 * 格式化可移动 U 盘（高风险不可逆操作）
 * 安全护栏：必须 confirm===true、仅允许可移动盘、禁止格式化程序当前所在盘、仅支持 FAT32/exFAT/NTFS。
 */
async function handleFormatDrive(req, res) {
  try {
    const body = await readJson(req);
    if (body.confirm !== true) {
      sendJson(res, 400, { error: '需要确认格式化会清空所有数据' });
      return;
    }
    const letter = String(body.driveLetter || '').replace(':', '').trim().toUpperCase();
    const fileSystem = String(body.fileSystem || '').toUpperCase();
    if (!/^[A-Z]$/.test(letter)) {
      sendJson(res, 400, { error: 'U盘盘符无效' });
      return;
    }
    if (!['FAT32', 'exFAT', 'NTFS'].includes(fileSystem)) {
      sendJson(res, 400, { error: '不支持的文件系统' });
      return;
    }

    const appRoot = path.parse(ROOT).root.replace('\\', '').replace('/', '');
    if (letter === appRoot) {
      sendJson(res, 400, { error: '不能格式化正在运行转换器的 U 盘，请先复制到其他 U 盘再格式化' });
      return;
    }

    const drives = await listRemovableDrives();
    const target = drives.find((d) => String(d.DeviceID).replace(':', '').toUpperCase() === letter);
    if (!target) {
      sendJson(res, 400, { error: '目标不是可移动 U 盘' });
      return;
    }

    let label = String(body.volumeLabel || 'MUSIC').replace(/[<>:"/\\|?*]+/g, '').trim().slice(0, 11);
    if (!label) label = 'MUSIC';
    const formatExe = path.join(process.env.SystemRoot || '', 'System32', 'format.com');

    await new Promise((resolve, reject) => {
      execFile(
        formatExe,
        [`${letter}:`, `/FS:${fileSystem}`, '/Q', '/Y', `/V:${label}`],
        { timeout: 180000, maxBuffer: 8 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err) {
            reject(new Error((stderr || stdout || '').toString().slice(-600) || err.message));
          } else {
            resolve();
          }
        }
      );
    });

    sendJson(res, 200, { ok: true, drive: `${letter}:`, fileSystem });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

async function handleUpload(req, res, query) {
  try {
    const name = query.name || 'audio.bin';
    const bitrate = Math.max(64, Math.min(320, parseInt(query.bitrate, 10) || 320));
    const output = query.output || '';
    const onDuplicate = query.onDuplicate || 'ask';
    const outName = outputNameFor(name);
    const body = await readBody(req);
    const lockKey = path.resolve(output || '') + '|' + outName;
    await withOutputLock(lockKey, async () => {
      if (output && onDuplicate !== 'overwrite' && fs.existsSync(path.join(path.resolve(output), outName))) {
        sendJson(res, 409, { code: 'DUPLICATE', outputName: outName });
        return;
      }
      const { out } = await convertBuffer(name, body, bitrate);
      if (output) saveOutputFile(path.resolve(output), outName, out);
      sendMp3(res, out, outName);
    });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

async function handleConvertPath(req, res) {
  try {
    const body = await readJson(req);
    const bitrate = Math.max(64, Math.min(320, parseInt(body.bitrate, 10) || 320));
    const output = body.output || '';
    const onDuplicate = body.onDuplicate || 'ask';
    const full = path.resolve(body.path || '');
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      sendJson(res, 404, { error: '文件不存在' });
      return;
    }
    const outName = outputNameFor(path.basename(full));
    const fileData = fs.readFileSync(full);
    const lockKey = path.resolve(output || '') + '|' + outName;
    await withOutputLock(lockKey, async () => {
      if (output && onDuplicate !== 'overwrite' && fs.existsSync(path.join(path.resolve(output), outName))) {
        sendJson(res, 409, { code: 'DUPLICATE', outputName: outName });
        return;
      }
      const { out } = await convertBuffer(path.basename(full), fileData, bitrate);
      if (output) saveOutputFile(path.resolve(output), outName, out);
      sendMp3(res, out, outName);
    });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

async function handleWatch(req, res) {
  try {
    const body = await readJson(req);
    const rawPath = String(body.path || '').trim();
    if (!rawPath) {
      sendJson(res, 400, { error: '请选择音乐文件夹或U盘根目录' });
      return;
    }
    const dir = path.resolve(rawPath);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      sendJson(res, 404, { error: '文件夹或U盘根目录不存在' });
      return;
    }
    const outputDir = path.resolve(body.outputDir || path.join(dir, 'MP3'));
    startWatcher(dir, outputDir);
    sendJson(res, 200, { path: dir, outputDir });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

async function handleUnwatch(req, res) {
  try {
    const body = await readJson(req);
    const dir = path.resolve(body.path || '');
    stopWatcher(dir);
    sendJson(res, 200, { ok: true });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

function handleWatchStatus(req, res) {
  sendJson(res, 200, { watches: watchStatus() });
}

async function handleScan(req, res) {
  try {
    const body = await readJson(req);
    const rawPath = String(body.path || '').trim();
    if (!rawPath) {
      sendJson(res, 400, { error: '请选择音乐文件夹或U盘根目录' });
      return;
    }
    const dir = path.resolve(rawPath);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      sendJson(res, 404, { error: '文件夹或U盘根目录不存在' });
      return;
    }
    sendJson(res, 200, { path: dir, files: scanFolder(dir) });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

let pickInProgress = false;

/** 调用 PowerShell Windows Forms 弹出原生文件夹选择对话框（同时只允许打开一个窗口） */
function handlePickFolder(req, res) {
  if (pickInProgress) {
    sendJson(res, 409, { error: '文件夹选择窗口已打开' });
    return;
  }
  pickInProgress = true;
  const script = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms",
    "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
    "$d.Description = '选择音乐文件夹'",
    "$d.ShowNewFolderButton = $false",
    "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }",
  ].join('; ');
  execFile(
    'powershell.exe',
    ['-NoProfile', '-Sta', '-Command', script],
    { windowsHide: true, maxBuffer: 1024 * 1024 },
    (err, stdout) => {
      pickInProgress = false;
      if (err) {
        sendJson(res, 500, { error: err.message });
        return;
      }
      const lines = stdout.toString().trim().split(/\r?\n/).filter(Boolean);
      sendJson(res, 200, { path: lines.length ? lines[lines.length - 1] : null });
    }
  );
}

/** 静态文件服务：校验路径始终位于 PUBLIC 目录内，防止目录穿越攻击 */
function serveStatic(req, res) {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    let filePath = pathname === '/' ? path.join(PUBLIC, 'index.html') : path.join(PUBLIC, pathname.replace(/^\/+/, ''));
    filePath = path.resolve(filePath);
    if (!filePath.startsWith(PUBLIC + path.sep) && filePath !== path.join(PUBLIC, 'index.html')) {
      sendJson(res, 403, { error: 'forbidden' });
      return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      sendJson(res, 404, { error: 'not found' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const data = fs.readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
    });
    res.end(data);
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

// HTTP API 路由分发：/api/convert（上传流转换）、/api/convert-path（本地路径转换）、监听、U 盘与健康检查
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST' && url.pathname === '/api/convert') {
    handleUpload(req, res, Object.fromEntries(url.searchParams));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/convert-path') {
    handleConvertPath(req, res);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/scan') {
    handleScan(req, res);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/watch') {
    handleWatch(req, res);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/unwatch') {
    handleUnwatch(req, res);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/watch/status') {
    handleWatchStatus(req, res);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/pick-folder') {
    handlePickFolder(req, res);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/drives') {
    handleListDrives(req, res);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/format') {
    handleFormatDrive(req, res);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/apps') {
    sendJson(res, 200, { apps: appCandidates() });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/health') {
    sendJson(res, 200, { ok: true });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/ip') {
    sendJson(res, 200, { ip: getLanIp(), port: server.address().port });
    return;
  }
  serveStatic(req, res);
});

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

/** 启动 HTTP 服务：端口被占用时从 17890 自动递增重试（最多 10 次），并将实际端口写入 port.txt */
function startServer(attempt) {
  const port = attempt > 10 ? null : PORT + attempt;
  if (!port) {
    console.error('No free port available');
    return;
  }
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`Port ${port} busy, trying ${port + 1}...`);
      startServer(attempt + 1);
    } else {
      console.error(err);
    }
  });
  server.listen(port, '0.0.0.0', () => {
    const actualPort = server.address().port;
    fs.writeFileSync(path.join(ROOT, 'port.txt'), String(actualPort), 'utf8');
    const ip = getLanIp();
    console.log(`MusicConverter Pro running at http://127.0.0.1:${actualPort}`);
    console.log(`LAN access: http://${ip}:${actualPort}`);
  });
}

startServer(0);

/**
 * 音乐转换器 Pro（纯浏览器网页版）主界面逻辑
 *
 * 主要职责：
 * - 文件接入：拖拽文件/嵌套文件夹、点击选择、Ctrl+V 粘贴（在首个 await 前同步快照 DataTransfer）
 * - 本地解密：调用 globalThis.MCKgm（酷狗）与 globalThis.MCDecrypt（网易云 / QQ 音乐）
 * - 引擎调度：驱动 /ffmpeg-worker.js 顺序转码，内置崩溃自动销毁重建与每 20 首周期回收
 * - 文件导出：支持 File System Access API 直写本地文件夹/U 盘（含同名重复弹窗），不支持时回退逐个下载
 * - 辅助工具：车载 U 盘文件系统推荐（FAT32 / exFAT）与暗色模式持久化
 */
(function () {
  'use strict';

  // ---- DOM 节点引用 ----
  const drop = document.getElementById('drop');
  const fileInput = document.getElementById('fileInput');
  const filesEl = document.getElementById('files');
  const statusEl = document.getElementById('status');
  const convertBtn = document.getElementById('convertBtn');
  const pauseBtn = document.getElementById('pauseBtn');
  const resumeBtn = document.getElementById('resumeBtn');
  const clearBtn = document.getElementById('clearBtn');
  const saveAllBtn = document.getElementById('saveAllBtn');
  const saveSelectedBtn = document.getElementById('saveSelectedBtn');
  const selectAllBtn = document.getElementById('selectAllBtn');
  const deselectAllBtn = document.getElementById('deselectAllBtn');
  const engineWrap = document.getElementById('engineWrap');
  const engineBar = document.getElementById('engineBar');
  const engineText = document.getElementById('engineText');
  const progressWrap = document.getElementById('progressWrap');
  const progressBar = document.getElementById('progressBar');
  const progressText = document.getElementById('progressText');
  const themeBtn = document.getElementById('themeBtn');
  const bitrateSelect = document.getElementById('bitrate');
  const carSelect = document.getElementById('carSelect');
  const seriesSelect = document.getElementById('seriesSelect');
  const fsBadge = document.getElementById('fsBadge');
  const carAdvice = document.getElementById('carAdvice');
  const dupModal = document.getElementById('dupModal');
  const dupList = document.getElementById('dupList');
  const dupAllSkipBtn = document.getElementById('dupAllSkipBtn');
  const dupAllOverwriteBtn = document.getElementById('dupAllOverwriteBtn');
  const toastEl = document.getElementById('toast');

  // 支持的音频扩展名正则（包含 5 个 QQ 音乐十六进制扩展别名与 .kgg 提示识别）
  const SUPPORTED_NAME = /\.(?:kgma|kgm|vpr|flac|mp3|wav|ogg|opus|m4a|aac|ape|wv|dsf|dff|amr|aif|aiff|aifc|mka|mp4|webm|ac3|dts|tta|caf|ncm|uc|uc!|qmc0|qmc2|qmc3|qmc4|qmc6|qmc8|qmcflac|qmcogg|mflac|mflac0|mgg|mgg0|mggl|mgg1|mmp4|tkm|bkcmp3|bkcm4a|bkcflac|bkcwav|bkcape|bkcogg|bkcwma|666c6163|6d7033|6f6767|6d3461|776176|kgg)$/i;

  // ---- 队列与转换状态 ----
  const items = [];
  let converting = false;
  let paused = false;
  let totalToConvert = 0;
  let doneCount = 0;
  let failCount = 0;
  let skipCount = 0;
  let toastTimer = null;

  // ---- FFmpeg Worker 调度与内存回收状态 ----
  let worker = null;
  let engineReady = false;
  let hasLoadedOnce = false;
  let jobsSinceRecycle = 0;
  // 每处理 20 首主动重建 Worker，释放 WASM 线性内存与内部参数泄漏，保障 200+ 首队列稳定
  const RECYCLE_EVERY = 20;
  let reqSeq = 1;
  const pendingWorker = new Map();
  let currentJobPercent = 0;

  // ---- 文件夹保存时的同名重复弹窗状态 ----
  let dupResolve = null;
  let duplicates = [];

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function formatSize(bytes) {
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function getExt(name) {
    const idx = name.lastIndexOf('.');
    return idx >= 0 ? name.slice(idx).toLowerCase() : '';
  }

  function outputName(name) {
    return name.replace(/\.[^.]+$/, '') + '.mp3';
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function showToast(text) {
    toastEl.textContent = text;
    toastEl.hidden = false;
    toastEl.classList.remove('hide');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add('hide');
      setTimeout(() => { toastEl.hidden = true; }, 300);
    }, 3200);
  }

  /** 检测错误文本是否属于 WebAssembly 运行时致命崩溃 */
  function isWasmCrashMessage(msg) {
    return /memory access out of bounds|unreachable|out of memory|table index is out of bounds/i.test(String(msg || ''));
  }

  /** 终止当前 Worker 并重置状态，用于定期回收内存或从 WASM 崩溃中恢复 */
  function resetWorker() {
    if (worker) {
      try {
        worker.terminate();
      } catch {}
    }
    worker = null;
    engineReady = false;
    jobsSinceRecycle = 0;
    for (const entry of pendingWorker.values()) {
      entry.reject(new Error('转换引擎已重置'));
    }
    pendingWorker.clear();
  }

  /** 懒加载并复用 FFmpeg 转码 Worker，统一分发进度与结果消息 */
  function getWorker() {
    if (worker) return worker;
    worker = new Worker('/ffmpeg-worker.js?v=2');
    worker.onmessage = ({ data }) => {
      if (!data) return;
      if (data.type === 'load-progress') {
        if (hasLoadedOnce) return;
        const pct = data.total ? Math.min(100, Math.round((data.loaded / data.total) * 100)) : 0;
        engineWrap.hidden = false;
        engineBar.style.width = pct + '%';
        const mb = (data.loaded / 1024 / 1024).toFixed(1);
        const totalMb = data.total ? (data.total / 1024 / 1024).toFixed(1) : '?';
        engineText.textContent = data.total
          ? `首次加载转换引擎 ${pct}%（${mb}/${totalMb} MB）`
          : `首次加载转换引擎 ${mb} MB`;
        return;
      }
      if (data.type === 'job-progress') {
        currentJobPercent = Math.max(0, Math.min(100, Math.round(data.progress * 100)));
        updateProgress();
        return;
      }
      const entry = pendingWorker.get(data.id);
      if (!entry) return;
      pendingWorker.delete(data.id);
      if (data.type === 'error') {
        const err = new Error(data.message || '转码失败');
        err.wasmCrashed = !!data.wasmCrashed || isWasmCrashMessage(data.message);
        entry.reject(err);
      } else {
        entry.resolve(data);
      }
    };
    worker.onerror = (event) => {
      const err = new Error(event.message || '转换引擎运行异常');
      err.wasmCrashed = true;
      for (const entry of pendingWorker.values()) entry.reject(err);
      pendingWorker.clear();
      resetWorker();
    };
    return worker;
  }

  /** 以 Promise 方式向 Worker 发送消息（支持 Transferable 零拷贝转移） */
  function callWorker(payload, transfer) {
    return new Promise((resolve, reject) => {
      const id = reqSeq++;
      pendingWorker.set(id, { resolve, reject });
      getWorker().postMessage({ ...payload, id }, transfer || []);
    });
  }

  /** 确保 FFmpeg 引擎就绪；仅在首次加载时展示 32 MB 下载进度条 */
  async function ensureEngine() {
    if (engineReady) return;
    if (!hasLoadedOnce) {
      engineWrap.hidden = false;
      engineBar.style.width = '0%';
      engineText.textContent = '正在首次加载转换引擎...';
    }
    try {
      await callWorker({ type: 'load', silent: hasLoadedOnce });
      engineReady = true;
      if (!hasLoadedOnce) {
        hasLoadedOnce = true;
        engineBar.style.width = '100%';
        engineText.textContent = '转换引擎已就绪';
        setTimeout(() => {
          if (engineReady) engineWrap.hidden = true;
        }, 900);
      }
    } catch (err) {
      engineWrap.hidden = true;
      throw err;
    }
  }

  function addItem(file) {
    const exists = items.some(
      (item) => item.file.name === file.name && item.file.size === file.size && item.file.lastModified === file.lastModified
    );
    if (exists) return false;
    items.push({
      file,
      status: 'ready',
      error: '',
      blob: null,
      url: '',
      selected: false,
    });
    return true;
  }

  function addFiles(fileList) {
    let added = 0;
    for (const file of Array.from(fileList || [])) {
      if (!SUPPORTED_NAME.test(file.name)) continue;
      if (addItem(file)) added++;
    }
    render();
    return added;
  }

  /** 递归遍历拖拽/粘贴的文件夹 Entry，收集全部受支持音频文件 */
  async function walkEntry(entry) {
    let added = 0;
    if (entry.isFile) {
      const file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
      if (file && SUPPORTED_NAME.test(file.name) && addItem(file)) added++;
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      while (true) {
        const batch = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
        if (batch.length === 0) break;
        for (const child of batch) added += await walkEntry(child);
      }
    }
    return added;
  }

  /**
   * 统一处理拖放与粘贴事件中的文件/文件夹
   * 注意：必须在首次 await 前同步提取 files 和 webkitGetAsEntry() 快照，
   * 否则浏览器会在异步挂起后清空 DataTransfer，导致多选仅导入第一首。
   */
  async function addFromDataTransfer(dataTransfer) {
    const before = items.length;
    // 必须在第一次 await 前同步快照 DataTransfer，防止浏览器清空后续文件。
    const fileSnapshot = Array.from(dataTransfer.files || []);
    const transferItems = Array.from(dataTransfer.items || []);
    const entrySnapshot = [];
    for (const item of transferItems) {
      const itemFile = item.kind === 'file' && item.getAsFile ? item.getAsFile() : null;
      if (
        itemFile &&
        !fileSnapshot.some(
          (f) => f.name === itemFile.name && f.size === itemFile.size && f.lastModified === itemFile.lastModified
        )
      ) {
        fileSnapshot.push(itemFile);
      }
      const entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
      if (entry) entrySnapshot.push(entry);
    }
    for (const entry of entrySnapshot) {
      await walkEntry(entry);
    }
    addFiles(fileSnapshot);
    const added = items.length - before;
    if (added > 0) {
      setStatus(`已加入 ${added} 首歌曲`);
    } else if (fileSnapshot.length > 0 || entrySnapshot.length > 0) {
      setStatus('没有找到支持转换的音乐文件');
    }
    return added;
  }

  /** 按扩展名执行私有格式解密；普通音频直接原样送入 FFmpeg */
  function decryptIfNeeded(name, bytes) {
    let ext = getExt(name);
    if (ext === '.kgg') {
      throw new Error('KGG 格式需要酷狗账号数据库，暂无法通用解密');
    }
    if (ext === '.kgma' || ext === '.kgm' || ext === '.vpr') {
      const decrypted = globalThis.MCKgm.decryptBuffer(bytes);
      return { ext: '.' + globalThis.MCKgm.inferFormat(decrypted), data: decrypted };
    }
    const other = globalThis.MCDecrypt.decryptEncrypted(ext, bytes);
    if (other) {
      return { ext: '.' + other.ext, data: other.data };
    }
    return { ext: ext || '.bin', data: bytes };
  }

  function updateProgress() {
    const total = totalToConvert;
    const finished = doneCount + failCount + skipCount;
    const partial = converting && finished < total ? currentJobPercent / 100 : 0;
    const pct = total ? Math.min(100, Math.round(((finished + partial) / total) * 100)) : 0;
    progressWrap.hidden = total === 0;
    progressBar.style.width = pct + '%';
    progressText.textContent = `${doneCount}/${total} 成功`;
  }

  function render() {
    filesEl.innerHTML = '';
    items.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'file';

      if (item.status === 'done') {
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = !!item.selected;
        check.addEventListener('change', () => {
          item.selected = check.checked;
          render();
        });
        row.append(check);
      }

      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = item.file.name;
      name.title = item.file.name;

      const size = document.createElement('div');
      size.className = 'size';
      size.textContent = formatSize(item.file.size);

      const badge = document.createElement('div');
      badge.className = 'badge ' + item.status;
      if (item.status === 'ready') badge.textContent = '待转换';
      if (item.status === 'converting') badge.textContent = '转换中';
      if (item.status === 'done') badge.textContent = '完成';
      if (item.status === 'error') badge.textContent = '失败';
      if (item.status === 'skipped') badge.textContent = '已跳过';

      row.append(name, size, badge);

      if (item.status === 'error') {
        const error = document.createElement('div');
        error.className = 'badge error';
        error.textContent = item.error.slice(0, 120);
        error.title = item.error;
        row.append(error);
        if (!converting) {
          const retry = document.createElement('button');
          retry.className = 'save-as';
          retry.textContent = '重试';
          retry.addEventListener('click', () => retryItem(item));
          row.append(retry);

          const skip = document.createElement('button');
          skip.className = 'save-as';
          skip.textContent = '跳过';
          skip.addEventListener('click', () => {
            item.status = 'skipped';
            render();
          });
          row.append(skip);
        }
      }

      if (item.status === 'done') {
        if (window.showSaveFilePicker) {
          const saveAs = document.createElement('button');
          saveAs.className = 'save-as';
          saveAs.textContent = '保存为';
          saveAs.addEventListener('click', () => saveItem(item));
          row.append(saveAs);
        }
        const link = document.createElement('a');
        link.className = 'download';
        link.href = item.url;
        link.download = outputName(item.file.name);
        link.textContent = '下载';
        row.append(link);
      } else if (!converting) {
        const remove = document.createElement('button');
        remove.className = 'remove';
        remove.textContent = '×';
        remove.addEventListener('click', () => {
          if (item.url) URL.revokeObjectURL(item.url);
          items.splice(index, 1);
          render();
        });
        row.append(remove);
      }

      filesEl.append(row);
    });

    const readyCount = items.filter((it) => it.status === 'ready').length;
    const completedCount = items.filter((it) => it.status === 'done' && it.blob).length;
    const selectedCount = items.filter((it) => it.status === 'done' && it.blob && it.selected).length;

    convertBtn.disabled = converting || readyCount === 0;
    saveAllBtn.disabled = converting || completedCount === 0;
    saveSelectedBtn.disabled = converting || selectedCount === 0;
    selectAllBtn.disabled = converting || completedCount === 0;
    deselectAllBtn.disabled = converting || selectedCount === 0;
    pauseBtn.disabled = !converting || paused;
    resumeBtn.disabled = !converting || !paused;
    clearBtn.disabled = converting;
  }

  /** 转换单首歌曲（解密 -> 必要时回收/加载 Worker -> 转码 -> 生成可下载 Blob） */
  async function convertOne(item, bitrate) {
    currentJobPercent = 0;
    item.status = 'converting';
    item.error = '';
    if (item.url) {
      URL.revokeObjectURL(item.url);
      item.url = '';
    }
    item.blob = null;
    render();
    setStatus('正在转换 ' + item.file.name);

    try {
      if (jobsSinceRecycle >= RECYCLE_EVERY) {
        resetWorker();
      }
      const rawBuf = new Uint8Array(await item.file.arrayBuffer());
      const { ext, data } = decryptIfNeeded(item.file.name, rawBuf);
      await ensureEngine();
      jobsSinceRecycle++;
      const transferable = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
        ? data
        : data.slice();
      const result = await callWorker(
        { type: 'convert', name: item.file.name, ext, data: transferable, bitrate },
        [transferable.buffer]
      );
      const mp3Bytes = result.data instanceof Uint8Array ? result.data : new Uint8Array(result.data);
      item.blob = new Blob([mp3Bytes], { type: 'audio/mpeg' });
      item.url = URL.createObjectURL(item.blob);
      item.status = 'done';
      doneCount++;
      return true;
    } catch (err) {
      if (err && (err.wasmCrashed || isWasmCrashMessage(err.message))) {
        resetWorker();
      }
      item.status = 'error';
      item.error = err && err.message ? err.message : String(err);
      failCount++;
      return false;
    } finally {
      currentJobPercent = 0;
      updateProgress();
      render();
    }
  }

  /** 顺序批量转换队列中全部“待转换”歌曲（支持歌曲间隙暂停/继续） */
  async function convertAll() {
    if (converting) return;
    const pending = items.filter((item) => item.status === 'ready');
    if (pending.length === 0) return;

    converting = true;
    paused = false;
    totalToConvert = pending.length;
    doneCount = 0;
    failCount = 0;
    skipCount = 0;
    const bitrate = Number(bitrateSelect.value) || 320;
    render();
    updateProgress();

    for (const item of pending) {
      while (paused) {
        setStatus('已暂停，等待继续');
        await sleep(200);
      }
      await convertOne(item, bitrate);
    }

    converting = false;
    paused = false;
    progressWrap.hidden = true;
    render();
    setStatus(doneCount === totalToConvert ? '全部完成' : `${doneCount} 个完成，${failCount} 个失败`);
    if (doneCount === totalToConvert && doneCount > 0) {
      showToast(`全部转换完成，共 ${doneCount} 个 MP3`);
    }
  }

  async function retryItem(item) {
    if (converting) return;
    converting = true;
    paused = false;
    totalToConvert = 1;
    doneCount = 0;
    failCount = 0;
    skipCount = 0;
    const bitrate = Number(bitrateSelect.value) || 320;
    render();
    updateProgress();
    await convertOne(item, bitrate);
    converting = false;
    progressWrap.hidden = true;
    render();
    setStatus(item.status === 'done' ? '重试成功' : '重试失败');
    if (item.status === 'done') showToast('重试成功：' + outputName(item.file.name));
  }

  async function saveItem(item) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: outputName(item.file.name),
        types: [{ description: 'MP3 音频', accept: { 'audio/mpeg': ['.mp3'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(item.blob);
      await writable.close();
      setStatus('已保存 ' + outputName(item.file.name));
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      setStatus('保存失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  function renderDuplicateList() {
    dupList.innerHTML = '';
    duplicates.forEach((dup, index) => {
      const row = document.createElement('div');
      row.className = 'dup-item';
      const name = document.createElement('div');
      name.className = 'dup-name';
      name.textContent = dup.outputName;
      const skipBtn = document.createElement('button');
      skipBtn.className = 'ghost';
      skipBtn.textContent = '跳过';
      skipBtn.disabled = !!dup.choice;
      skipBtn.addEventListener('click', () => setDupChoice(index, 'skip'));
      const overBtn = document.createElement('button');
      overBtn.textContent = '覆盖';
      overBtn.disabled = !!dup.choice;
      overBtn.addEventListener('click', () => setDupChoice(index, 'overwrite'));
      row.append(name, skipBtn, overBtn);
      dupList.append(row);
    });
  }

  function setDupChoice(index, choice) {
    duplicates[index].choice = choice;
    renderDuplicateList();
    if (duplicates.every((d) => d.choice)) {
      dupModal.hidden = true;
      if (dupResolve) { dupResolve(true); dupResolve = null; }
    }
  }

  function setAllDupChoices(choice) {
    for (const dup of duplicates) dup.choice = choice;
    renderDuplicateList();
    dupModal.hidden = true;
    if (dupResolve) { dupResolve(true); dupResolve = null; }
  }

  function promptDuplicates() {
    if (duplicates.length === 0) return Promise.resolve();
    renderDuplicateList();
    dupModal.hidden = false;
    return new Promise((resolve) => { dupResolve = resolve; });
  }

  /**
   * 批量保存到本地目录或 U 盘：
   * - Chrome / Edge：通过 showDirectoryPicker 检测同名 MP3 并弹出重复处理弹窗；
   * - Firefox / Safari / 移动端：自动回退为顺序触发浏览器下载。
   */
  async function saveToFolder(selectedOnly) {
    const targets = selectedOnly
      ? items.filter((it) => it.status === 'done' && it.blob && it.selected)
      : items.filter((it) => it.status === 'done' && it.blob);
    if (targets.length === 0) return;

    if (!window.showDirectoryPicker) {
      for (const item of targets) {
        const a = document.createElement('a');
        a.href = item.url;
        a.download = outputName(item.file.name);
        document.body.append(a);
        a.click();
        a.remove();
        await sleep(250);
      }
      setStatus(`已触发下载 ${targets.length} 个文件`);
      return;
    }

    try {
      const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      duplicates = [];
      const fresh = [];

      for (const item of targets) {
        const outName = outputName(item.file.name);
        let exists = false;
        try {
          await dirHandle.getFileHandle(outName, { create: false });
          exists = true;
        } catch {}
        if (exists) {
          duplicates.push({ item, outputName: outName, choice: null });
        } else {
          fresh.push(item);
        }
      }

      if (duplicates.length > 0) await promptDuplicates();

      const toWrite = [...fresh];
      let skipped = 0;
      for (const dup of duplicates) {
        if (dup.choice === 'overwrite') toWrite.push(dup.item);
        else skipped++;
      }
      duplicates = [];

      let saved = 0;
      for (const item of toWrite) {
        const fileHandle = await dirHandle.getFileHandle(outputName(item.file.name), { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(item.blob);
        await writable.close();
        saved++;
      }
      setStatus(skipped > 0 ? `已保存 ${saved} 个文件，跳过 ${skipped} 个重复文件` : `已保存 ${saved} 个文件到所选文件夹`);
      if (saved > 0) showToast(`已保存 ${saved} 个 MP3`);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      setStatus('保存失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  function applyTheme(dark) {
    document.body.classList.toggle('dark', dark);
    themeBtn.textContent = dark ? '亮色模式' : '暗色模式';
    try {
      localStorage.setItem('mc-dark', dark ? '1' : '0');
    } catch {}
  }

  // ---- 车载 U 盘文件系统推荐表（根据品牌与具体车型系列判断 FAT32 / exFAT） ----
  const CAR_FORMATS = {
    通用: { fs: 'FAT32', text: '推荐 FAT32，绝大多数车载都能识别' },
    大众: { fs: 'FAT32', text: '推荐 FAT32，兼容性最好' },
    本田: { fs: 'FAT32', text: '推荐 FAT32，兼容性最好' },
    丰田: { fs: 'FAT32', text: '推荐 FAT32，兼容性最好' },
    比亚迪: { fs: 'FAT32', text: '推荐 FAT32，兼容性最好' },
    特斯拉: { fs: 'exFAT', text: '推荐 exFAT，支持大文件' },
    BBA: { fs: 'exFAT', text: '推荐 exFAT，新款车机支持更好' },
    国产新能源: { fs: 'exFAT', text: '推荐 exFAT，支持大文件' },
    老式车机: { fs: 'FAT32', text: '老车机必须用 FAT32，否则可能不识别' },
    其他: { fs: 'FAT32', text: '不确定时选 FAT32 最稳' },
  };

  const CAR_SERIES = {
    通用: [],
    大众: ['不确定/其他', '高尔夫', '朗逸', '宝来', '速腾', '迈腾', '帕萨特', '途观', '途昂', '探岳', 'ID系列'],
    本田: ['不确定/其他', '思域', '雅阁', '飞度', 'CR-V', '缤智', '皓影', '冠道', 'XR-V'],
    丰田: ['不确定/其他', '卡罗拉', '雷凌', '凯美瑞', '亚洲龙', 'RAV4荣放', '汉兰达', '威兰达', '赛那'],
    比亚迪: ['不确定/其他', '秦', '宋', '唐', '汉', '元', '海豚', '海豹', '驱逐舰', '仰望'],
    特斯拉: ['不确定/其他', 'Model 3', 'Model Y', 'Model S', 'Model X', 'Cybertruck'],
    BBA: ['不确定/其他', '奔驰 C', '奔驰 E', '奔驰 GLC', '宝马 3系', '宝马 5系', '宝马 X3', '奥迪 A3', '奥迪 A4', '奥迪 A6', '奥迪 Q5'],
    国产新能源: ['不确定/其他', '蔚来', '理想', '小鹏', '极氪', '问界', '零跑', '深蓝', '埃安', '智己', '小米汽车'],
    老式车机: ['不确定/其他'],
    其他: ['不确定/其他'],
  };

  const EXFAT_SERIES = new Set([
    'ID系列', 'Model 3', 'Model Y', 'Model S', 'Model X', 'Cybertruck',
    '汉', '海豚', '海豹', '驱逐舰', '仰望', '蔚来', '理想', '小鹏',
    '极氪', '问界', '零跑', '深蓝', '埃安', '智己', '小米汽车',
  ]);

  function populateSeries() {
    const series = CAR_SERIES[carSelect.value] || [];
    seriesSelect.innerHTML = '<option value="">选择系列（可选）</option>';
    for (const name of series) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      seriesSelect.append(option);
    }
  }

  function updateCarAdvice() {
    const info = CAR_FORMATS[carSelect.value] || CAR_FORMATS['通用'];
    const series = seriesSelect.value;
    let fs = info.fs;
    let text = info.text;
    if (series && EXFAT_SERIES.has(series)) {
      fs = 'exFAT';
      text = `${series} 属于较新车型，推荐 exFAT，支持大文件`;
    } else if (series && series !== '不确定/其他') {
      text = `${series}：${info.text}`;
    }
    fsBadge.textContent = fs;
    carAdvice.textContent = text;
  }

  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.classList.add('dragover');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
  drop.addEventListener('drop', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    drop.classList.remove('dragover');
    try {
      await addFromDataTransfer(event.dataTransfer);
    } catch (err) {
      setStatus('读取拖入内容失败：' + (err && err.message ? err.message : String(err)));
    }
  });
  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', async (event) => {
    event.preventDefault();
    try {
      await addFromDataTransfer(event.dataTransfer);
    } catch (err) {
      setStatus('读取拖入内容失败：' + (err && err.message ? err.message : String(err)));
    }
  });
  document.addEventListener('paste', async (event) => {
    const transfer = event.clipboardData;
    const hasFiles = transfer && (
      Array.from(transfer.files || []).length > 0 ||
      Array.from(transfer.items || []).some((item) => item.kind === 'file')
    );
    if (!hasFiles) return;
    event.preventDefault();
    try {
      await addFromDataTransfer(transfer);
    } catch (err) {
      setStatus('读取粘贴内容失败：' + (err && err.message ? err.message : String(err)));
    }
  });
  fileInput.addEventListener('change', () => {
    const added = addFiles(fileInput.files);
    if (added > 0) setStatus(`已加入 ${added} 首歌曲`);
    else if (fileInput.files.length > 0) setStatus('没有找到支持转换的音乐文件');
    fileInput.value = '';
  });

  convertBtn.addEventListener('click', convertAll);
  pauseBtn.addEventListener('click', () => {
    if (!converting || paused) return;
    paused = true;
    setStatus('已暂停，当前歌曲转换完成后暂停');
    render();
  });
  resumeBtn.addEventListener('click', () => {
    if (!converting || !paused) return;
    paused = false;
    setStatus('继续转换');
    render();
  });
  selectAllBtn.addEventListener('click', () => {
    for (const item of items) {
      if (item.status === 'done' && item.blob) item.selected = true;
    }
    render();
  });
  deselectAllBtn.addEventListener('click', () => {
    for (const item of items) {
      if (item.status === 'done' && item.blob) item.selected = false;
    }
    render();
  });
  saveAllBtn.addEventListener('click', () => saveToFolder(false));
  saveSelectedBtn.addEventListener('click', () => saveToFolder(true));
  clearBtn.addEventListener('click', () => {
    if (converting) return;
    for (const item of items) {
      if (item.url) URL.revokeObjectURL(item.url);
    }
    items.length = 0;
    setStatus('');
    render();
  });
  themeBtn.addEventListener('click', () => applyTheme(!document.body.classList.contains('dark')));
  dupAllSkipBtn.addEventListener('click', () => setAllDupChoices('skip'));
  dupAllOverwriteBtn.addEventListener('click', () => setAllDupChoices('overwrite'));
  carSelect.addEventListener('change', () => {
    populateSeries();
    updateCarAdvice();
  });
  seriesSelect.addEventListener('change', updateCarAdvice);

  try {
    applyTheme(localStorage.getItem('mc-dark') === '1');
  } catch {}
  populateSeries();
  updateCarAdvice();
  render();
})();

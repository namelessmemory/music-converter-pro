# 功能与代码地图

## 1. 文件级地图

| 文件 | 主要入口 | 修改风险 |
| --- | --- | --- |
| `server.js` | HTTP 路由、转换、监听、输出、盘符工具 | 高 |
| `public/index.html` | 所有 UI 和浏览器状态 | 中高 |
| `decrypt.js` | NCM/UC/QMC 解密 | 高，算法回归会生成损坏音频 |
| `kgm.js` | KGM/KGMA/VPR 解密与容器识别 | 高，涉及查表和字节边界 |
| `打开转换器.vbs` / `.cmd` | 无窗口启动与打开浏览器 | 中，注意端口时序 |
| `停止转换器.cmd` | 按命令行特征终止 Node 服务 | 中，当前会匹配所有 `MusicConverter_Pro/server.js` |
| `ffmpeg.exe` | 音频解码、MP3 编码 | 低改动，高体积 |
| `node/node.exe` | 内置 Node 运行时 | 不要随意升级，需整套回归 |

## 2. 页面功能对应关系

| 用户功能 | 前端实现 | 后端实现 | 关键注意点 |
| --- | --- | --- | --- |
| 拖入文件/文件夹 | `dragover`, `dragleave`, `drop`, `handleDrop()`, `walkEntry()`, `addFromDataTransfer()` | 无 | `DataTransfer` 必须在异步前快照 |
| 点击多选文件 | `#fileInput[multiple]`, `addFiles` | 无 | 文件列表在浏览器内存 |
| 复制后 Ctrl+V | `document.addEventListener('paste')` | 无 | Clipboard 的 item 可能只在事件内有效 |
| 待转换列表 | `items[]`, `render()` | 无 | 刷新页面丢失 |
| 并发转换 | `convertAll()`, 3 个 worker | `/api/convert` 或 `/api/convert-path` | 每首启动一个 FFmpeg 进程 |
| 暂停/继续 | `paused` 轮询，200 ms | 无 | 正在转换的当前文件不会中途停止 |
| 进度条 | `updateProgress()` | 无 | duplicate/skip/error 都会影响最终状态 |
| 失败重试/跳过 | `retryItem()`, 按钮事件 | 复用转换 API | 单首重试有独立状态重置 |
| 同名文件重复处理 | `duplicates[]`, `showDuplicateList()` | 先检查目标是否存在，返回 409 `DUPLICATE` | 先转换，最后统一询问 |
| 强制覆盖 | `resolveDuplicates()` 再次请求 `onDuplicate=overwrite` | 服务端跳过存在检查并写入 | 仅覆盖输出 MP3，不删除源文件 |
| 保存选中/全部 | `saveToFolder()` | 无 | 依赖 File System Access API |
| 单独保存为 | `saveItem()` | 无 | 依赖 `showSaveFilePicker` |
| 自动输出到指定文件夹 | `outputPath` | `saveOutputFile()` | 支持 `<盘符>:\` 根目录 |
| 普通文件夹扫描 | `scanAndAdd()` | `/api/scan`, `scanFolder()` | 递归扫描支持的扩展名 |
| 停止检测 | `#stopScanBtn -> stopWatch()` | `/api/unwatch`（仅后台监听时） | 同时清理浏览器 5 秒轮询和后台监听 |
| 后台持续监听 | `#backgroundWatchCheck` | `/api/watch`, `fs.watch` | 关闭网页后继续，停止服务后丢失 |
| 自动转换新文件 | `#autoConvert` + 5 秒轮询 | 后台监听固定 320 kbps | UI 轮询与后台监听是两个概念 |
| 音乐软件路径预设 | `loadApps()` | `/api/apps`, `appCandidates()` | 优先读取 `KUGOU_MUSIC_DIR`，其他候选由当前用户目录动态生成 |
| 手动选择源/输出目录 | `browseFolderBtn`, `browseOutputBtn` | `/api/pick-folder` + PowerShell WinForms | 选择窗口有单实例锁 |
| U 盘根目录快捷选择 | `loadDrives()`, `sourceDriveRoot`, `outputDriveRoot` | `/api/drives` | 用 `DriveInfo` 枚举可移动盘 |
| U 盘列表刷新 | `#refreshDrivesBtn -> loadDrives()` | `/api/drives` | 重新枚举可移动盘和文件系统 |
| 暗色模式 | `applyTheme()` | 无 | `localStorage` 保存偏好 |
| 手机访问 | `loadLanInfo()` | `/api/ip`, `getLanIp()` | 只返回第一个非回环 IPv4 |
| 车载格式建议 | `CAR_FORMATS`, `CAR_SERIES` | 无 | 规则表在产品层，不在后端 |
| 格式化 U 盘 | `formatDrive()` | `/api/format`, `format.com` | 不可逆，必须二次确认 |
| 全选已转换结果 | `#selectAllBtn` | 无 | 只把 `done` 且有 Blob 的条目设为选中 |
| 取消全选 | `#deselectAllBtn` | 无 | 只清除已完成条目的选中状态 |
| 清空列表 | `#clearBtn` | 无 | 转换中禁用；清理条目并释放已知 Object URL |

## 3. 关键代码：拖入与粘贴

浏览器在大文件异步读取期间可能使 `DataTransfer` 失效。因此正确顺序是“先同步快照，再异步读取”：

```js
const fileSnapshot = Array.from(dataTransfer.files || []);
const transferItems = Array.from(dataTransfer.items || []);
const entrySnapshot = [];

for (const item of transferItems) {
  const file = item.kind === 'file' ? item.getAsFile() : null;
  if (file) fileSnapshot.push(file);
  const entry = item.webkitGetAsEntry?.();
  if (entry) entrySnapshot.push(entry);
}

for (const entry of entrySnapshot) await walkEntry(entry);
addFiles(fileSnapshot);
```

`addItem()` 去重规则：

- 有 `sourcePath`：按完整源路径去重。
- 浏览器 File：按“文件名 + 文件大小”去重。

修改拖放逻辑时至少测试：单个文件、多个文件、整个文件夹、文件夹中多个文件、复制后按 Ctrl+V。

## 4. 关键代码：转换请求

前端根据条目是否有 `sourcePath` 分两路：

```js
if (item.sourcePath) {
  // 本机路径：服务端读取，适合扫描/监听结果
  fetch('/api/convert-path', { method: 'POST', body: JSON.stringify(...) });
} else {
  // 浏览器 File：把字节传给服务端
  fetch('/api/convert?' + params, { method: 'POST', body: item.file });
}
```

不要把两种入口混成一套参数。`convert-path` 让服务端能读取整个目录；`convert` 让浏览器无需暴露真实路径也能上传。

## 5. 关键代码：保存到根目录

```js
function ensureDirectory(dir) {
  const resolved = path.resolve(dir);
  if (fs.existsSync(resolved)) {
    if (!fs.statSync(resolved).isDirectory()) {
      throw new Error('输出路径不是文件夹：' + resolved);
    }
    return resolved;
  }
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}
```

不要再写成“无论是否存在都 `mkdirSync`”。`<盘符>:\` 已经存在，但 Windows 可移动盘根目录对重复创建会报 `EPERM`。

## 6. 关键代码：后台监听

监听不是“每个文件一个 watcher”。实现是：

1. 一个源目录一个 `fs.watch`。
2. 事件只触发防抖定时器。
3. 5 秒后重新扫描整个源目录。
4. `seenFiles` 记录文件大小、mtime、是否稳定、是否转换过。
5. 文件写入开始后，必须等至少 3 秒没有变化才转换。

这能避免读到正在下载的半成品，但也意味着新文件不会“秒转”；正常等待时间由防抖和稳定性检查共同决定。

## 7. 关键代码：输出路径边界

监听时不要把源目录里的输出文件再次当输入。规则必须区分三种情况：

```text
输出目录是源目录的子目录：整个输出目录跳过
输出目录等于源目录：跳过已生成的 .mp3，其他格式仍转换
输出目录在源目录之上：只跳过输出目录里的 .mp3，不跳过源文件
```

这条规则由 `isPathWithin()` 和 `shouldSkipWatchedFile()` 共同实现。改动监听逻辑前先写路径矩阵测试。

## 8. 新增格式的正确入口

新增格式分两类：

1. **普通格式**：把扩展名加入 `server.js:SUPPORTED_EXTS` 和网页 `SUPPORTED_NAME`，确认 FFmpeg 能直接解码即可。
2. **私有加密格式**：先在 `decrypt.js` 中解出真实音频 Buffer，再让 `convertBuffer()` 交给 FFmpeg；不要尝试用 FFmpeg 参数解封装私有格式。

新增时同时检查：

- 文件头/容器识别是否可靠。
- 解密失败是否返回明确错误，不把垃圾数据交给 FFmpeg。
- 是否支持中文文件名和根目录。
- 是否需要在 `README.txt` 和本目录格式文档中声明限制。

## 9. 修改 UI 时的约束

- 页面主入口只有 `public/index.html`，没有单独构建步骤。
- 新增 API 调用必须处理非 2xx 响应和 JSON 错误。
- 任何异步操作之后不要依赖原始 `DataTransfer`。
- 转换中禁止普通“清空”操作破坏正在运行的任务。
- 所有用户可见状态用中文；错误信息尽量包含可以行动的原因。
- 新增按钮要考虑窄屏换行；现有 `.watch-row` 已使用 `flex-wrap`。

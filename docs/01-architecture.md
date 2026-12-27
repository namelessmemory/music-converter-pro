# 系统架构

## 1. 设计总览

系统是单机 Windows Web 工具，没有数据库、没有 npm 依赖、没有云端 API。运行时只有三个主要角色：

```mermaid
flowchart LR
    U[用户浏览器] -->|HTTP/JSON/文件字节| S[server.js]
    S -->|私有格式解密| D[decrypt.js / kgm.js]
    S -->|临时输入/输出| T[系统临时目录]
    S -->|转码进程| F[ffmpeg.exe]
    S -->|直写输出| O[普通文件夹或磁盘根目录]
    W[fs.watch + 定时扫描] --> S
    P[PowerShell / WinForms] --> S
    V[VBS / CMD 启动器] --> N[node.exe + server.js]
```

### 组件职责

| 组件 | 责任 | 不负责 |
| --- | --- | --- |
| `server.js` | HTTP 服务、文件扫描、监听、转换编排、输出、去重、格式化接口 | 浏览器交互细节 |
| `public/index.html` | 全部中文 UI、拖放/粘贴、并发队列、进度、重复处理、保存 | 私有格式算法 |
| `decrypt.js` | NCM、UC/UC!、QMC/MFLAC/MGG 等解密 | FFmpeg 转码 |
| `kgm.js` | KGM/KGMA/VPR 解密和音频容器类型识别 | MP3 编码 |
| `ffmpeg.exe` | 解码、重采样、MP3 编码、元数据/封面映射 | 平台私有封装解密 |
| `node/node.exe` | 运行服务，Windows 无需另装 Node | 处理音频算法本身 |
| PowerShell | 原生文件夹选择、可移动盘枚举、格式化 | 音频转换 |
| `format.com` | 实际执行 U 盘文件系统格式化 | 车机兼容性判断 |

## 2. 文件与数据流

### 浏览器选择本地文件

```text
浏览器 File/Blob
  -> POST /api/convert（原始字节 + query 参数）
  -> readBody() 读成 Buffer
  -> convertBuffer()
  -> 返回 audio/mpeg
  -> 浏览器 Blob / Object URL / 可选保存
```

### 浏览器传入本机路径

```text
扫描或拖入带 sourcePath 的条目
  -> POST /api/convert-path（JSON 路径）
  -> fs.readFileSync()
  -> convertBuffer()
  -> 写输出路径并返回 MP3 字节
```

### 服务端后台监听

```text
POST /api/watch
  -> startWatcher()
  -> fs.watch(source, { recursive: true })
  -> 5 秒防抖
  -> scanAndConvertWatch()
  -> 稳定性检查（mtime 至少 3 秒）
  -> 已存在同名输出则跳过
  -> convertBuffer(..., 320 kbps)
  -> saveOutputFile()
```

## 3. 转换核心

`server.js:convertBuffer(name, inputBuf, bitrate)` 是统一入口，顺序固定：

1. 根据扩展名拒绝 `.kgg`。
2. 对 `.kgm/.kgma/.vpr` 调用 `kgm.decryptBuffer()`，并用文件内容推断真实容器格式。
3. 对 NCM、UC、QMC 系列调用 `decrypt.js:decryptEncrypted()`。
4. 把解密后的数据写入系统临时目录。
5. 调用 FFmpeg 输出临时 `output.mp3`。
6. 将 MP3 读成 Buffer 返回给 API。
7. `finally` 删除临时目录。

这意味着“解密”和“转码”是两层，不允许把平台解密逻辑塞进 FFmpeg 参数，也不应该在前端执行大文件解密。

## 4. 输出与路径模型

关键函数位于 `server.js`：

- `isPathWithin(parent, candidate)`：使用 `path.relative()` 判断路径包含关系，处理盘符根目录和 Windows 路径分隔符。
- `shouldSkipWatchedFile(filePath, source, output)`：避免监听时把输出 MP3 当成新输入；当源和输出都是同一根目录时，只跳过 MP3，不跳过其他待转换格式。
- `outputNameFor(name)`：仅替换最后一个扩展名为 `.mp3`。
- `ensureDirectory(outputDir)`：目录已存在就直接返回，不存在才 `mkdir`。这是 `<盘符>:\` 根目录 `EPERM` 问题的正式修复点。
- `saveOutputFile(outputDir, outName, out)`：确保目录后直接写文件。

重要不变量：

```text
路径存在且是目录 -> 原样返回，绝不重新 mkdir 根目录
路径不存在       -> 创建普通目录
路径存在但是文件 -> 抛错，不覆盖为目录
```

## 5. 并发模型

浏览器端 `CONCURRENCY = 3`，使用共享队列和三个 worker。它控制的是 HTTP 转换请求并发数，不是服务端线程池。

服务端另有 `withOutputLock()`，以“输出目录 + 输出文件名”为 key 串行化同目标写入，减少两个歌曲同时覆盖同一文件的风险。

需要注意：

- 每个转换任务都要启动一个 FFmpeg 子进程。
- 每个任务会临时持有一份输入 Buffer、解密 Buffer、输出 MP3 Buffer。
- 前端还会持有每个完成结果的 Blob 和 Object URL。
- 因此并发 3 是内存与速度的折中，不是越大越好。

## 6. 状态与持久化

| 状态 | 存放位置 | 生命周期 |
| --- | --- | --- |
| 待转换列表、进度、选择状态 | 浏览器内存 | 刷新页面即丢失 |
| 后台监听 Map、seenFiles、定时器 | Node 进程内存 | 服务停止即丢失 |
| HTTP 端口 | `port.txt` | 每次启动服务可更新 |
| 主题偏好 | `localStorage` | 浏览器本地持久化 |
| 服务日志 | Node 进程 stdout/stderr | 仅当前进程可见，不落盘；隐藏启动会丢弃 |
| 转换临时文件 | 系统临时目录 `mc-convert-*` | 单次转换完成后删除 |
| 输出 MP3 | 用户指定目录 | 用户数据，不自动删除 |

没有任务队列持久化，也没有断点续传。不要对外承诺“重启后继续转换”。

## 7. Windows 边界

本项目明确是 Windows 工具，不是跨平台通用应用。原因包括：

- VBS/CMD 启动器。
- PowerShell `FolderBrowserDialog`。
- `System.IO.DriveInfo` 与 `format.com` 格式化。
- `fs.watch(..., { recursive: true })` 的目录监听行为。
- 盘符根目录语义，例如 `<盘符>:\`。

如果要做跨平台版本，应先把路径、启动、盘符、格式化和原生对话框抽象成平台适配层。

## 8. 静态文件边界

`serveStatic()` 只服务 `public/` 下的文件，并通过 `path.resolve()` 和前缀检查阻止目录穿越。新增静态资源时继续使用该函数，不要另开任意文件读取接口。

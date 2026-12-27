# 运行与排障手册

## 1. 启动与停止

### 正常启动

双击：

```text
打开转换器.vbs
```

行为：

1. 用隐藏窗口启动 `node/node.exe server.js`。
2. 等待约 1.5 秒。
3. 读取 `port.txt`。
4. 用默认浏览器打开 `http://127.0.0.1:<port>`。

### 备用启动

```text
打开转换器.cmd
start.bat
```

三个启动器行为不完全相同，VBS 是默认推荐入口。`start.bat` 会显示一个最小化 Node 窗口，排障时可临时使用。

### 停止

双击：

```text
停止转换器.cmd
```

当前实现会查询 Node 进程命令行，终止所有路径或命令行中包含 `MusicConverter_Pro` 且包含 `server.js` 的进程。存在多个副本时，会一起停止。

## 2. 端口与健康检查

默认端口 `17890`，冲突时向后递增。服务成功后写 `port.txt`。

```powershell
Get-Content .\port.txt
$port = (Get-Content .\port.txt -Raw).Trim()
Invoke-RestMethod "http://127.0.0.1:$port/api/health"
```

如果网页打开的是旧页面或端口不对：

1. 先停止服务。
2. 检查 `port.txt`。
3. 直接打开 `http://127.0.0.1:<实际端口>`。
4. 检查是否残留多个 Node 进程。

```powershell
Get-Process node -ErrorAction SilentlyContinue |
  Select-Object Id, Path, StartTime, WorkingSet64
```

## 3. 日志

### 写到哪里

当前版本**没有日志文件、没有请求访问日志，也没有日志轮转**。服务端只在 7 个固定位置向 Node 进程的标准输出（stdout/stderr）打印日志，不会写入程序目录。

隐藏窗口启动时有重要区别：

- `打开转换器.vbs`：隐藏启动 Node，标准输出不可见且未被保存。
- `打开转换器.cmd`：通过隐藏 PowerShell 启动 Node，标准输出不可见且未被保存。
- `start.bat`：在一个最小化命令窗口中启动 Node，恢复该窗口可以看到本次进程启动后的输出。
- 手动在普通终端运行 Node：日志直接显示在终端，最适合排障。

### 如何查看

在 `cmd.exe` 中手动启动：

```bat
cd /d "app\MusicConverter_Pro"
node\node.exe server.js
```

在 Windows PowerShell 5.1 中手动启动：

```powershell
Set-Location 'app\MusicConverter_Pro'
.\node\node.exe .\server.js
```

如果希望临时保留本次输出，可在 `cmd.exe` 中自行重定向：

```bat
cd /d "app\MusicConverter_Pro"
node\node.exe server.js > converter.log 2>&1
```

`converter.log` 是操作者通过 shell 重定向产生的，不是程序内置功能；它不会自动轮转，也没有访问日志。使用 `Ctrl+C` 结束前台 Node 进程后即可查看。

已经由 VBS 或 CMD 隐藏启动的进程，事后无法找回被丢弃的 stdout。需要日志时应先运行 `停止转换器.cmd`，再用手动终端或 `start.bat` 重新启动。

### 日志行及含义

| 日志行 | 含义 |
| --- | --- |
| `Port 17890 busy, trying 17891...` | 当前端口被占用，服务尝试下一个端口 |
| `MusicConverter Pro running at http://127.0.0.1:<port>` | HTTP 服务已在指定本机地址监听 |
| `LAN access: http://<ip>:<port>` | 局域网手机访问地址 |
| `WATCH OK <文件名>.mp3` | 后台监听成功转换并保存了一首歌曲 |
| `WATCH FAIL <文件名>: <stack>` | 后台监听转换失败，随后输出错误堆栈 |
| `No free port available` | `17890` 到 `17900` 共 11 个端口都不可用，进程没有启动成功 |
| Node 错误对象 | 监听过程中出现非端口占用错误；常见于权限、路径或系统调用失败 |

### 哪些操作不会留下服务端记录

- 手动 `/api/convert` 和 `/api/convert-path` 的每次成功/失败不会写 stdout；失败原因只通过 HTTP `500` 的 `error` 字段显示在网页条目中。
- 文件夹扫描 `/api/scan` 没有逐文件日志。
- 文件夹选择器、软件路径探测、可移动盘枚举没有日志。
- U 盘格式化 `/api/format` 没有成功/失败日志；只能看网页状态和系统返回。
- 没有 HTTP 请求访问日志，不能从日志判断谁访问了哪个接口。

## 4. 源路径和输出路径

支持两种形式：

```text
普通文件夹：<盘符>:\Music
盘符根目录：<盘符>:\
```

输入 `<盘符>:` 或 `<盘符>:/` 会在前端规范成 `<盘符>:\`。

输出根目录的硬性规则：

- 根目录已经存在时直接写入。
- 不存在时才创建普通目录。
- 绝不能对 `<盘符>:\` 盲目执行 `mkdirSync()`。

如果看到：

```text
EPERM: operation not permitted, mkdir '<盘符>:\'
```

说明运行的是旧版 `server.js`，或者代码又绕过了 `ensureDirectory()`。修复并重启服务。

## 5. 手动扫描与后台监听
### 开始检测

网页每 5 秒重新扫描当前源路径，把新发现的音频加入列表。勾选“自动转换新文件”时，加入后自动调用转换。

### 后台持续监听

勾选“后台持续监听”后，服务端使用 `fs.watch(..., { recursive: true })` 监视源目录。关闭网页不会停止监听，但停止 Node 进程会停止。

### 两者区别

| 模式 | 执行位置 | 关闭网页后 | 服务重启后 |
| --- | --- | --- | --- |
| 网页 5 秒扫描 | 浏览器 + API | 停止 | 丢失 |
| 后台监听 | Node 服务 | 继续 | 丢失 |

后台监听固定输出 320 kbps。它还会跳过已经存在的同名输出，避免重复转换和循环。

## 6. 拖入、文件夹和复制粘贴

推荐操作：

- 拖一个文件：直接加入。
- 拖多个已选文件：一次加入多首。
- 拖整个文件夹：递归读取其中支持的音频。
- 在资源管理器复制多个文件，到网页按 `Ctrl+V`。

如果只识别到一首：

1. 确认前端使用的是同时快照 `dataTransfer.files` 和 `dataTransfer.items` 的版本。
2. 不要在每个 `webkitGetAsEntry()` 读取后继续依赖原 `DataTransfer`。
3. 刷新页面，确保没有加载旧缓存。

## 7. 同名歌曲处理

转换完成后，页面统一列出所有重复项。用户可以选择：

- 跳过：保留已有 MP3。
- 覆盖：用本次转换结果替换已有 MP3。
- 全部跳过/全部覆盖。

注意：

- 只操作输出 MP3，不删除源文件。
- 前端去重是“同路径或同名+同大小”，不等于音频内容哈希去重。
- 服务端输出锁只避免同一输出目标的并发写，不做内容级去重。

## 8. 中文路径与特殊字符

已经处理的点：

- PowerShell 输出显式 UTF-8。
- Node 使用 `path` 和 Unicode 字符串。
- FFmpeg 使用 `execFile()` 参数数组，避免中文路径被 shell 拆分。
- 静态 URL 使用 `decodeURIComponent()`。
- 文件夹选择窗口使用 `-Sta`。

仍然需要测试：

```text
中文目录/中文文件名.flac
带 空格 的目录/歌曲 (Live) & Demo.kgma
#、%、+、括号、单引号
```

不要在修复时改成手工拼接一个大的命令行字符串。

## 9. 保存与 Object URL

- 转换接口返回 MP3 Blob。
- 前端用 Object URL 提供单首下载。
- `保存选中到...` 和 `全部保存到...` 依赖现代 Chromium 的 File System Access API。
- Edge/Chrome 本地 `http://127.0.0.1` 可用；某些手机浏览器只支持文件上传/下载，不支持目录句柄。
- 清空列表时应对已有 Object URL 调用 `URL.revokeObjectURL()`，避免内存泄漏。

## 10. 格式化 U 盘

使用网页下方“车载U盘格式工具”：

1. 选择品牌和系列，得到 FAT32/exFAT 建议。
2. 选择可移动盘。
3. 选择文件系统。
4. 输入可选卷标。
5. 勾选“我已确认格式化会清空 U 盘所有数据”。
6. 点击“格式化U盘”，再次确认系统弹窗。

不要格式化：

- 程序所在盘。
- 系统盘。
- 正在转换输出的盘。
- 没有备份内容的盘。

格式化失败时先检查写保护、占用进程、盘符是否为可移动盘，以及是否以足够权限运行。

## 11. 常见故障速查

| 现象 | 优先检查 |
| --- | --- |
| 浏览器打不开 | `port.txt`、Node 进程、防火墙 |
| 页面能开但转换失败 | 是否重启了 Node；查看失败条目里的 FFmpeg 错误 |
| `EPERM ... mkdir '<盘符>:\'` | 是否使用最新 `ensureDirectory()` 并重启 |
| 输出目录不生成文件 | 输出路径、写权限、同名重复是否跳过、盘是否在线 |
| 只能拖入一个文件 | 是否在异步前快照 DataTransfer；是否加载旧页面 |
| 选择文件夹后没读取 | `/api/scan` 响应、路径是否存在、中文编码 |
| 后台监听不转换 | 文件是否 3 秒内仍在变化；同名 MP3 是否已存在；按第 3 节手动启动并查看 `WATCH OK/WATCH FAIL` |
| 手机打不开 | 同一 WiFi、Windows 防火墙、显示的 IP 是否正确 |
| 封面丢失 | MP3/ID3 兼容性、源文件是否有封面流、FFmpeg 映射是否成功 |
| 格式化按钮一直灰色 | UI 二次确认未勾选；目标不是可移动盘 |
| 关闭网页后仍运行 | 这是后台监听预期行为；双击停止脚本 |

## 12. 更新与同步清单

```powershell
Set-Location .\app\MusicConverter_Pro

function Get-Sha256Hex([string]$Path) {
  $stream = [System.IO.File]::OpenRead($Path)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { return ([System.BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '') }
  finally { $sha.Dispose(); $stream.Dispose() }
}

# 1. 语法检查
.\node\node.exe --check server.js

# 2. 检查网页脚本能否被解析
.\node\node.exe -e "const fs=require('fs');const h=fs.readFileSync('public/index.html','utf8');const s=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)];new Function(s[0][1]);console.log('OK')"

# 3. 启动服务并做真实转换

# 4. 查看当前应用副本哈希
Get-Sha256Hex .\server.js
Get-Sha256Hex .\public\index.html

# 5. 回到交接包根目录运行完整自检
Set-Location ..\..
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\verify-source.ps1"
```

不要只同步 `public/index.html`。凡是修改后端，也必须同步 `server.js`；修改解密逻辑则连同 `decrypt.js` 或 `kgm.js` 一起同步。

如果要把整个应用复制到另一个位置，只需对新副本运行同一自检脚本，并通过相对路径或 `-SourceRoot` 指向该副本。文档不依赖副本所在的固定目录。

# 测试与验收

## 1. 测试原则

每次改动至少覆盖四层：

1. 语法和静态基线检查。
2. API 与文件系统行为。
3. 浏览器交互。
4. 真实音频产物。

高风险改动必须验证成功和失败路径。页面显示完成不能代替磁盘产物验收。

## 2. 测试目录

所有当前测试均在交接包内：

```text
tests/
  fixtures/              音频、加密样本和二进制固件
  lib/
    config.js            项目相对路径和环境变量
    playwright.js        Playwright/Edge 启动封装
  tmp/                   测试运行时输出
  test-*.js
  make-encrypted-tests.js
```

进入测试目录：

```bat
cd tests
```

运行测试的 Node 使用交接包内副本：

```bat
..\app\MusicConverter_Pro\node\node.exe
```

浏览器测试通过以下环境变量适配不同机器：

- `MC_BASE_URL`：服务地址，默认 `http://127.0.0.1:17890`。
- `PLAYWRIGHT_MODULE`：Node 解析 Playwright 的模块名或模块说明，默认 `playwright`。
- `BROWSER_CHANNEL`：浏览器通道，默认 `msedge`。
- `EDGE_PATH`：可选，仅在需要显式指定浏览器可执行文件时使用。

测试脚本不再包含固定用户目录、固定盘符或固定浏览器安装地址。

## 3. 解密测试

当前文件：

- `test-decrypt.js`
- `test-ncm.js`
- `make-encrypted-tests.js`

它们使用相对路径引用：

```text
..\app\MusicConverter_Pro\decrypt.js
fixtures\um-src\testdata
fixtures\test-tone.wav
fixtures\test.uc
fixtures\test.qmc0
fixtures\test.ncm
```

运行：

```bat
..\app\MusicConverter_Pro\node\node.exe make-encrypted-tests.js
..\app\MusicConverter_Pro\node\node.exe test-decrypt.js
..\app\MusicConverter_Pro\node\node.exe test-ncm.js
```

2026-12-07 实测输出：

```text
ENCRYPTED TEST FILES DONE
qmc0_static ext=mp3 match=true
mflac_map ext=flac match=true
mflac_rc4 ext=flac match=true
mflac0_rc4 ext=flac match=true
uc xor ok=true
ncm ext=wav match=true bytes=176478
```

`make-encrypted-tests.js` 会从 `fixtures/test-tone.wav` 生成或覆盖 `fixtures/test.uc`、`test.qmc0`、`test.ncm`。`fixtures/um-src/testdata` 是固定二进制夹具，当前没有脚本自动重建。

## 4. 当前浏览器测试

以下 9 个脚本已复制到交接包：

| 脚本 | 覆盖内容 | 额外前提 |
| --- | --- | --- |
| `test-pro-drop-filter.js` | 拖入过滤 | 服务可用 |
| `test-pro-duplicate.js` | 409 重复、覆盖、重复弹窗 | 服务可用 |
| `test-pro-features.js` | 多格式、KGG 失败、重试/跳过、暗色、局域网 | 服务可用 |
| `test-pro-pause.js` | 暂停/继续 | 服务可用 |
| `test-pro-toast.js` | 全部完成提示 | 服务可用 |
| `test-pro-usb-tool.js` | 车型建议、可移动盘、格式化按钮状态 | 至少一个可移动盘 |
| `test-pro-watch.js` | 扫描、自动转换、全选/取消全选、停止检测 | 服务可用 |
| `test-pro-root-multiselect.js` | 根目录选项、多文件拖入、多文件粘贴 | 至少一个可移动盘 |
| `test-usb-app-pro.js` | 三文件转换、保存控件、下载 | 服务可用 |

运行单个测试：

```bat
..\app\MusicConverter_Pro\node\node.exe test-pro-drop-filter.js
```

默认服务地址是 `17890`；若服务在其他端口，先设置环境变量，例如：

```bat
set MC_BASE_URL=http://127.0.0.1:17900
```

PowerShell 中等价：

```powershell
$env:MC_BASE_URL = 'http://127.0.0.1:17900'
```

Playwright 必须能被测试目录的 Node 模块搜索路径解析，或在运行前设置：

```bat
set PLAYWRIGHT_MODULE=playwright
```

如果系统 Edge 通道不可用，再通过 `BROWSER_CHANNEL` 或 `EDGE_PATH` 指定其他 Chromium/Edge。

`test-pro-watch.js` 会重建 `tests/tmp/watch-test-in` 和 `watch-test-out`，复制 6 个唯一命名样本，避免输出同名冲突。`test-pro-duplicate.js`、`test-pro-features.js` 也会重建自己的测试输出目录。

## 5. 当前实测结果

在交接包内启动应用副本后，以下 7 个不依赖可移动盘的浏览器测试通过：

```text
test-pro-drop-filter.js      PAGE_ERRORS=[] ROWS=1 NAMES=["song.wav"]
test-pro-duplicate.js        API_ASK=409 DUPLICATE OVERWRITE_OK=true
test-pro-features.js         PAGE_ERRORS=[] SAVED=2 SKIPPED=1 RETRY_SKIP_BUTTONS=2
test-pro-pause.js            PAGE_ERRORS=[] PAUSED_TEXT=已暂停，当前文件转换完成后暂停
test-pro-toast.js            PAGE_ERRORS=[] TOAST=全部转换完成，已保存 6 个 MP3
test-pro-watch.js            PASS=true DONE=6
test-usb-app-pro.js          PAGE_ERRORS=[] DONE=3 SAVE_AS=3 DOWNLOAD=test-tone.mp3 bytes=42884
```

未运行：

- `test-pro-usb-tool.js`：当前没有可移动盘。
- `test-pro-root-multiselect.js`：当前没有可移动盘。

旧版 `test-usb-app.js` 和 `test-usb-drop.js` 依赖已淘汰的静态 USB 页面，没有复制进交接包，也不属于有效验收项。

## 6. 语法检查

在交接包根目录运行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\verify-source.ps1"
```

该脚本会检查：

- `app\MusicConverter_Pro` 是否存在。
- 内置 Node 和 FFmpeg 是否可执行。
- `server.js`、`decrypt.js`、`kgm.js` 的语法。
- `public\index.html` 内嵌脚本语法。
- 4 个核心运行文件的 SHA-256 基线。

## 7. 转换测试矩阵

普通格式：MP3、WAV、FLAC、M4A、APE、OGG/OPUS、DSF/DFF。

私有格式：KGMA、KGM、VPR、NCM、UC/UC!、QMC/MFLAC/MGG 系列。KGG 应明确失败，不能生成损坏 MP3。

路径：中文、空格、括号、`&`、`#`、单引号、普通子目录、可移动盘根目录、源和输出相同目录。

异常：不存在文件、损坏内容、无法识别容器、输出盘拔出、写保护、同名跳过/覆盖、下载中的不稳定文件。

## 8. 可移动盘根目录测试

需要真实可移动盘：

1. 选择小样本。
2. 输出设为某个盘符根目录。
3. 手动转换或调用 `/api/convert-path`。
4. 确认根目录生成 MP3，大小大于 0。
5. 清理测试文件。

预期 HTTP 200，不能出现根目录重复 mkdir 导致的 `EPERM`。

后台监听根目录测试：

1. 源目录指向 `tests\tmp` 下的样本目录。
2. 输出目录指向可移动盘根目录。
3. 调用 `/api/watch`。
4. 等待防抖 5 秒和稳定性检查 3 秒。
5. 确认生成 MP3，再调用 `/api/unwatch`。

## 9. 浏览器自动化关注点

- `pageerror` 必须为空。
- 拖入三个支持音频后有三行。
- 粘贴两个音频后总数增加两个。
- 根目录快捷选择至少存在一个可移动盘；盘符输入应规范化。
- 重复弹窗在批量结束后统一出现。
- 暂停只阻止后续任务，当前 FFmpeg 进程仍会完成。
- 390px、768px、1280px 宽度不能出现控件溢出或文本重叠。

## 10. 输出验收

不要只看 HTTP 状态：

```powershell
$out = '<测试输出文件>.mp3'
if (-not (Test-Path -LiteralPath $out)) { throw '输出不存在' }
$item = Get-Item -LiteralPath $out
if ($item.Length -le 0) { throw '输出为空' }
$item | Select-Object FullName, Length, LastWriteTime
```

用交接包内 FFmpeg 重新读取产物：

```powershell
.\app\MusicConverter_Pro\ffmpeg.exe -v error -i '<测试输出文件>.mp3' -f null -
```

退出码为 0 才说明 FFmpeg 可以解码该 MP3。

## 11. Definition of Done

- [ ] `verify-source.ps1` 在 Windows PowerShell 5.1 通过。
- [ ] 解密测试全部通过。
- [ ] 不依赖可移动盘的当前浏览器测试通过。
- [ ] 至少一个普通格式真实转换成功。
- [ ] 相关私有格式测试成功，或明确记录无法测试。
- [ ] 根目录相关改动在有可移动盘时完成真实盘根验证。
- [ ] 多文件拖入、粘贴、扫描、暂停、重试、重复处理无回归。
- [ ] 更新 `app\MusicConverter_Pro` 的修改和 `docs/08-source-manifest.md` 哈希。
- [ ] 文档中没有新增固定机器路径。

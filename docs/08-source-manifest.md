# 源码清单与版本基线

## 1. 基线信息

- 记录日期：2026-12-27（已补充核心模块中文注释，并新增纯浏览器网页版 `web/`）
- 运行基线：`app\MusicConverter_Pro`（桌面版源码；`ffmpeg.exe` 与 `node\node.exe` 不纳入 Git 仓库）
- 项目根目录：当前仓库根目录
- 所有验证命令使用相对路径；整个仓库可以改名或移动到其他目录。

## 2. 关键文件哈希

| 文件 | 字节 | 最后修改 | SHA-256 |
| --- | ---: | --- | --- |
| `打开转换器.vbs` | 489 | 2026-08-15 22:44:12 | `2099D93E2B766BE43F984C32C63DC0E7D8A52EA39E98326DB0688036EF969C47` |
| `打开转换器.cmd` | 317 | 2026-08-15 22:44:26 | `52B7B0A768C4698AC36CE89DE947B096A707B9EBCA13481A0E4546C1BA7E4516` |
| `start.bat` | 212 | 2026-08-15 22:44:12 | `547D287FDB2B65FF40D306FAFB787FA4DD0B18E42108E3074998D22043F6BEA9` |
| `停止转换器.cmd` | 264 | 2026-08-14 11:43:58 | `B8D2B4EB83992F16E5B4886EF212E488AFE876DF92DEB6D8305C23E8D51723EA` |
| `server.js` | 25,452 | 2026-12-27 | `1C2D9AEDA971AF62565A8D140C1FA51712B9C0933B275DAD1AEA1D7C66F4B53F` |
| `decrypt.js` | 15,712 | 2026-12-27 | `3BEC4922E2B58EE40E5F547ED12498A04327736514B3CCFD540358439B6F02E3` |
| `kgm.js` | 11,288 | 2026-12-27 | `1B386F823E2D09FDF52A0A6C25B51C2FF656AD0C3A649E817AEA3966A06C665C` |
| `public\index.html` | 50,231 | 2026-11-14 14:28:12 | `D80C27A4A19C80D1DC678184E3892AD6571134445FC44D21A42D3C487B5CE591` |
| `README.txt` | 2,526 | 2026-12-07 12:37:52 | `5B66282D1832EB70066B86563AA3244F537C291097BCC7C5F8F54CDAAD7A2407` |
| `ffmpeg.exe` | 102,802,944 | 2026-08-04 14:29:52 | `227AF0691433B703FFC5725E47F7D06EEFC34B4A72E7870E73D30E2CDA483ECF` |
| `node\node.exe` | 91,380,224 | 2026-02-24 09:34:24 | `63C259C81E5D472B5F11C8D506070130CB04A1ECF84B80377A34ED6EC9048088` |

`port.txt` 是运行时文件，不纳入源码基线。

## 3. 文件用途

| 相对路径 | 必需 | 说明 |
| --- | --- | --- |
| `app\MusicConverter_Pro\node\node.exe` | 是 | 便携 Node 运行时 |
| `app\MusicConverter_Pro\ffmpeg.exe` | 是 | 音频解码与 MP3 编码 |
| `app\MusicConverter_Pro\server.js` | 是 | 服务端主程序 |
| `app\MusicConverter_Pro\public\index.html` | 是 | 全部网页 UI |
| `app\MusicConverter_Pro\decrypt.js` | 是 | NCM/UC/QMC 解密 |
| `app\MusicConverter_Pro\kgm.js` | 是 | KGM/KGMA/VPR 解密 |
| `app\MusicConverter_Pro\打开转换器.vbs` | 推荐 | 无窗口启动 |
| `app\MusicConverter_Pro\打开转换器.cmd` | 备用 | CMD 无窗口启动入口 |
| `app\MusicConverter_Pro\start.bat` | 备用 | 保留最小化窗口的排障入口 |
| `app\MusicConverter_Pro\停止转换器.cmd` | 是 | 停止当前转换器 Node 进程 |
| `app\MusicConverter_Pro\README.txt` | 是 | 面向最终用户的使用说明 |

## 4. 验证方法

从交接包根目录运行：

```bat
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\verify-source.ps1"
```

脚本默认检查 `app\MusicConverter_Pro`，使用 .NET SHA256，不依赖 PowerShell 模块搜索顺序。若需要检查另一份应用副本，可显式传入：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\verify-source.ps1" -SourceRoot "<另一份 app\MusicConverter_Pro 路径>"
```

路径参数由操作者提供，项目文档不记录固定机器位置。

## 5. 交接包自检

- `scripts\verify-source.ps1` 是 UTF-8 BOM。
- 已在普通 `cmd.exe` 中的 Windows PowerShell `5.1.26100.8875` 实测，输出“项目自检通过”。
- 自检脚本使用 `System.Security.Cryptography.SHA256`。
- `tests` 是测试资产，不属于上述 11 个运行时文件哈希。

## 6. 版本升级边界

- 升级 Node：重测启动、`fs.watch`、`fetch`、文件系统 API 和所有测试。
- 升级 FFmpeg：重测 MP3 编码、封面、DSD/APE、metadata 和错误输出。
- 修改解密算法：保留 `tests\fixtures` 的已知样本回归集。
- 修改前端：刷新页面确认缓存。
- 修改启动脚本：模拟 17890 到 17900 的连续端口占用。

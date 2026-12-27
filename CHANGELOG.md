# 里程碑记录

本文件只记录影响交接和维护方式的能力节点。项目没有 Git 提交历史，因此日期来自现有交付记录和文件时间，不等同于正式版本号。

## 2026-08-13

- 建立本地 Node HTTP 服务与网页转换界面。
- 接入 KGM/KGMA/VPR 解密器。

## 2026-08-14

- 完成 NCM、UC、QMC/MFLAC/MGG 解密适配和对应测试样本。
- 补充暂停/继续与后台监听基础能力。

## 2026-08-15

- 增加重复文件批量处理、失败重试/跳过、成功提示、暗色模式、车载 U 盘格式建议。
- 固化 Windows 无窗口启动与停止脚本。

## 2026-11-14

- 支持普通文件夹和磁盘根目录作为源/输出路径。
- 修复多选拖入只识别第一首，增加 Ctrl+V 多文件粘贴。
- 增加 `ensureDirectory()`，修复 `<盘符>:\` 根目录重复 mkdir 导致的 `EPERM`。
- 后台监听支持直接写入可移动盘根目录。

## 2026-12-07

- 建立项目级交接包。
- 补全架构、功能代码地图、格式管线、API 与安全、运行排障、决策踩坑、测试验收和源码基线。
- 增加只读源码自检脚本。
- 按审核意见补充日志说明、Windows PowerShell 5.1 兼容、测试资产前提和历史失效测试标识。
- 记录 5 个十六进制扩展名当前只在服务端扫描链路生效，浏览器过滤规则尚未覆盖。
- 将根目录浏览器测试改为使用任意可用的可移动盘，并修正测试脚本中的真源路径。
- 将交接脚本和哈希命令改为 .NET SHA256，规避 Agent 运行时 `PSModulePath` 对 PowerShell 5.1 的模块污染。
- 将完整可运行应用、当前测试脚本和测试样本复制进交接包；运行与测试路径全部改为项目相对路径。
- 应用副本的酷狗目录预设改为 `KUGOU_MUSIC_DIR` 加当前用户目录，移除固定盘符。

## 2026-12-25

- 新增纯浏览器网页版（`web/`）：移植 `kgm.js` 与 `decrypt.js`（内置纯 JS AES-128-ECB 与 PKCS#7 去填充），前端 `SUPPORTED_NAME` 补齐 5 个 QQ 音乐十六进制扩展别名。
- 接入 FFmpeg WebAssembly（`web/public/ffmpeg-worker.js`），实现零上传本地转码、首次下载进度条及 `/vendor/ffmpeg-core.{js,wasm}` 白名单流式代理缓存。
- 部署至 Cloudflare Workers（`music-converter`），绑定自定义域 `https://music.tech-memory.com/`。
- 修复酷狗/网易云 Hi-Res FLAC 内嵌 `90k tbn` 封面重编码导致 FFmpeg 5.1 WASM `memory access out of bounds` 崩溃及队列连锁失败问题：改用 `-map 0:v:0? -c:v copy` 无损拷贝封面，增加 WASM 崩溃自动重建与 `-vn` 回退、每 20 首自动回收 Worker 及 `?v=2` 缓存刷新参数。

## 2026-12-27

- 整理项目为 GitHub 开源仓库 `music-converter-pro`（MIT 协议）。
- 为网页版与桌面版核心源码补充结构化中文注释，涵盖解密算法布局、DataTransfer 快照不变量、WASM 崩溃恢复与 Windows 安全护栏。
- 更新 `.gitignore` 排除便携版 `ffmpeg.exe`、`node/` 与构建/运行临时文件；新增 `package.json`、`LICENSE`，重写根目录 `README.md`，并同步更新 `scripts/verify-source.ps1` 与 `docs/08-source-manifest.md` 的文件大小和 SHA-256 基线。

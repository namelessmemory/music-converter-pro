# MusicConverter Pro（音乐转换器 Pro）

> 纯浏览器 **WebAssembly** 网页版 + **Windows 桌面增强版** 双端音乐格式转换器，支持酷狗 / 网易云 / QQ 音乐私有加密格式本地解密并无损保留封面与标签转换为 MP3。

- **在线体验（纯浏览器本地处理，文件不上传服务器）**：**[https://music.tech-memory.com/](https://music.tech-memory.com/)**
- **开源协议**：MIT License

---

## 双版本对比

| 能力 | 纯浏览器网页版（`web/`） | Windows 桌面增强版（`app/MusicConverter_Pro/`） |
| :--- | :---: | :---: |
| 拖拽文件/嵌套文件夹、点击选择、`Ctrl+V` 粘贴 | 支持 | 支持 |
| 酷狗 / 网易云 / QQ 音乐解密 + 常见音频转 MP3 | 支持（纯 JS + FFmpeg WASM） | 支持（Node.js + 本地 FFmpeg） |
| QQ 音乐 5 个十六进制扩展别名（`.666c6163` 等） | 支持（前后端全链路） | 仅服务端扫描链路支持 |
| 音频文件不上传服务器 | 100% 浏览器本地完成 | 100% 本机运行 |
| 音质选择（128 / 192 / 320 kbps） | 支持 | 支持（后台监听固定 320 kbps） |
| 封面与 ID3v2.3 标签保留 | `-c:v copy` 无损拷贝 | `-c:v mjpeg` 重编码保留 |
| 批量转换稳定机制 | 崩溃自动重建 + 每 20 首回收 Worker | 并发队列 + 写入锁 + 临时目录清理 |
| 暂停 / 继续、失败重试 / 跳过、暗色模式 | 支持 | 支持 |
| 批量写入本地目录 / U 盘并检测同名重复 | Chrome / Edge 支持（其他回退下载） | 支持 |
| 车载 U 盘文件系统推荐（FAT32 / exFAT） | 支持 | 支持 |
| 后台持续监听硬盘文件夹 | 不支持（浏览器沙箱限制） | 支持（`fs.watch` 防抖） |
| 可移动 U 盘枚举与安全格式化 | 不支持（浏览器沙箱限制） | 支持（二次确认 + 防误格保护） |

---

## 支持格式

- **酷狗音乐**：`.kgm`、`.kgma`、`.vpr`（`.kgg` 依赖账号数据库，仅识别提示，暂无法通用解密）
- **网易云音乐**：`.ncm`、`.uc`、`.uc!`
- **QQ 音乐及同类封装**：`.qmc0`、`.qmc2`、`.qmc3`、`.qmc4`、`.qmc6`、`.qmc8`、`.qmcflac`、`.qmcogg`、`.mflac`、`.mflac0`、`.mgg`、`.mgg0`、`.mggl`、`.mgg1`、`.mmp4`、`.tkm`、`.bkcmp3`、`.bkcm4a`、`.bkcflac`、`.bkcwav`、`.bkcape`、`.bkcogg`、`.bkcwma` 及十六进制扩展别名（`.666c6163`、`.6d7033`、`.6f6767`、`.6d3461`、`.776176`）
- **常见音频**：`FLAC`、`MP3`、`WAV`、`OGG`、`OPUS`、`M4A`、`AAC`、`APE`、`WV`、`DSF/DFF`、`AMR`、`AIFF`、`MKA`、`MP4`、`WEBM`、`AC3`、`DTS`、`TTA`、`CAF` 等 FFmpeg 支持的常见格式

> **合规说明**：本项目仅用于转换用户自己有权处理的音乐文件，不提供绕过平台账号、版权保护或付费限制的能力。KGG 及部分新版账号绑定 QMC 无法通用解密。

---

## 系统架构

```mermaid
flowchart LR
  subgraph Web["纯浏览器网页版 (music.tech-memory.com)"]
    U1["用户拖入 / 选择 / Ctrl+V 音频"] --> DEC1["纯 JS 解密<br/>kgm.js / decrypt.js<br/>(内置 AES-128-ECB)"]
    DEC1 --> W["Web Worker (ffmpeg-worker.js)<br/>FFmpeg WASM 5.1 (-c:v copy)"]
    W --> OUT1["Blob 下载 / 直写 U 盘目录"]
    CF["Cloudflare Worker<br/>静态资源 + /vendor 流式代理缓存"] -.-> W
  end

  subgraph Desktop["Windows 桌面增强版 (app/MusicConverter_Pro)"]
    U2["网页界面 / 后台目录监听"] --> SRV["Node.js HTTP 服务 (server.js)"]
    SRV --> DEC2["Node 解密<br/>kgm.js / decrypt.js"]
    DEC2 --> FF["本地 ffmpeg.exe"]
    FF --> OUT2["写入目标文件夹 / U 盘根目录"]
  end
```

---

## 目录结构

```text
music-converter-pro/
├── web/                       # 纯浏览器网页版（已部署至 https://music.tech-memory.com/）
│   ├── public/
│   │   ├── index.html         # 网页 UI 结构与样式（亮/暗双主题）
│   │   ├── app.js             # 队列调度、Worker 回收、文件夹写入、车载 U 盘推荐
│   │   ├── kgm.js             # 酷狗 KGM/KGMA/VPR 纯浏览器解密
│   │   ├── decrypt.js         # 网易云 NCM/UC 与 QQ 音乐 QMC 纯浏览器解密（含 AES-128-ECB）
│   │   └── ffmpeg-worker.js   # FFmpeg WASM 转码 Worker（无损拷贝封面 + 崩溃自动恢复）
│   ├── src/worker.js          # Cloudflare Worker 入口模板（/vendor 白名单流式代理）
│   ├── scripts/
│   │   ├── build-worker.mjs   # 打包生成 web/dist/worker.js（不入库）
│   │   └── test-decrypt-web.mjs # 网页版解密字节级一致性回归测试
│   └── cloudflare.config.ts   # Cloudflare CLI (cf) 部署配置
├── app/MusicConverter_Pro/    # Windows 桌面增强版源码（不含 exe 二进制）
│   ├── server.js              # 本地 HTTP 服务、后台监听、U 盘工具
│   ├── decrypt.js             # Node 版 NCM/UC/QMC 解密
│   ├── kgm.js                 # Node 版 KGM/KGMA/VPR 解密
│   ├── public/index.html      # 桌面版前端页面
│   └── *.vbs / *.cmd / *.bat  # Windows 无窗口启动与停止脚本
├── tests/                     # 解密样本（fixtures/）与自动化测试脚本
├── scripts/verify-source.ps1  # 桌面版基线静态自检脚本（PowerShell 5.1 兼容）
├── docs/                      # 架构、功能、格式管线、API 安全、运行与测试文档
├── package.json
├── CHANGELOG.md
└── LICENSE
```

---

## 快速开始

### 1. 直接使用在线网页版

访问 **[https://music.tech-memory.com/](https://music.tech-memory.com/)**，拖入音频文件并点击“开始转换”。

- 首次转换需下载约 32 MB 的 FFmpeg WebAssembly 核心，之后由浏览器缓存复用。
- Chrome / Edge 点击“全部保存到...”可直接选择 U 盘或本地目录写入并处理同名重复。

### 2. 构建与部署网页版（Cloudflare Workers）

```bash
# 打包生成 web/dist/worker.js
npm run build:web

# 使用 Cloudflare 官方 cf CLI 部署（需先执行 cf auth login）
cd web && cf deploy
```

> 默认配置见 [web/cloudflare.config.ts](web/cloudflare.config.ts)，通过 `/vendor/ffmpeg-core.{js,wasm}` 从 `cdn.jsdelivr.net`（备用 `unpkg.com`）流式代理并开启边缘缓存，无需将 32 MB `.wasm` 提交到仓库。

### 3. 运行 Windows 桌面增强版

出于仓库体积控制，Git 仓库不包含 `ffmpeg.exe` 与便携版 `node/node.exe`（合计约 190 MB）。运行桌面版有两种方式：

1. **使用系统已安装的 Node.js（≥ 18）**：将 `ffmpeg.exe` 放到 `app/MusicConverter_Pro/ffmpeg.exe`，然后执行：
   ```bash
   npm run start:desktop
   ```
2. **完整便携包方式**：同时将 `node.exe` 放入 `app/MusicConverter_Pro/node/node.exe`、`ffmpeg.exe` 放入 `app/MusicConverter_Pro/ffmpeg.exe`，即可双击 `打开转换器.vbs` 隐藏窗口启动。

默认访问地址为 `http://127.0.0.1:17890`（端口占用时会自动顺延至 `17900`，实际端口写入 `port.txt`）。

> **安全提示**：桌面版服务监听 `0.0.0.0` 且无登录认证，**仅限本机或可信局域网使用，切勿直接暴露到公网**。

---

## 测试与自检

```bash
# 运行网页版 + 桌面版全套解密回归测试（校验与 tests/fixtures 样本字节级一致）
npm run test:decrypt

# 打包网页版 Worker 并做语法检查
npm run build:web
node --check web/dist/worker.js
```

Windows PowerShell 下若已放入便携版 `node.exe` 与 `ffmpeg.exe`，还可运行基线自检：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\verify-source.ps1"
```

---

## 工程文档

- [系统架构](docs/01-architecture.md)
- [功能与代码地图](docs/02-feature-map.md)
- [格式处理管线](docs/03-format-pipeline.md)
- [HTTP API 与信任边界](docs/04-api-and-security.md)
- [运行与排障手册](docs/05-runbook.md)
- [设计决策与踩坑记录](docs/06-decisions-and-pitfalls.md)
- [测试与验收](docs/07-testing.md)
- [源码清单与版本基线](docs/08-source-manifest.md)
- [更新日志](CHANGELOG.md)

## 致谢

- KGM / KGMA / VPR 纯 JS 解密算法参考自 `huangbao/MyKgmWasm`（MIT）。
- 浏览器端转码基于 `@ffmpeg/core@0.12.10`（WebAssembly）。

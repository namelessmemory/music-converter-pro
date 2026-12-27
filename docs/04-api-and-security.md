# HTTP API 与信任边界

## 1. 服务模型

- 默认端口：`17890`；被占用时依次尝试 `17891` 到 `17900`，共 11 个端口。全部占用时打印 `No free port available` 并退出进程。
- 监听地址：`0.0.0.0`，同时供本机和同一局域网设备访问。
- 实际端口写入 `port.txt`。
- 没有用户登录、API Token、CORS 白名单或 CSRF Token。

这决定了安全模型：**仅可在可信本机或可信局域网使用，不可直接暴露到公网。**

## 2. 接口清单

| 方法 | 路径 | 请求 | 响应/作用 |
| --- | --- | --- | --- |
| `POST` | `/api/convert?name=&bitrate=&output=&onDuplicate=` | 原始文件字节 | MP3 字节，可选自动写入 output |
| `POST` | `/api/convert-path` | JSON：`path, bitrate, output, onDuplicate` | 读取本机路径并返回 MP3 |
| `POST` | `/api/scan` | JSON：`path` | 递归返回支持的音频文件 |
| `POST` | `/api/watch` | JSON：`path, outputDir` | 启动后台监听 |
| `POST` | `/api/unwatch` | JSON：`path` | 停止指定源目录监听 |
| `GET` | `/api/watch/status` | 无 | 当前监听列表 |
| `GET` | `/api/pick-folder` | 无 | 打开 Windows 文件夹选择框 |
| `GET` | `/api/drives` | 无 | 返回可移动盘列表和程序所在盘 |
| `POST` | `/api/format` | JSON：`driveLetter, fileSystem, volumeLabel, confirm` | 格式化可移动盘 |
| `GET` | `/api/apps` | 无 | 返回硬编码的音乐软件目录候选 |
| `GET` | `/api/health` | 无 | `{"ok":true}` |
| `GET` | `/api/ip` | 无 | 返回局域网 IPv4 和实际端口 |

静态资源由同一 HTTP 服务从 `public/` 提供，`/` 返回 `public/index.html`。

### `/api/watch` 默认输出目录

请求中的 `outputDir` 为空或未提供时，服务端使用：

```text
<源目录>\MP3
```

例如源路径为 `<盘符>:\Music`，默认输出是 `<盘符>:\Music\MP3`。如果传入 `outputDir`，就会使用传入值，包括 `<盘符>:\` 这样的盘符根目录。

## 3. 转换接口契约

### `/api/convert`

查询参数：

| 参数 | 说明 |
| --- | --- |
| `name` | 浏览器文件名，用于决定扩展名和输出名 |
| `bitrate` | 64..320，服务端会夹紧 |
| `output` | 可选输出目录或盘根目录 |
| `onDuplicate` | `ask` 或 `overwrite` |

同名输出已存在且不是 `overwrite` 时返回：

```json
{ "code": "DUPLICATE", "outputName": "歌曲.mp3" }
```

HTTP 状态为 `409`。

### `/api/convert-path`

```text
{
  "path": "<盘符>:\\Music\\song.kgma",
  "bitrate": 320,
  "output": "<盘符>:\\",
  "onDuplicate": "ask"
}
```

服务端要求 `path` 是真实文件。不存在返回 `404`；转换异常通常返回 `500`，`error` 字段可能包含 FFmpeg 最后几行错误。

## 4. 输出去重

服务端在转换前检查 `path.join(outputDir, outName)` 是否存在：

```text
onDuplicate != overwrite 且目标存在 -> 409，不转换覆盖
onDuplicate == overwrite             -> 转换并直接覆盖目标 MP3
```

前端先并发转换，再统一弹出重复列表，允许逐首或全部跳过/覆盖。这样做减少了转换中的交互中断，但意味着用户看到重复提示前，非重复文件已经完成。

## 5. 文件系统访问边界

当前接口可以接收任意本机绝对路径。服务不做“只允许音乐目录”的白名单。

风险与现有缓解：

| 风险 | 现状 |
| --- | --- |
| 读取任意本机文件 | `convert-path` 会尝试按音频方式读取；不属于音频的输入通常会失败 |
| 写到任意目录 | API 已有 `ensureDirectory`，不对目录做白名单 |
| 格式化系统盘 | 只允许 `DriveType == Removable`，并禁止程序所在盘 |
| 静态目录穿越 | `serveStatic()` 使用 `path.resolve()` 和前缘检查阻止 |
| 中文路径乱码 | PowerShell 输出显式 UTF-8；Node 直接处理 Unicode 路径 |

如果未来开放给不受信任用户，必须先增加：

1. 认证与会话。
2. 源目录/输出目录白名单。
3. CSRF 防护和来源检查。
4. 请求体大小限制。
5. 任务队列和资源配额。

## 6. 格式化安全约束

`/api/format` 的硬性防线：

- `confirm === true` 才允许执行。
- 盘符必须是单个 A-Z 字母。
- 文件系统只允许 `FAT32`、`exFAT`、`NTFS`。
- 盘符必须出现在 `DriveInfo` 的可移动盘列表中。
- 不允许格式化程序所在盘。
- 卷标过滤非法字符，最长 11 字符。
- 使用 `execFile()` 参数数组调用 `format.com`，不拼接用户输入 shell。

仍然不能消除的风险：

- 当前没有身份认证，同一局域网访问者也可能发起格式化。
- 格式化没有备份或恢复机制。
- `format.com` 的底层权限、U 盘写保护和文件系统限制会因机器而异。
- 格式化过程中拔盘、断电或正在被其他程序占用会导致失败。

任何修改格式化路径的提交都应按“破坏性操作”审查。

## 7. 局域网手机访问

`getLanIp()` 返回第一个非内部 IPv4，网页显示：

```text
手机访问：http://<ip>:<port>
```

限制：

- 依赖电脑和手机在同一局域网。
- Windows 防火墙必须允许 Node。
- 如果存在多个网卡，返回的 IP 可能不是用户以为的那张网卡。
- 手机浏览器可上传文件，但部分浏览器不支持桌面版目录选择 API。
- 不要把该地址复制到公网群组或端口转发。

## 8. 本地文件夹选择器

`/api/pick-folder` 通过 PowerShell `System.Windows.Forms.FolderBrowserDialog` 弹出原生窗口，使用 `pickInProgress` 防止同时打开多个对话框。

注意：

- PowerShell 必须以 `-Sta` 运行。
- 必须设置 `[Console]::OutputEncoding = UTF8`。
- 如果权限不足、无桌面会话或 PowerShell 被策略限制，选择器会失败。
- U 盘根目录快捷选择由 `/api/drives` 提供，不依赖该对话框。

## 9. 安全修改规则

- 新增 API 必须显式选择 HTTP 方法并验证请求体。
- 所有输出路径先走 `ensureDirectory()`。
- 所有用户输入不得拼接到 shell 命令字符串。
- 任何删除操作默认禁止；本项目不自动删除源文件。
- 如果必须提供删除/清理功能，使用隔离目录、明确预览和二次确认。
- 对外部署前必须重新评估服务监听地址和认证模型。

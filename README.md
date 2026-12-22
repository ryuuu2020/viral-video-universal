# 爆款视频分析（通用版）

给其他人用的独立桌面版：收藏短视频链接或上传本地视频 → 语音转写 → 爆款结构拆解 → 仿写脚本 → 发布前预检。与作者自用的国际版网页完全隔离（独立目录、独立数据、独立应用名），不包含 X / YouTube 链接解析和代理逻辑。

## 支持的素材来源

- **抖音**：支持分享短链（`v.douyin.com/...`）、完整视频页链接，以及整段分享文案；通过 Playwright 抓取页面实际播放流（自动区分分段流与单文件 MP4），并校验音视频轨后入库。
- **小红书**：支持短链（`xhslink.com` / `xhslink.cn`）和笔记长链（`xiaohongshu.com/explore/...` 或 `/discovery/item/...`，保留 `xsec_token`），以及整段分享文案；从页面状态与媒体请求双通道取流，支持单文件 MP4 与 `.m4s + .m4a` 分段流。
  - 小红书短链会过期；若提示「链接已失效或要求登录」，请在 App 内重新分享获取新链接。
- **视频号**：分享链接（`weixin.qq.com/sph/...`）或预览页链接。官方预览页只公开文案、作者与封面，**匿名无法获取视频流**：
  - 未授权时：会保存标题、作者、封面并明确提示原因；
  - 需要视频流时：在设置里点「扫码登录腾讯元宝」（或手动填写元宝 Cookie），程序用你的元宝登录态换取视频直链；也可直接上传本地视频文件。
- **本地视频 / 录屏**：直接上传
- 其它平台链接不支持，请先下载后上传文件

> 链接解析依赖本机 Chrome；并发导入时会自动排队复用同一个浏览器配置目录，不会互相锁死。

## 使用前准备

| 能力 | 需要什么 | 缺少时的表现 |
| --- | --- | --- |
| 链接解析、评论采集 | 本机安装 Google Chrome（或 Edge） | 设置页「链接解析」显示未就绪，仅能上传本地视频 |
| 视频号视频流（可选） | 腾讯元宝网页版登录（设置页扫码或填 Cookie） | 只能保存视频号文案、作者与封面，不能下载视频 |
| 语音转写 | `ffmpeg` 与 `coli`（SenseVoice 本地离线模型，`coli asr`） | 无法自动生成逐字稿 |
| 爆款分析 / 仿写 / 预检 | 任一 AI 通道：豆包 CLI、Kimi CLI、WorkBuddy 桌面端，或 OpenAI 兼容 API Key | 仅做本地规则初析 |

AI 通道默认「自动选择」，按 豆包 → Kimi → WorkBuddy 桌面端 → API Key 的顺序尝试，前一个调用失败会自动降级到下一个。已安装但未登录的 CLI 会在实际调用时报错并降级；也可在设置里指定单一通道。

- 豆包 CLI：`doubao` 命令需已登录（`doubao -p - --output-format json` 可用）
- Kimi CLI：`kimi` 命令需已登录且配置正常（`kimi doctor` 无报错）
- WorkBuddy 桌面端（本机免配置）：直接复用本机已安装并已登录的 WorkBuddy 桌面端登录态调用其模型服务，无需安装命令行或填写 Key；模型默认 `deepseek-v4.1-flash`，可在设置里修改（令牌过期时打开 WorkBuddy 桌面端即自动刷新）
- API Key：设置页填写 Base URL、模型名、API Key（默认指向火山方舟，可改）

## 开发

```bash
npm install
npm run dev            # API 8900 + 前端 5183（与自用版 8799/5173 错开）
```

## 打包与运行

```bash
npm run electron       # 构建前后端后直接用 Electron 打开桌面窗口
npm run pack           # 生成未压缩的 macOS 应用（release/mac-*/*.app）
npm run dist           # 生成安装包（dmg + zip）
```

Electron 主进程会：

1. 用 `ELECTRON_RUN_AS_NODE` 拉起打包后的 `dist-server/index.mjs` 子进程，监听随机本地端口；
2. 数据写入 `~/Library/Application Support/爆款视频分析/data`（按 package.json 的 productName 命名，可用 `VIRAL_DATA_DIR` 覆盖）；
3. 窗口关闭退出时结束服务子进程。

环境变量：

- `VIRAL_DATA_DIR`：数据目录（library.json、chats.json、subscriptions.json、private-settings.json、media/、browser-profile/）
- `VIRAL_STATIC_DIR`：静态前端目录（默认 `dist/`）
- `VIRAL_BROWSER_CHANNEL`：强制指定 Playwright 浏览器通道（默认依次尝试 `chrome`、`msedge`、自带 Chromium）
- `VIRAL_DEV_URL`：Electron 直接加载开发服务器地址（不启内置服务）

## 目录

- `server/`：Express 5 API（`index.ts` 入口）
  - `providers.ts` 通道探测与顺序；`ai.ts` CLI / API 调用与降级
  - `browser.ts` Playwright 浏览器上下文与探测；`douyin.ts` / `xiaohongshu.ts` / `channels.ts` 平台解析
  - `douyinSubscription.ts` 抖音账号订阅抓取（移动分享页公开接口），`subscriptionService.ts` + `scheduler.ts` 定时检查
  - `pipeline.ts` 导入 → 转录 → 分析流水线；`analysis.ts` / `scripts.ts` / `insights.ts` / `signals.ts` 分析与预检
- `src/`：React 19 + Vite 前端
- `shared/types.ts`：前后端共享类型
- `electron/main.cjs`：桌面壳
- `dist-server/`、`dist/`：构建产物（`release/` 为 electron-builder 输出）

## 更新检查与发布 Release

通用版启动约 2 秒后会自动请求 GitHub 最新 Release；侧边栏「设置 → 检查更新」也可手动检查。发现新版本会弹窗显示更新说明，「去下载新版本」会在系统浏览器打开 Release 页面；点「稍后」后同一版本 24 小时内不再自动弹窗。

默认更新仓库为 `ryuuu2020/viral-video-universal`（可在 `electron/main.cjs` / `server/update.ts` 修改，或启动前设置 `VIRAL_UPDATE_REPO=owner/repo`）。

发布新版本流程：

1. 修改 `package.json` 的 `version`（如 `0.1.0` → `0.2.0`）。
2. `npm run dist` 生成 dmg 与 zip（zip 留给以后做自动更新）。
3. 在 GitHub 仓库创建 Release，tag 填 `v0.2.0`，正文写更新说明，上传 dmg。
4. 旧版 App 启动或点「检查更新」时就会检测到并弹窗提示下载。

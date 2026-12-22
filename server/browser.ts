import { chromium, type BrowserContext } from "playwright";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA_DIR } from "./store.ts";

const PROFILE_DIR = path.join(DATA_DIR, "browser-profile");
export const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

export interface BrowserOptions {
  mobile?: boolean;
  /** 复用同一个上下文（评论采集等多步操作使用） */
  context?: BrowserContext;
  /** 显示浏览器窗口（仅扫码登录等必须人工操作的场景）；默认无头后台运行，不弹窗。 */
  visible?: boolean;
}

let cachedDesktopUA = "";

/** 无头模式下把 UA 伪装成正常 Chrome：默认无头 UA 带 HeadlessChrome 字样，会被小红书直接判定为风险环境（300012）。 */
function desktopUserAgent(): string {
  if (cachedDesktopUA) return cachedDesktopUA;
  let major = "131";
  try {
    if (process.platform === "darwin") {
      const plist = "/Applications/Google Chrome.app/Contents/Info.plist";
      if (existsSync(plist)) {
        const version = execFileSync("plutil", ["-extract", "CFBundleShortVersionString", "raw", plist], { encoding: "utf8" }).trim();
        const match = version.match(/^(\d+)/);
        if (match) major = match[1];
      }
    }
  } catch { /* 读取失败时使用兜底版本号 */ }
  const platform = process.platform === "darwin"
    ? "Macintosh; Intel Mac OS X 10_15_7"
    : process.platform === "win32"
      ? "Windows NT 10.0; Win64; x64"
      : "X11; Linux x86_64";
  cachedDesktopUA = `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  return cachedDesktopUA;
}

async function launch(channel: string | undefined, options: BrowserOptions): Promise<BrowserContext> {
  const args = ["--no-first-run", "--no-default-browser-check", "--disable-blink-features=AutomationControlled"];
  const visible = options.visible ?? process.env.VIRAL_BROWSER_VISIBLE === "1";
  const headless = !visible;
  const userAgent = options.mobile ? MOBILE_UA : headless ? desktopUserAgent() : undefined;
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless,
    ...(channel ? { channel } : {}),
    viewport: options.mobile ? { width: 390, height: 844 } : { width: 1280, height: 860 },
    ...(userAgent ? { userAgent } : {}),
    args,
  });
  if (headless) {
    // 去掉自动化痕迹（保留页面正常 DOM API），降低 抖音/小红书 对无头环境的识别概率。
    await context.addInitScript(() => {
      try { Object.defineProperty(navigator, "webdriver", { get: () => undefined }); } catch { /* ignore */ }
      try { Object.defineProperty(navigator, "languages", { get: () => ["zh-CN", "zh", "en"] }); } catch { /* ignore */ }
      try { Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3, 4, 5] }); } catch { /* ignore */ }
    }).catch(() => undefined);
  }
  return context;
}

function chromeCandidates(): string[] {
  if (process.platform === "darwin") {
    return ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", path.join(os.homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome")];
  }
  if (process.platform === "win32") {
    return [
      path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Google\\Chrome\\Application\\chrome.exe"),
      path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google\\Chrome\\Application\\chrome.exe"),
    ];
  }
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
}

/** 判断本机是否能拉起浏览器：已安装 Chrome，或已下载 Playwright Chromium。 */
export function detectBrowserInstalled(): boolean {
  if (chromeCandidates().some((candidate) => existsSync(candidate))) return true;
  try {
    const bundled = chromium.executablePath();
    return Boolean(bundled && existsSync(bundled));
  } catch {
    return false;
  }
}

// Chrome 的持久化配置目录同时只能被一个进程占用：用队列串行化所有浏览器会话，避免并发导入时互相锁死。
let profileTail: Promise<void> = Promise.resolve();
const contextReleases = new WeakMap<BrowserContext, () => void>();

async function acquireProfileLock(): Promise<() => void> {
  const previous = profileTail;
  let releaseCurrent!: () => void;
  const current = new Promise<void>((resolve) => { releaseCurrent = resolve; });
  profileTail = previous.then(() => current);
  await previous;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseCurrent();
  };
}

/** 打开本机可见浏览器（优先已安装的 Chrome / Edge，最后尝试 Playwright 自带 Chromium），使用独立配置目录保存登录态。 */
export async function openBrowser(options: BrowserOptions = {}): Promise<BrowserContext> {
  if (options.context) return options.context;
  const release = await acquireProfileLock();
  const preferred = process.env.VIRAL_BROWSER_CHANNEL;
  const channels: (string | undefined)[] = preferred ? [preferred, undefined] : ["chrome", "msedge", undefined];
  let lastError: unknown;
  for (const channel of channels) {
    // 上一次会话刚关闭时 Chrome 可能还没完全释放 profile 的 SingletonLock，短暂重试。
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const context = await launch(channel, options);
        contextReleases.set(context, release);
        return context;
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
      }
    }
  }
  release();
  const detail = lastError instanceof Error ? lastError.message.split("\n")[0] : "";
  throw new Error(`没有找到可用浏览器：请安装 Google Chrome，或运行 npx playwright install chromium。${detail ? `（${detail}）` : ""}`);
}

export async function closeBrowserContext(context: BrowserContext): Promise<void> {
  await context.close().catch(() => undefined);
  // 给 Chrome 子进程一点退出时间，避免下一个会话马上复用 profile 时撞上单例锁。
  await new Promise((resolve) => setTimeout(resolve, 450));
  const release = contextReleases.get(context);
  if (release) {
    contextReleases.delete(context);
    release();
  }
}

export async function withBrowserContext<T>(fn: (context: BrowserContext) => Promise<T>, options: BrowserOptions = {}): Promise<T> {
  const context = await openBrowser(options);
  try {
    return await fn(context);
  } finally {
    if (!options.context) await closeBrowserContext(context);
  }
}

export async function browserCookies(context: BrowserContext, url: string): Promise<string> {
  try {
    return (await context.cookies(url)).map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  } catch {
    return "";
  }
}

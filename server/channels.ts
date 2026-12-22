import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Response } from "playwright";
import type { VideoItem } from "../shared/types.ts";
import { MEDIA_DIR } from "./store.ts";
import { execFileAsync, errorMessage } from "./util.ts";
import { withBrowserContext } from "./browser.ts";
import { getSettings } from "./settings.ts";

interface FeedData {
  authorInfo?: { nickname?: string };
  feedInfo?: {
    description?: string;
    coverUrl?: string;
    videoUrl?: string;
    h264VideoInfo?: { videoUrl?: string };
    h265VideoInfo?: { videoUrl?: string };
    mediaType?: number;
  };
}

interface PreviewResult {
  title: string;
  description: string;
  author: string;
  coverUrl: string;
  videoUrl: string;
  videoCandidates: string[];
  feed: FeedData | null;
}

const PAGE_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function shortIdFromUrl(input: string): string {
  try {
    const url = new URL(input);
    const byPath = url.pathname.match(/\/sph\/([^/?#]+)/i);
    if (byPath?.[1]) return decodeURIComponent(byPath[1]);
    const byQuery = url.searchParams.get("id");
    if (byQuery) return byQuery;
  } catch { /* ignore malformed */ }
  const loose = input.match(/\/sph\/([^/?#\s]+)/i);
  return loose?.[1] ? decodeURIComponent(loose[1]) : "";
}

function videoUrlsFromFeed(feed: FeedData | null | undefined): string[] {
  const info = feed?.feedInfo;
  if (!info) return [];
  const raw = [info.videoUrl, info.h264VideoInfo?.videoUrl, info.h265VideoInfo?.videoUrl];
  return raw.filter((url): url is string => Boolean(url && /^https?:\/\//i.test(url)));
}

/** 抓取视频号官方预览页：提取公开元信息与（若页面实际产生）视频流。 */
async function inspectPreview(sourceUrl: string): Promise<PreviewResult> {
  const captured: string[] = [];
  return withBrowserContext(async (context) => {
    const page = await context.newPage();
    page.on("response", (response: Response) => {
      const url = response.url();
      const type = (response.headers()["content-type"] || "").toLowerCase();
      if (type.startsWith("video/") && /finder\.video\.qq\.com|\/stodownload/i.test(url) && !captured.includes(url)) {
        captured.push(url);
      }
    });
    const feedPromise = page.waitForResponse((response) => response.url().includes("/finder-preview/api/feed/get_feed_info"), { timeout: 15_000 }).catch(() => null);
    await page.goto(sourceUrl, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => undefined);
    const feedResponse = await feedPromise;
    let feed: FeedData | null = null;
    if (feedResponse) {
      try {
        const body = await feedResponse.json() as { data?: FeedData };
        feed = body?.data || null;
      } catch { /* fall back to DOM */ }
    }
    await page.waitForTimeout(1200);
    const dom = await page.evaluate(() => {
      const titleCandidates = [...document.querySelectorAll("h1,h2,h3,[class*='feed-title'],[class*='video-title'],[class*='feed-desc'],[class*='description']")]
        .map((node) => String(node.textContent || "").replace(/\s+/g, " ").trim())
        .filter((text) => text.length >= 4 && text.length <= 500);
      const author = String(document.querySelector(".author-name,[class*='author-name'],[class*='nickname']")?.textContent || "").replace(/\s+/g, " ").trim();
      const cover = [...document.images].find((image) => image.src.includes("finder.video.qq.com") && !image.src.startsWith("data:"));
      const media = document.querySelector("video") as HTMLVideoElement | null;
      const currentSrc = media?.currentSrc || media?.src || "";
      return {
        title: titleCandidates[0] || "",
        author,
        coverUrl: cover?.src || "",
        currentSrc: /^https?:\/\//i.test(currentSrc) ? currentSrc : "",
        body: (document.body.innerText || "").replace(/\s+/g, " ").trim(),
      };
    });
    const info = feed?.feedInfo || {};
    const description = String(info.description || "").trim();
    const title = (description.split(/\r?\n/)[0] || "").replace(/\s+/g, " ").trim().slice(0, 120) || dom.title || "";
    const videoCandidates = [...new Set([
      ...videoUrlsFromFeed(feed),
      ...(dom.currentSrc ? [dom.currentSrc] : []),
      ...captured,
    ])];
    return {
      title,
      description,
      author: String(feed?.authorInfo?.nickname || "").trim() || dom.author,
      coverUrl: String(info.coverUrl || "").trim() || dom.coverUrl,
      videoUrl: videoCandidates[0] || "",
      videoCandidates,
      feed,
    };
  });
}

/** 可选增强：用用户自己的腾讯元宝登录 Cookie 换取视频号视频直链。 */
async function resolveWithYuanbao(sourceUrl: string, shortId: string, cookie: string): Promise<{ feed: FeedData | null; videoUrl: string; detail: string }> {
  const headers = {
    "content-type": "application/json",
    "accept": "application/json, text/plain, */*",
    "cookie": cookie,
    "origin": "https://yuanbao.tencent.com",
    "referer": "https://yuanbao.tencent.com/",
    "user-agent": PAGE_UA,
  };
  const parseResponse = await fetch("https://yuanbao.tencent.com/api/weixin/get_parse_result", {
    method: "POST",
    headers,
    body: JSON.stringify({ type: "video_channel_url", url: sourceUrl, scene: 1 }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!parseResponse.ok) throw new Error(`元宝授权失败（HTTP ${parseResponse.status}），Cookie 可能已过期`);
  const parsed = await parseResponse.json() as Record<string, any>;
  const data = parsed?.data || parsed;
  const playable = String(data?.playable_url || data?.playableUrl || "");
  let token = String(data?.token || data?.generalToken || "");
  let exportId = String(data?.exportId || data?.wx_export_id || "");
  if (playable) {
    try {
      const url = new URL(playable);
      token = token || url.searchParams.get("token") || url.searchParams.get("generalToken") || "";
      exportId = url.searchParams.get("eid") || url.searchParams.get("exportId") || exportId;
    } catch { /* playable_url 可能不是标准 URL */ }
  }
  if (!token || !exportId) throw new Error("元宝未返回可用的解析凭证（token/exportId）");

  const id = shortId || shortIdFromUrl(sourceUrl);
  const pageUrl = `https://channels.weixin.qq.com/finder-preview/pages/sph?id=${encodeURIComponent(id)}`;
  const feedResponse = await fetch(
    `https://channels.weixin.qq.com/finder-preview/api/feed/get_feed_info?_rid=${crypto.randomUUID()}&_pageUrl=${encodeURIComponent(pageUrl)}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "accept": "application/json, text/plain, */*",
        "referer": pageUrl,
        "user-agent": PAGE_UA,
      },
      body: JSON.stringify({ baseReq: { generalToken: token }, exportId }),
      signal: AbortSignal.timeout(30_000),
    },
  );
  const feedText = await feedResponse.text();
  if (!feedResponse.ok) throw new Error(`视频号 Feed 接口返回 HTTP ${feedResponse.status}：${feedText.slice(0, 120)}`);
  let feedBody: { data?: FeedData } = {};
  try { feedBody = JSON.parse(feedText) as { data?: FeedData }; } catch { throw new Error("视频号 Feed 接口返回了无法解析的内容"); }
  const feed = feedBody?.data || null;
  const videoUrl = videoUrlsFromFeed(feed)[0] || "";
  if (!videoUrl) throw new Error("元宝授权成功，但 Feed 接口没有返回视频地址（可能是图文、私密或直播回放）");
  return { feed, videoUrl, detail: "元宝授权" };
}

async function curlToFile(url: string, target: string, referer: string) {
  const args = ["-L", "--fail", "--max-time", "600", "-A", PAGE_UA, "-e", referer, url, "-o", target];
  await execFileAsync("curl", args, { timeout: 620_000, maxBuffer: 2 * 1024 * 1024 });
}

async function hasVideoStream(file: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "json", file]);
    const streams = (JSON.parse(stdout) as { streams?: { codec_type?: string }[] }).streams || [];
    return streams.some((stream) => stream.codec_type === "video");
  } catch {
    return false;
  }
}

export async function downloadChannelsVideo(video: VideoItem): Promise<Partial<VideoItem>> {
  if (!video.sourceUrl) throw new Error("缺少视频号链接");
  await mkdir(MEDIA_DIR, { recursive: true });
  const mediaPath = path.join(MEDIA_DIR, `${video.id}.mp4`);
  try {
    const preview = await inspectPreview(video.sourceUrl);
    const shortId = shortIdFromUrl(video.sourceUrl);
    let videoCandidates = [...preview.videoCandidates];
    let title = preview.title;
    let author = preview.author;
    let coverUrl = preview.coverUrl;
    let resolveSource = "";
    let resolveNote = "";

    // 若官方预览页没有暴露视频流，再尝试用户配置的元宝登录授权。
    if (!videoCandidates.length) {
      const settings = await getSettings();
      const cookie = settings.yuanbaoCookie?.trim();
      if (cookie) {
        try {
          const resolved = await resolveWithYuanbao(video.sourceUrl, shortId, cookie);
          videoCandidates = [resolved.videoUrl];
          resolveSource = resolved.detail;
          const info = resolved.feed?.feedInfo;
          if (info?.description && !title) title = String(info.description).split(/\r?\n/)[0].trim().slice(0, 120);
          if (resolved.feed?.authorInfo?.nickname) author = String(resolved.feed.authorInfo.nickname);
          if (info?.coverUrl) coverUrl = String(info.coverUrl);
        } catch (error) {
          resolveNote = errorMessage(error).slice(0, 200);
        }
      }
    }

    // 保存封面（能拿到就保存）
    let coverPath: string | undefined;
    if (coverUrl) {
      try {
        coverPath = path.join(MEDIA_DIR, `${video.id}.jpg`);
        await curlToFile(coverUrl, coverPath, video.sourceUrl);
      } catch {
        coverPath = undefined;
      }
    }

    let downloaded = false;
    for (const candidate of videoCandidates) {
      if (!candidate || candidate.startsWith("blob:")) continue;
      try {
        const target = mediaPath;
        await curlToFile(candidate, target, video.sourceUrl);
        if (await hasVideoStream(target)) {
          downloaded = true;
          if (resolveSource) console.log(`[channels] 视频流来源：${resolveSource}`);
          break;
        }
      } catch { /* 尝试下一个候选源 */ }
    }

    if (downloaded) return { mediaPath, coverPath, title: title || video.title, author: author || video.author };

    const reason = resolveNote
      ? `元宝授权解析失败：${resolveNote}`
      : "请先在设置中填写腾讯元宝 Cookie（登录 yuanbao.tencent.com 后从浏览器复制），再重试；或直接上传本地视频文件。";
    return {
      coverPath,
      title: title || video.title,
      author: author || video.author,
      error: `视频号官方预览页只公开文案、作者与封面，不提供视频流下载。${reason}`,
    };
  } catch (error) {
    throw new Error(`视频号解析未完成：${errorMessage(error)}`);
  }
}


/** 打开可见浏览器让用户扫码登录腾讯元宝，登录成功后返回可用于解析视频号的 Cookie。 */
export async function authorizeYuanbao(timeoutMs = Number(process.env.VIRAL_YUANBAO_LOGIN_TIMEOUT_MS || 180_000)): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  return withBrowserContext(async (context) => {
    const page = await context.newPage();
    await page.goto("https://yuanbao.tencent.com/", { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => undefined);
    while (Date.now() < deadline) {
      const cookies = await context.cookies("https://yuanbao.tencent.com");
      const values = new Map(cookies.map((cookie) => [cookie.name, cookie.value]));
      if (values.get("hy_user") && values.get("hy_token")) {
        return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
      }
      await page.waitForTimeout(1500);
    }
    throw new Error("等待腾讯元宝登录超时，请在弹出的浏览器窗口中完成扫码登录后重试");
  }, { visible: true });
}

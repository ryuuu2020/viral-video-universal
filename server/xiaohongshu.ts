import { mkdir, rename, unlink } from "node:fs/promises";
import path from "node:path";
import type { Response } from "playwright";
import type { VideoItem } from "../shared/types.ts";
import { MEDIA_DIR } from "./store.ts";
import { execFileAsync, errorMessage } from "./util.ts";
import { makeCover, probeDuration } from "./media.ts";
import { browserCookies, withBrowserContext } from "./browser.ts";

interface XiaohongshuState {
  title: string;
  author: string;
  duration: number;
  videoUrl: string;
  backupUrls: string[];
  audioUrl: string;
  imageCount: number;
  noteType: string;
}

const PAGE_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function curlDownload(url: string, target: string, referer: string, cookies?: string) {
  const args = ["-L", "--fail", "--max-time", "300", "-A", PAGE_UA, "-e", referer];
  if (cookies) args.push("-b", cookies);
  args.push(url, "-o", target);
  await execFileAsync("curl", args, { timeout: 320_000, maxBuffer: 2 * 1024 * 1024 });
}

/** 用 ffprobe 检查已下载文件是否有真实视频/音频流（避免把错误页或封面图当视频）。 */
async function inspectMedia(file: string): Promise<{ video: boolean; audio: boolean }> {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "json", file]);
  const streams = (JSON.parse(stdout) as { streams?: { codec_type?: string }[] }).streams || [];
  return {
    video: streams.some((stream) => stream.codec_type === "video"),
    audio: streams.some((stream) => stream.codec_type === "audio"),
  };
}

function httpsUrl(url: string): string {
  return url.startsWith("http://") ? `https://${url.slice("http://".length)}` : url;
}

/** 从页面注入的 __INITIAL_STATE__ 读取笔记元信息与可下载视频流（小红书 Web 端实际数据源）。 */
function extractStateInPage(): XiaohongshuState | null {
  const host = window as unknown as { __INITIAL_STATE__?: Record<string, any> };
  const state = host.__INITIAL_STATE__;
  const map = state?.note?.noteDetailMap || {};
  let note: Record<string, any> | null = null;
  const pathMatch = location.pathname.match(/\/(?:explore|discovery\/item)\/([0-9a-f]{24})/i);
  const ids = [pathMatch?.[1], state?.note?.firstNoteId, state?.note?.currentNoteId, ...Object.keys(map)];
  for (const id of ids) {
    if (typeof id === "string" && id && map?.[id]?.note) {
      note = map[id].note;
      break;
    }
  }
  if (!note) {
    for (const key of Object.keys(map)) {
      const candidate = map[key]?.note;
      if (candidate && (candidate.video || candidate.title)) {
        note = candidate;
        break;
      }
    }
  }
  if (!note) return null;

  const urls: string[] = [];
  const seen = new Set<string>();
  const stack: { value: unknown; depth: number }[] = [{ value: note.video, depth: 0 }];
  while (stack.length) {
    const item = stack.pop()!;
    if (!item.value || item.depth > 8) continue;
    if (typeof item.value === "string") {
      const text = item.value.trim();
      if (!text) continue;
      // __INITIAL_STATE__ 中部分字段（media/stream）可能是序列化后的 JSON 字符串，先展开再找直链。
      if ((text.startsWith("{") || text.startsWith("[")) && text.length > 40) {
        try {
          stack.push({ value: JSON.parse(text), depth: item.depth + 1 });
          continue;
        } catch { /* 非 JSON 字符串，按普通文本处理 */ }
      }
      if (/^https?:\/\/[^\s"'<>]+$/i.test(text) && /\.(?:mp4|m4s|m4a)(?:\?|$)/i.test(text) && !seen.has(text)) {
        seen.add(text);
        urls.push(text);
      }
      continue;
    }
    if (Array.isArray(item.value)) {
      for (const child of item.value) stack.push({ value: child, depth: item.depth + 1 });
      continue;
    }
    if (typeof item.value === "object") {
      for (const child of Object.values(item.value as Record<string, unknown>)) {
        if (child !== null && child !== undefined) stack.push({ value: child, depth: item.depth + 1 });
      }
    }
  }

  const videoCandidates = urls.filter((url) => /\.(?:mp4|m4s)(?:\?|$)/i.test(url) && !/\.m4a(?:\?|$)/i.test(url));
  const audioCandidates = urls.filter((url) => /\.m4a(?:\?|$)/i.test(url));
  const primary = videoCandidates.find((url) => /sns-video/i.test(url)) || videoCandidates[0] || "";
  const backupUrls = videoCandidates.filter((url) => url !== primary);
  const images = Array.isArray(note.imageList) ? note.imageList : [];
  const user = note.user || {};
  return {
    title: String(note.title || "").replace(/\s+/g, " ").trim(),
    author: String(user.nickname || user.name || "").replace(/\s+/g, " ").trim(),
    duration: Number(note.video?.capa?.duration || note.video?.media?.video?.duration || 0) || 0,
    videoUrl: primary,
    backupUrls,
    audioUrl: audioCandidates[0] || "",
    imageCount: images.length,
    noteType: String(note.type || ""),
  };
}

/** 页面 DOM 兜底读取（当 __INITIAL_STATE__ 结构变化时）。 */
function extractDomInPage() {
  const authorLinks = [...document.querySelectorAll("a[href*='/user/profile/']")].map((link) => String(link.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const media = document.querySelector("video") as HTMLVideoElement | null;
  const cover = document.querySelector("meta[property='og:image']") as HTMLMetaElement | null;
  return {
    title: document.title.replace(/\s*[-–]\s*小红书\s*$/, "").trim(),
    author: authorLinks.sort((a, b) => b.length - a.length)[0] || "",
    duration: media?.duration || 0,
    coverUrl: cover?.content || media?.poster || "",
  };
}

export async function downloadXiaohongshuVideo(video: VideoItem): Promise<Partial<VideoItem>> {
  if (!video.sourceUrl) throw new Error("缺少小红书链接");
  await mkdir(MEDIA_DIR, { recursive: true });
  try {
    const captured = { videoM4s: "", audioM4a: "", progressiveMp4: "" };
    const result = await withBrowserContext(async (context) => {
      const page = await context.newPage();
      // tsx/esbuild 的 keepNames 会向页面函数注入 __name 辅助调用，这里补一个空实现。
      await page.evaluate("globalThis.__name = globalThis.__name || ((fn) => fn);").catch(() => undefined);
      page.on("response", (response: Response) => {
        const url = response.url();
        const type = (response.headers()["content-type"] || "").toLowerCase();
        // 兼容老版分片（.m4s 画面 + .m4a 音频）与新版单文件渐进 MP4（sns-video-*.xhscdn.com/...mp4）。
        if (!captured.videoM4s && /\.m4s(\?|$)/i.test(url)) captured.videoM4s = url;
        if (!captured.audioM4a && /\.m4a(\?|$)/i.test(url)) captured.audioM4a = url;
        if (!captured.progressiveMp4 && type.startsWith("video/") && /\.mp4(\?|$)/i.test(url) && /xhscdn/i.test(url)) captured.progressiveMp4 = url;
      });

      await page.goto(video.sourceUrl!, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.waitForFunction(() => {
        const s = (window as unknown as Record<string, any>).__INITIAL_STATE__;
        const map = s?.note?.noteDetailMap || {};
        return Object.keys(map).some((key) => {
          const candidate = map[key]?.note;
          return Boolean(candidate && (candidate.video || candidate.title));
        }) || Boolean(document.querySelector("video"));
      }, undefined, { timeout: 25_000 }).catch(() => undefined);
      await page.waitForTimeout(1500);

      // 触发播放：未登录状态下也能产生真实媒体请求，并覆盖 __INITIAL_STATE__ 缺失的情况。
      const waitReady = async () => {
        await page.waitForSelector("video", { timeout: 15_000 }).catch(() => undefined);
        await page.evaluate(() => {
          const media = document.querySelector("video") as HTMLVideoElement | null;
          if (media) {
            media.muted = true;
            void media.play().catch(() => undefined);
          }
        });
        await page.waitForFunction(() => ((document.querySelector("video") as HTMLVideoElement | null)?.currentTime || 0) > 0, undefined, { timeout: 12_000 }).catch(() => undefined);
      };
      await waitReady();

      let state = await page.evaluate(extractStateInPage);
      if (!state?.videoUrl && !captured.videoM4s && !captured.progressiveMp4) {
        await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => undefined);
        await page.waitForTimeout(1500);
        await waitReady();
        state = await page.evaluate(extractStateInPage);
      }
      const dom = await page.evaluate(extractDomInPage);
      const title = state?.title || dom.title || video.title;
      const author = state?.author || dom.author || video.author;
      if (!state?.videoUrl && !captured.videoM4s && !captured.progressiveMp4) {
        if (state && (state.noteType === "normal" || state.imageCount > 0)) {
          throw new Error("这是小红书图文笔记，没有视频可供分析；请换成视频笔记链接");
        }
        const body = (await page.evaluate(() => (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 160))).trim();
        const loginWall = /\/login/i.test(page.url()) || /登录后|扫码登录|手机号登录/.test(body);
        const riskBlocked = /安全限制|当前网络存在风险|300012/.test(body) || /website-login\/error/i.test(page.url());
        if (riskBlocked) throw new Error("小红书触发了安全风控（提示当前网络/环境存在风险），请稍后重试或切换网络；解析使用独立匿名浏览器，不会登录或影响你的小红书账号。");
        throw new Error(loginWall
          ? "小红书链接已失效或要求登录（分享链接可能已过期）。请在 App 中重新复制最新分享链接后重试。"
          : `小红书页面已打开，但没有捕获到视频流${body ? `（页面提示：${body}）` : ""}。请确认链接可公开访问后重试。`);
      }
      return {
        title,
        author,
        duration: state?.duration || dom.duration || 0,
        coverUrl: dom.coverUrl || "",
        stateVideoUrl: state?.videoUrl || "",
        backupUrls: state?.backupUrls || [],
        stateAudioUrl: state?.audioUrl || "",
        captured,
        cookies: await browserCookies(context, video.sourceUrl!),
      };
    });

    if (process.env.VIRAL_DEBUG) console.error("[xhs-debug]", JSON.stringify({ ...result, cookies: result.cookies ? "***" : "" }));
    const mediaPath = path.join(MEDIA_DIR, `${video.id}.mp4`);
    const referer = "https://www.xiaohongshu.com/";
    // 候选顺序：页面状态里的主视频流（最可靠）→ 监听到的渐进 MP4 → 备用源。
    const progressiveCandidates = [
      result.stateVideoUrl,
      result.captured.progressiveMp4,
      ...result.backupUrls,
    ].filter((url, index, list) => Boolean(url) && list.indexOf(url) === index);

    let downloaded = false;
    let hasAudio = false;
    for (const candidate of progressiveCandidates) {
      try {
        await curlDownload(httpsUrl(candidate), mediaPath, referer, result.cookies);
        const info = await inspectMedia(mediaPath);
        if (!info.video) continue;
        downloaded = true;
        hasAudio = info.audio;
        break;
      } catch {
        // 尝试下一个候选源
      }
    }

    if (!downloaded) {
      const videoOnly = result.captured.videoM4s;
      if (!videoOnly) throw new Error("没有找到可下载的小红书视频源，请重试或换一条公开视频笔记");
      const videoPath = path.join(MEDIA_DIR, `${video.id}.video.m4s`);
      const audioPath = path.join(MEDIA_DIR, `${video.id}.audio.m4a`);
      await curlDownload(httpsUrl(videoOnly), videoPath, referer, result.cookies);
      const audioOnly = result.stateAudioUrl || result.captured.audioM4a;
      if (audioOnly) {
        await curlDownload(httpsUrl(audioOnly), audioPath, referer, result.cookies);
        await execFileAsync("ffmpeg", ["-y", "-i", videoPath, "-i", audioPath, "-c", "copy", mediaPath], { timeout: 180_000 });
        await unlink(audioPath).catch(() => undefined);
      } else {
        await execFileAsync("ffmpeg", ["-y", "-i", videoPath, "-c", "copy", mediaPath], { timeout: 180_000 });
      }
      await unlink(videoPath).catch(() => undefined);
      downloaded = true;
      hasAudio = (await inspectMedia(mediaPath)).audio;
    }

    // 单文件视频若只有画面没有声音，尝试补下载页面给出的音频轨再合并。
    if (downloaded && !hasAudio) {
      const audioOnly = result.stateAudioUrl || result.captured.audioM4a;
      if (audioOnly) {
        const audioPath = path.join(MEDIA_DIR, `${video.id}.audio.m4a`);
        const mergedPath = path.join(MEDIA_DIR, `${video.id}.merged.mp4`);
        try {
          await curlDownload(httpsUrl(audioOnly), audioPath, referer, result.cookies);
          await execFileAsync("ffmpeg", ["-y", "-i", mediaPath, "-i", audioPath, "-c", "copy", "-map", "0:v:0", "-map", "1:a:0", mergedPath], { timeout: 180_000 });
          await rename(mergedPath, mediaPath);
        } catch {
          await unlink(mergedPath).catch(() => undefined);
        } finally {
          await unlink(audioPath).catch(() => undefined);
        }
      }
    }

    const duration = await probeDuration(mediaPath);
    const coverPath = await makeCover(mediaPath, video.id, duration).catch(() => undefined);
    return { mediaPath, coverPath, duration, title: result.title || video.title, author: result.author || video.author };
  } catch (error) {
    throw new Error(`小红书解析未完成：${errorMessage(error)}`);
  }
}

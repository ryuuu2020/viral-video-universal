import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Response } from "playwright";
import type { VideoItem } from "../shared/types.ts";
import { MEDIA_DIR } from "./store.ts";
import { execFileAsync, errorMessage } from "./util.ts";
import { makeCover, probeDuration } from "./media.ts";
import { browserCookies, withBrowserContext } from "./browser.ts";

interface DouyinResult {
  title: string;
  author: string;
  duration: number;
  coverUrl?: string;
  videoUrl: string;
  audioUrl?: string;
  cookies?: string;
}

async function curlDownload(url: string, target: string, referer: string, cookies?: string) {
  const args = ["-L", "--fail", "--max-time", "300", "-A", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "-e", referer];
  if (cookies) args.push("-b", cookies);
  args.push(url, "-o", target);
  await execFileAsync("curl", args, { timeout: 320_000, maxBuffer: 2 * 1024 * 1024 });
}

export async function downloadDouyinVideo(video: VideoItem): Promise<Partial<VideoItem>> {
  if (!video.sourceUrl) throw new Error("缺少抖音链接");
  await mkdir(MEDIA_DIR, { recursive: true });
  try {
    const result = await withBrowserContext(async (context) => {
      const page = await context.newPage();
      let videoUrl = "";
      let audioUrl = "";
      let progressiveUrl = "";
      page.on("response", (response: Response) => {
        const url = response.url();
        const type = (response.headers()["content-type"] || "").toLowerCase();
        const isMp4 = type.includes("video") || /\.mp4(\?|$)/i.test(url);
        // 分片流（DASH：画面 / 音频分开）沿用原有特征。
        if (!videoUrl && url.includes("/media-video-") && isMp4) videoUrl = url;
        if (!audioUrl && url.includes("/media-audio-") && isMp4) audioUrl = url;
        // 部分作品直接返回单文件渐进 MP4（douyinvod / video/tos），没有 /media-* 路径。
        if (!progressiveUrl && isMp4 && /douyinvod\.com|\/video\/tos\//i.test(url)) progressiveUrl = url;
      });
      // 页面可能同时存在占位短片（douyinstatic.com/uuu_*.mp4），需跳过它，取真正的播放器。
      const pickRealVideo = `(() => {
        const vids = [...document.querySelectorAll("video")];
        return vids.find((v) => v.currentSrc && !/douyinstatic\.com/i.test(v.currentSrc)) || null;
      })()`;
      const waitReady = async () => {
        await page.waitForFunction(`(() => { const media = ${pickRealVideo}; return Boolean(media && Number.isFinite(media.duration) && media.duration > 0); })()`, undefined, { timeout: 25_000 }).catch(() => undefined);
        await page.evaluate(`(() => { const media = ${pickRealVideo}; if (media) { media.muted = true; void media.play().catch(() => undefined); } })()`);
        await page.waitForFunction(`(() => { const media = ${pickRealVideo}; return (media && media.currentTime || 0) > 0; })()`, undefined, { timeout: 12_000 }).catch(() => undefined);
      };
      await page.goto(video.sourceUrl!, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await waitReady();
      if (!videoUrl && !progressiveUrl) {
        await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => undefined);
        await waitReady();
      }
      if (!videoUrl) {
        // 渐进 MP4：以真实播放器的实际播放源为准（监听到的首个 douyinvod 响应可能是封面/预览短片）。
        const currentSrc = await page.evaluate(`(${pickRealVideo}?.currentSrc) || ""`) as string;
        if (/^https?:\/\//i.test(currentSrc) && !/douyinstatic\.com/i.test(currentSrc)) videoUrl = currentSrc;
        else if (progressiveUrl) videoUrl = progressiveUrl;
      }
      if (!videoUrl) throw new Error("抖音页面已打开，但没有捕获到实际视频流。若页面要求登录或验证，请在打开的浏览器中完成后再重试。");
      const metadata = await page.evaluate(`(() => {
        const authorLinks = [...document.querySelectorAll("a[href*='/user/']")].map((link) => (link.textContent || "").trim()).filter(Boolean);
        const media = ${pickRealVideo};
        const cover = document.querySelector("meta[property='og:image']");
        return {
          title: document.title.replace(/\s*[-–]\s*抖音\s*$/, "").replace(/\s+/g, " ").trim(),
          author: authorLinks.sort((a, b) => b.length - a.length)[0] || "",
          duration: (media && media.duration) || 0,
          coverUrl: (cover && cover.content) || (media && media.poster) || "",
        };
      })()`) as { title: string; author: string; duration: number; coverUrl: string };
      return { ...metadata, videoUrl, audioUrl, cookies: await browserCookies(context, video.sourceUrl!) } as DouyinResult;
    });
    const videoPath = path.join(MEDIA_DIR, `${video.id}.video.mp4`);
    const audioPath = path.join(MEDIA_DIR, `${video.id}.audio.mp4`);
    const mediaPath = path.join(MEDIA_DIR, `${video.id}.mp4`);
    const referer = video.sourceUrl || "https://www.douyin.com/";
    await curlDownload(result.videoUrl, videoPath, referer, result.cookies);
    if (result.audioUrl) {
      await curlDownload(result.audioUrl, audioPath, referer, result.cookies);
      await execFileAsync("ffmpeg", ["-y", "-i", videoPath, "-i", audioPath, "-c", "copy", mediaPath], { timeout: 180_000 });
      await import("node:fs/promises").then(({ unlink }) => Promise.all([unlink(videoPath).catch(() => undefined), unlink(audioPath).catch(() => undefined)]));
    } else {
      await execFileAsync("ffmpeg", ["-y", "-i", videoPath, "-c", "copy", mediaPath], { timeout: 180_000 });
      await import("node:fs/promises").then(({ unlink }) => unlink(videoPath).catch(() => undefined));
    }
    // 以实际下载文件时长为准（页面占位短片/元数据可能不可靠）。
    const duration = (await probeDuration(mediaPath).catch(() => result.duration)) || result.duration;
    const coverPath = await makeCover(mediaPath, video.id, duration).catch(() => undefined);
    return { mediaPath, coverPath, duration, title: result.title || video.title, author: result.author || video.author };
  } catch (error) {
    throw new Error(`抖音解析未完成：${errorMessage(error)}`);
  }
}

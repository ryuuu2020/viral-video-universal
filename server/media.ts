import { readdir, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { MEDIA_DIR } from "./store.ts";
import { cleanChildEnv, execFileAsync, resolveOutboundProxy } from "./util.ts";
import type { VideoItem } from "../shared/types.ts";
import { downloadChannelsVideo } from "./channels.ts";
import { downloadDouyinVideo } from "./douyin.ts";
import { downloadXiaohongshuVideo } from "./xiaohongshu.ts";

export async function probeDuration(mediaPath: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", mediaPath]);
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("无法读取视频时长");
  return duration;
}

export async function normalizeRecording(inputPath: string, id: string): Promise<string> {
  const outputPath = path.join(MEDIA_DIR, `${id}.recording.mp4`);
  if (path.resolve(inputPath) === path.resolve(outputPath)) return outputPath;
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name", "-of", "json", inputPath]);
  const data = JSON.parse(stdout) as { streams?: { codec_type?: string; codec_name?: string }[] };
  const streams = data.streams || [];
  if (!streams.some((stream) => stream.codec_type === "video")) throw new Error("这个文件没有视频画面，请选择手机或电脑录屏");
  const playableMp4 = path.extname(inputPath).toLowerCase() === ".mp4"
    && streams.some((stream) => stream.codec_type === "video" && stream.codec_name === "h264")
    && streams.filter((stream) => stream.codec_type === "audio").every((stream) => stream.codec_name === "aac");
  if (playableMp4) {
    await rename(inputPath, outputPath);
    return outputPath;
  }
  await execFileAsync("ffmpeg", ["-y", "-i", inputPath, "-map", "0:v:0", "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-movflags", "+faststart", outputPath], { timeout: 15 * 60_000 });
  await unlink(inputPath).catch(() => undefined);
  return outputPath;
}

export async function makeCover(mediaPath: string, id: string, duration: number): Promise<string> {
  const coverPath = path.join(MEDIA_DIR, `${id}.jpg`);
  await execFileAsync("ffmpeg", ["-y", "-ss", String(Math.min(1, duration / 3)), "-i", mediaPath, "-frames:v", "1", "-vf", "scale=720:-2", coverPath], { timeout: 120_000 });
  return coverPath;
}

interface YtMetadata {
  title?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
  repost_count?: number;
}

/** 只探测时长，用于长视频选择更低清晰度与更宽松的超时。 */
async function probeYtDuration(url: string, proxy: string | undefined): Promise<number | undefined> {
  try {
    const { stdout } = await execFileAsync("yt-dlp", [
      "--no-playlist", "--no-warnings", "--skip-download",
      ...(proxy ? ["--proxy", proxy] : []),
      "--print", "%(duration)s", url,
    ], { timeout: 90_000 });
    const value = Number(stdout.trim().split(/\r?\n/).pop());
    return Number.isFinite(value) && value > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

/** 清理上次失败留下的分片 / 临时文件，避免续传时混入过期分片。 */
async function cleanPartialMedia(id: string): Promise<void> {
  const files = await readdir(MEDIA_DIR);
  await Promise.all(files
    .filter((file) => file.startsWith(`${id}.`) && (file.includes(".part") || file.endsWith(".ytdl") || file.includes("-Frag")))
    .map((file) => unlink(path.join(MEDIA_DIR, file)).catch(() => undefined)));
}

export async function downloadVideo(video: VideoItem): Promise<Partial<VideoItem>> {
  if (!video.sourceUrl) throw new Error("缺少视频链接");
  if (video.platform === "channels") return downloadChannelsVideo(video);
  if (video.platform === "douyin") return downloadDouyinVideo(video);
  if (video.platform === "xiaohongshu") return downloadXiaohongshuVideo(video);
  const output = path.join(MEDIA_DIR, `${video.id}.%(ext)s`);
  const proxy = await resolveOutboundProxy();
  await cleanPartialMedia(video.id);
  const durationHint = video.platform === "youtube" ? undefined : await probeYtDuration(video.sourceUrl, proxy);
  const longVideo = (durationHint || 0) >= 30 * 60;
  const format = video.platform === "youtube"
    ? "worstvideo[height<=360]+worstaudio/bestaudio/worst"
    : (durationHint || 0) >= 2 * 3600
      ? "bv*[height<=360]+ba/b[height<=360]/b"
      : (durationHint || 0) >= 30 * 60
        ? "bv*[height<=480]+ba/b[height<=480]/b"
        : "bv*[height<=720]+ba/b[height<=720]/b";
  // 长视频按每 1 秒时长预留 1.5 秒下载时间，最少 10 分钟、最多 3 小时；同时放宽体积上限。
  const timeoutMs = longVideo
    ? Math.min(180 * 60_000, Math.max(10 * 60_000, (durationHint || 0) * 1500))
    : 10 * 60_000;
  const maxFilesize = longVideo ? "3G" : "500M";
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync("yt-dlp", [
      "--no-playlist", "--no-warnings", "--restrict-filenames", "--max-filesize", maxFilesize, "--concurrent-fragments", "8",
      ...(proxy ? ["--proxy", proxy] : []),
      "--merge-output-format", "mp4", "--format", format,
      "--print-json", "--output", output, video.sourceUrl,
    ], { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, env: cleanChildEnv({ ...(proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy } : {}) }) }));
  } catch (error) {
    const err = error as { killed?: boolean; signal?: string | null; stderr?: string; message?: string };
    if (err.killed || err.signal) {
      const minutes = Math.round(timeoutMs / 60_000);
      throw new Error(`下载超时（等待 ${minutes} 分钟未完成），视频时长约 ${durationHint ? Math.round(durationHint / 60) : "未知"} 分钟，请重试或稍后再导入`);
    }
    throw error;
  }
  const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
  const metadata = JSON.parse(lines[lines.length - 1]) as YtMetadata;
  const files = await readdir(MEDIA_DIR);
  const candidates = files.filter((file) => file.startsWith(`${video.id}.`) && /\.(mp4|mov|mkv|webm|m4v|m4a)$/i.test(file));
  if (!candidates.length) throw new Error("下载结束，但没有找到可播放的视频文件");
  const withStats = await Promise.all(candidates.map(async (file) => ({ file, info: await stat(path.join(MEDIA_DIR, file)) })));
  withStats.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
  const mediaPath = path.join(MEDIA_DIR, withStats[0].file);
  const duration = metadata.duration || await probeDuration(mediaPath);
  const coverPath = await makeCover(mediaPath, video.id, duration).catch(() => undefined);
  return {
    mediaPath, coverPath, duration,
    title: metadata.title?.replace(/\s+/g, " ").trim() || video.title,
    author: metadata.uploader?.trim() || metadata.channel?.trim() || video.author,
    metrics: {
      plays: metadata.view_count,
      likes: metadata.like_count,
      comments: metadata.comment_count,
      shares: metadata.repost_count,
    },
  };
}

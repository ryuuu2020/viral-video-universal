import { store } from "./store.ts";
import { downloadVideo } from "./media.ts";
import { transcribeMedia } from "./transcribe.ts";
import { analyzeVideo } from "./analysis.ts";
import { enrichDouyinVideo } from "./douyinMeta.ts";
import { detectPlatform, errorMessage } from "./util.ts";
import { completeJob, failJob, startJob, updateJob } from "./jobs.ts";

const running = new Set<string>();
const cancelled = new Set<string>();

export function cancelPipeline(id: string) { cancelled.add(id); }

export async function runTranscription(id: string) {
  if (cancelled.has(id)) return;
  const video = store.get(id);
  if (!video.mediaPath) throw new Error("没有可识别的视频文件");
  await store.patch(id, { status: "transcribing", error: undefined });
  startJob(id, "transcribe", video.duration, "正在按 60 秒音频块识别");
  try {
    const transcript = await transcribeMedia(video.mediaPath, async (progress) => {
      updateJob(id, {
        completedSeconds: progress.completedSeconds,
        currentChunk: progress.currentChunk,
        totalChunks: progress.totalChunks,
        message: `已识别 ${progress.currentChunk} / ${progress.totalChunks} 个音频块`,
      }, true);
      await store.patch(id, { transcript: progress.transcript, transcriptSource: "本机 SenseVoice · 分块识别" });
    });
    if (cancelled.has(id)) return;
    await store.patch(id, { transcript, transcriptSource: "本机 SenseVoice · 分块识别", status: "ready", error: undefined });
    completeJob(id, "转录完成，开始分析");
    await runAnalysis(id);
  } catch (error) {
    if (cancelled.has(id)) return;
    failJob(id, `转录未完成：${errorMessage(error)}`);
    await store.patch(id, { status: "ready", error: `转录未完成：${errorMessage(error)}` });
    throw error;
  }
}

export async function runAnalysis(id: string) {
  if (cancelled.has(id)) return;
  const video = store.get(id);
  if (!video.transcript.length) throw new Error("需要先有字幕才能分析");
  await store.patch(id, { status: "analyzing", error: undefined });
  startJob(id, "analyze", 0, "正在分析结构、观点和证据");
  try {
    const analysis = await analyzeVideo({ ...video, status: "analyzing" });
    if (cancelled.has(id)) return;
    await store.patch(id, { analysis, status: "complete", error: analysis.warning || undefined });
    completeJob(id, "分析完成");
  } catch (error) {
    if (cancelled.has(id)) return;
    failJob(id, `分析未完成：${errorMessage(error)}`);
    await store.patch(id, { status: "ready", error: `分析未完成：${errorMessage(error)}` });
    throw error;
  }
}

export function startPipeline(id: string, download = true) {
  if (running.has(id)) return;
  cancelled.delete(id);
  running.add(id);
  void (async () => {
    try {
      let video = store.get(id);
      const detectedPlatform = video.sourceUrl ? detectPlatform(video.sourceUrl) : video.platform;
      if (detectedPlatform !== video.platform) video = await store.patch(id, { platform: detectedPlatform });
      if (download || !video.mediaPath) {
        startJob(id, "download", 0, "正在下载并整理视频");
        await store.patch(id, { status: "downloading", error: undefined });
        let patch = await downloadVideo(video);
        if (video.platform === "douyin") {
          const extra = await enrichDouyinVideo(video).catch(() => undefined);
          if (extra) patch = { ...patch, ...extra, metrics: { ...(patch.metrics || {}), ...(extra.metrics || {}) } };
        }
        if (cancelled.has(id)) return;
        video = await store.patch(id, { ...patch, status: patch.mediaPath ? "ready" : "error" });
        if (!patch.mediaPath) { failJob(id, patch.error || "没有可用视频文件"); return; }
      }
      await runTranscription(id);
    } catch (error) {
      if (cancelled.has(id)) return;
      failJob(id, errorMessage(error));
      try {
        const current = store.get(id);
        if (current.status !== "ready" || !current.error) {
          await store.patch(id, { status: current.mediaPath ? "ready" : "error", error: errorMessage(error) });
        }
      } catch { /* the record was deleted while its worker was finishing */ }
    } finally {
      running.delete(id);
      cancelled.delete(id);
    }
  })();
}

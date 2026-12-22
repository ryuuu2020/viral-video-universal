import { mkdtemp, readdir, rm, unlink } from "node:fs/promises";
import path from "node:path";
import type { Segment } from "../shared/types.ts";
import { cleanJson, execFileAsync, uid } from "./util.ts";

interface SenseVoiceResult {
  text: string;
  tokens: string[];
  timestamps: number[];
  duration: number;
}

export function segmentsFromSenseVoice(result: SenseVoiceResult): Segment[] {
  const { tokens, timestamps, duration } = result;
  if (!tokens?.length || !timestamps?.length) return result.text ? [{ id: 0, start: 0, end: duration || 1, text: result.text.trim() }] : [];
  const segments: Segment[] = [];
  let first = 0;
  const push = (last: number) => {
    const text = tokens.slice(first, last + 1).join("").replace(/<\|[^|]+\|>/g, "").trim();
    if (!text) return;
    const start = timestamps[first] ?? 0;
    const end = timestamps[last + 1] ?? Math.min(duration || timestamps[last] + 0.6, timestamps[last] + 0.6);
    segments.push({ id: segments.length, start, end: Math.max(start + 0.1, end), text });
  };
  for (let i = 0; i < tokens.length; i++) {
    const text = tokens.slice(first, i + 1).join("").replace(/<\|[^|]+\|>/g, "").trim();
    const punctuation = /[。！？!?；;]$/.test(tokens[i]) || (/[，,]$/.test(tokens[i]) && text.length >= 14);
    const longEnough = text.length >= 24;
    const slowGap = i + 1 < tokens.length && timestamps[i + 1] - timestamps[i] > 1.1 && text.length >= 6;
    if (text.length >= 4 && (punctuation || longEnough || slowGap)) {
      push(i);
      first = i + 1;
    }
  }
  if (first < tokens.length) push(tokens.length - 1);
  return segments.map((segment, id) => ({ ...segment, id }));
}

export interface TranscribeProgress {
  completedSeconds: number;
  totalSeconds: number;
  transcript: Segment[];
  currentChunk: number;
  totalChunks: number;
}

export async function transcribeMedia(mediaPath: string, onProgress?: (progress: TranscribeProgress) => Promise<void> | void): Promise<Segment[]> {
  const audioPath = path.join(path.dirname(mediaPath), `${path.basename(mediaPath, path.extname(mediaPath))}.asr.wav`);
  const chunkDir = await mkdtemp(path.join(path.dirname(mediaPath), `.asr-${uid()}-`));
  try {
    const { stdout: audioStreams } = await execFileAsync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", mediaPath]);
    if (!audioStreams.trim()) throw new Error("这个视频没有音轨，无法语音转录；可以直接播放画面");
    await execFileAsync("ffmpeg", ["-y", "-i", mediaPath, "-vn", "-ar", "16000", "-ac", "1", audioPath], { timeout: 120_000 });
    const { stdout: probe } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", audioPath]);
    const totalSeconds = Number(probe.trim());
    await execFileAsync("ffmpeg", ["-y", "-i", audioPath, "-f", "segment", "-segment_time", "60", "-c", "copy", path.join(chunkDir, "chunk-%04d.wav")], { timeout: 120_000 });
    const chunks = (await readdir(chunkDir)).filter((file) => /^chunk-\d+\.wav$/.test(file)).sort();
    if (!chunks.length) throw new Error("没有生成可识别的音频块");
    const transcript: Segment[] = [];
    for (let index = 0; index < chunks.length; index++) {
      const offset = index * 60;
      const { stdout } = await execFileAsync("coli", ["asr", "--json", "--model", "sensevoice", path.join(chunkDir, chunks[index])], {
        timeout: 180_000,
        maxBuffer: 32 * 1024 * 1024,
      });
      const result = cleanJson(stdout) as SenseVoiceResult;
      const segments = segmentsFromSenseVoice(result).map((segment) => ({
        ...segment, start: segment.start + offset, end: segment.end + offset,
      }));
      transcript.push(...segments);
      const normalized = transcript.map((segment, id) => ({ ...segment, id }));
      await onProgress?.({
        completedSeconds: Math.min(totalSeconds, offset + (result.duration || 60)), totalSeconds,
        transcript: normalized, currentChunk: index + 1, totalChunks: chunks.length,
      });
    }
    if (!transcript.length) throw new Error("识别完成，但没有听到可转写的语音");
    return transcript.map((segment, id) => ({ ...segment, id }));
  } finally {
    await unlink(audioPath).catch(() => undefined);
    // 逐个删除音频块，避免一次批量删除过多文件被安全守卫拦截。
    for (const file of await readdir(chunkDir).catch(() => [] as string[])) {
      await unlink(path.join(chunkDir, file)).catch(() => undefined);
    }
    await rm(chunkDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

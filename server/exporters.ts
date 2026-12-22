import type { Segment, VideoItem } from "../shared/types.ts";
import { formatClock } from "./util.ts";
import { BEAT_LABELS, PLATFORM_LABELS } from "../shared/types.ts";

function srtClock(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(ms / 3_600_000);
  const mins = Math.floor((ms % 3_600_000) / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}

export function toSrt(segments: Segment[]): string {
  return segments.map((segment, index) => `${index + 1}\n${srtClock(segment.start)} --> ${srtClock(segment.end)}\n${segment.text}\n`).join("\n");
}

export function toMarkdown(video: VideoItem): string {
  const analysis = video.analysis;
  const lines = [`# ${video.title}`, "", `> ${PLATFORM_LABELS[video.platform]} · ${video.author} · ${formatClock(video.duration)}`, video.sourceUrl || "本地上传", ""];
  if (video.notes) lines.push("## 研究备注", "", video.notes, "");
  if (analysis) {
    lines.push("## 内容摘要", "", analysis.summary, "", `目标观众：${analysis.audience}`, "");
    lines.push("## 开头钩子", "", `**${analysis.hook.type} · ${analysis.hook.strength}** [${formatClock(analysis.hook.start)}]`, "", analysis.hook.quote, "", analysis.hook.analysis, "");
    lines.push("## 结构时间轴", "");
    analysis.beats.forEach((beat) => lines.push(`### [${formatClock(beat.start)}] ${BEAT_LABELS[beat.kind]}${beat.note ? `（${beat.note}）` : ""} · ${beat.title}`, "", beat.summary, "", `> ${beat.evidence}`, "", `技巧：${beat.technique}`, ""));
    lines.push("## 核心观点", "");
    analysis.highlights.forEach((highlight) => lines.push(`- [${formatClock(highlight.start)}–${formatClock(highlight.end)}] **${highlight.title}**（研究价值 ${highlight.score}）：${highlight.reason}`));
    lines.push("", "## 优点", "", ...analysis.strengths.map((item) => `- ${item}`), "", "## 风险与边界", "", ...analysis.risks.map((item) => `- ${item}`), "", "## 后续研究方向", "", ...analysis.opportunities.map((item) => `- ${item}`), "");
  }
  lines.push("## 逐字稿", "");
  video.transcript.forEach((segment) => lines.push(`[${formatClock(segment.start)}] ${segment.text}`, ""));
  if (video.comments.length) {
    lines.push("## 观点评论", "");
    video.comments.forEach((comment) => lines.push(`- **${comment.author}**（${comment.type}，${comment.likes} 赞）：${comment.text}`));
  }
  lines.push("", "---", `分析引擎：${analysis?.engine || "未分析"}`, `导出时间：${new Date().toISOString()}`);
  return lines.join("\n");
}

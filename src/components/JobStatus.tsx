import { AlertCircle, HeartPulse, RefreshCw } from "lucide-react";
import type { JobProgress, VideoStatus } from "../../shared/types.ts";
import { clock } from "../format.ts";

interface Props {
  job: JobProgress | null;
  status: VideoStatus;
  error?: string;
  onRetry: () => void;
}

const STAGE = { download: "下载与整理", transcribe: "语音转录", analyze: "AI 分析" } as const;

export function JobStatus({ job, status, error, onRetry }: Props) {
  const busy = ["downloading", "transcribing", "analyzing"].includes(status);
  const missing = !job && busy;
  const stalled = Boolean(job?.stalled || missing);
  const active = Boolean(job?.active);
  const progress = typeof job?.progress === "number" ? Math.max(0, Math.min(1, job.progress)) : undefined;
  const elapsed = job ? Math.max(0, Math.floor((Date.parse(job.updatedAt) - Date.parse(job.startedAt)) / 1000)) : 0;
  const headline = missing ? "后台没有找到正在运行的任务" : stalled ? "识别可能卡住了" : job ? `${STAGE[job.stage]}进行中` : "任务需要处理";
  const detail = missing
    ? "页面状态与后台任务不一致，可以重新开始转录。"
    : stalled
      ? "已经 2 分钟没有完成新的音频块。可以重试，已识别的字幕会保留。"
      : job?.message || error || "正在处理";
  return <div className={`process-banner job-status ${stalled ? "has-error" : ""}`}>
    {stalled ? <AlertCircle size={17} /> : <HeartPulse size={17} />}
    <div className="job-status-body">
      <div className="job-status-heading"><strong>{headline}</strong>{job?.currentChunk && job.totalChunks ? <span>第 {job.currentChunk} / {job.totalChunks} 块</span> : null}</div>
      <div className="job-progress-track"><span className={progress === undefined && active ? "indeterminate" : ""} style={{ width: `${(progress ?? 0) * 100}%` }} /></div>
      <div className="job-status-metrics">
        {progress !== undefined && <span>{Math.round(progress * 100)}% · 已处理 {clock(job!.completedSeconds)} / {clock(job!.totalSeconds)}</span>}
        {job && <span>已运行 {clock(elapsed)}</span>}
        {job?.etaSeconds !== undefined && active && <span>预计剩余约 {clock(job.etaSeconds)}</span>}
        {job?.active && <span>服务在线 · 心跳 {new Date(job.updatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>}
      </div>
      <p>{detail}</p>
      {(job?.error || error) && <p className="job-error">{job?.error || error}</p>}
    </div>
    {(stalled || error) && <button onClick={onRetry}><RefreshCw size={13} />重试</button>}
  </div>;
}

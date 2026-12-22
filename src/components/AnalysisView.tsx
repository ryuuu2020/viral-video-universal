import { ArrowLeft, Captions, Check, Copy, Download, ExternalLink, Heart, Highlighter, MessageCircleQuestion, MessagesSquare, PenLine, Play, RefreshCw, ShieldCheck, Trash2, Workflow } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BEAT_LABELS, PLATFORM_LABELS, type JobProgress, type StructureBeat, type VideoItem } from "../../shared/types.ts";
import { api } from "../api.ts";
import { activeSegmentIndex, clock, copyText } from "../format.ts";
import { coverUrl } from "./LibraryView.tsx";
import { TranscriptPanel } from "./TranscriptPanel.tsx";
import { ChatPanel } from "./ChatPanel.tsx";
import { CommentsPanel } from "./CommentsPanel.tsx";
import { ScriptPanel } from "./ScriptPanel.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";
import { JobStatus } from "./JobStatus.tsx";
import { splitTitleTags } from "../titleTags.ts";

type Stage = "breakdown" | "scripts" | "review";
type BreakdownView = "structure" | "highlights" | "comments";
type OriginalTab = "transcript" | "chat";
const STAGES = [
  { id: "breakdown" as const, label: "爆款拆解", icon: Workflow },
  { id: "scripts" as const, label: "仿写脚本", icon: PenLine },
  { id: "review" as const, label: "内容预检", icon: ShieldCheck },
];

interface Props {
  video: VideoItem;
  aiConfigured: boolean;
  onBack: () => void;
  onVideo: (video: VideoItem) => void;
  onDelete: (id: string) => void;
  onOpenSettings: () => void;
  onToast: (message: string) => void;
  onImportRecording: () => void;
}

export function AnalysisView({ video, aiConfigured, onBack, onVideo, onDelete, onOpenSettings, onToast, onImportRecording }: Props) {
  const [stage, setStage] = useState<Stage>("breakdown");
  const [breakdownView, setBreakdownView] = useState<BreakdownView>("structure");
  const [originalTab, setOriginalTab] = useState<OriginalTab>("transcript");
  const [currentTime, setCurrentTime] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleBusyRef = useRef(false);
  const [job, setJob] = useState<JobProgress | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stages = STAGES;
  useEffect(() => { setCurrentTime(0); setStage("breakdown"); setBreakdownView("structure"); setOriginalTab("transcript"); setConfirmDelete(false); setEditingTitle(false); }, [video.id]);
  useEffect(() => { if (editingTitle) { titleInputRef.current?.focus(); titleInputRef.current?.select(); } }, [editingTitle]);
  const activeIndex = activeSegmentIndex(video.transcript, currentTime);
  const titleParts = splitTitleTags(video.title);
  const startEditTitle = () => { setTitleDraft(titleParts.title); setEditingTitle(true); };
  const saveTitle = async () => {
    if (savingTitle || titleBusyRef.current) return;
    titleBusyRef.current = true;
    const nextTitle = titleDraft.trim();
    setEditingTitle(false);
    if (!nextTitle || nextTitle === titleParts.title) { titleBusyRef.current = false; return; }
    setSavingTitle(true);
    try {
      const fullTitle = [nextTitle, titleParts.tags].filter(Boolean).join(" ");
      onVideo(await api.patch(video.id, { title: fullTitle }));
      onToast("标题已更新");
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { titleBusyRef.current = false; setSavingTitle(false); }
  };
  const activeSegment = video.transcript[activeIndex];
  const activeBeat = video.analysis?.beats.find((beat) => currentTime >= beat.start && currentTime < beat.end);
  const busy = ["downloading", "transcribing", "analyzing"].includes(video.status);
  useEffect(() => {
    let live = true;
    const load = () => { void api.job(video.id).then((next) => { if (live) setJob(next); }).catch(() => undefined); };
    load();
    if (!busy) return;
    const timer = window.setInterval(load, 2000);
    return () => { live = false; window.clearInterval(timer); };
  }, [video.id, busy]);
  const seek = (time: number) => {
    setCurrentTime(time);
    if (videoRef.current) { videoRef.current.currentTime = time; void videoRef.current.play().catch(() => undefined); }
    const stage = document.querySelector(".analysis-workspace");
    if (stage && window.innerWidth < 1080) stage.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const reanalyze = () => { void api.analyze(video.id).then(onVideo).catch((error) => onToast(error.message)); };
  const retry = () => { void api.retry(video.id).then(onVideo).catch((error) => onToast(error.message)); };
  return <main className="analysis-page">
    <header className="analysis-header">
      <button className="icon-button back-button" onClick={onBack} aria-label="返回素材库"><ArrowLeft size={20} /></button>
      <div className="analysis-title"><div className="record-line"><span>{video.ref}</span><span>{PLATFORM_LABELS[video.platform]}</span><span>{video.author}</span><span>{clock(video.duration)}</span>{video.isDemo && <strong>虚构示例</strong>}</div><div className="title-line"><h1>{titleParts.title}</h1>{editingTitle ? <input ref={titleInputRef} className="title-edit-input" value={titleDraft} placeholder="输入新标题" aria-label="输入新标题" onChange={(event) => setTitleDraft(event.target.value)} onKeyDown={(event) => { if (event.nativeEvent.isComposing) return; if (event.key === "Enter") { event.preventDefault(); void saveTitle(); } else if (event.key === "Escape") { setEditingTitle(false); } }} onBlur={() => void saveTitle()} /> : <button className="new-title-button" disabled={savingTitle} onClick={startEditTitle}>创建新标题</button>}</div>{titleParts.tags && <div className="title-tags">{titleParts.tags}</div>}</div>
      <div className="analysis-actions">
        <button className={`icon-button ${video.favorite ? "is-favorite" : ""}`} aria-label={video.favorite ? "取消收藏" : "收藏"} onClick={() => { void api.patch(video.id, { favorite: !video.favorite }).then(onVideo); }}><Heart size={18} fill={video.favorite ? "currentColor" : "none"} /></button>
        {video.sourceUrl && <a className="icon-button" href={video.sourceUrl} target="_blank" rel="noreferrer" aria-label="打开原视频"><ExternalLink size={18} /></a>}
        <a className="icon-button export-button" href={`/api/videos/${video.id}/export?format=markdown`} aria-label="导出拆解" title="导出拆解"><Download size={17} /></a>
        <button className={`icon-button delete-button ${confirmDelete ? "confirm" : ""}`} onClick={() => { if (confirmDelete) onDelete(video.id); else { setConfirmDelete(true); window.setTimeout(() => setConfirmDelete(false), 3000); } }} aria-label={confirmDelete ? "再次点击确认删除" : "删除素材"} title={confirmDelete ? "再次点击确认删除" : "删除素材"}>{confirmDelete ? <Check size={18} /> : <Trash2 size={18} />}</button>
      </div>
    </header>
    <div className="analysis-workspace">
      <div className="analysis-top">
        <section className="media-column" aria-label="视频播放">
          <div className={`video-stage ${!video.mediaPath ? "poster-only" : ""}`}>
            {video.mediaPath ? <video ref={videoRef} src={`/media/${video.id}/video`} poster={coverUrl(video)} controls playsInline preload="metadata" onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} onSeeked={(event) => setCurrentTime(event.currentTarget.currentTime)} /> : <><img src={coverUrl(video)} alt="示例素材封面" /><div className="poster-note"><Play size={15} />示例仅有文稿，点击证据可浏览时间点</div></>}
          </div>
          <div className="now-caption" aria-live="off"><span className="timecode">{clock(currentTime)}</span><p>{activeSegment?.text || (video.transcript.length ? "点击字幕或时间点开始精读" : "字幕生成后，当前口播会显示在这里")}</p></div>
          {video.platform === "channels" && !video.mediaPath && <button className="button secondary small channels-recording-link" onClick={onImportRecording}>导入录屏</button>}
        </section>
        <section className="meta-column" aria-label="爆款结构与原片">
          {video.analysis ? <RetentionTimeline video={video} currentTime={currentTime} activeBeat={activeBeat} onSeek={seek} /> : <div className="timeline-empty"><Workflow size={20} /><div><strong>结构时间轴等待生成</strong><p>{video.transcript.length ? "字幕已就绪，可以开始分析。" : "先完成视频下载与语音转录。"}</p></div>{video.transcript.length > 0 && <button className="button secondary small" onClick={reanalyze}>开始分析</button>}</div>}
          <div className="card-original">
            <div className="card-original-tabs">
              <button className={originalTab === "transcript" ? "active" : ""} onClick={() => setOriginalTab("transcript")}><Captions size={14} />原片字幕</button>
              <button className={originalTab === "chat" ? "active" : ""} onClick={() => setOriginalTab("chat")}><MessageCircleQuestion size={14} />问原片</button>
            </div>
            <div className="card-original-body">
              {originalTab === "transcript" ? <TranscriptPanel video={video} currentTime={currentTime} onSeek={seek} /> : <ChatPanel video={video} aiConfigured={aiConfigured} onSeek={seek} onOpenSettings={onOpenSettings} />}
            </div>
          </div>
          {(video.error || busy || job?.active) && <JobStatus job={job} status={video.status} error={video.error} onRetry={retry} />}
        </section>
      </div>
      <section className="evidence-panel" aria-label="爆款创作工作面板">
        <div className="evidence-tabs stage-tabs">{stages.map(({ id, label, icon: Icon }, index) => <button key={id} className={stage === id ? "active" : ""} onClick={() => setStage(id)}><span className="stage-number">{index + 1}</span><Icon size={16} /><span>{label}</span></button>)}<button className="refresh-analysis" onClick={reanalyze} disabled={!video.transcript.length || busy} aria-label="重新拆解" title="重新拆解"><RefreshCw size={15} /></button></div>
        <div className={`evidence-content content-${stage}`}>
          {stage === "breakdown" && <div className="breakdown-panel"><div className="breakdown-subnav"><button className={breakdownView === "structure" ? "active" : ""} onClick={() => setBreakdownView("structure")}><Workflow size={15} />精读</button><button className={breakdownView === "highlights" ? "active" : ""} onClick={() => setBreakdownView("highlights")}><Highlighter size={15} />观点</button><button className={breakdownView === "comments" ? "active" : ""} onClick={() => setBreakdownView("comments")}><MessagesSquare size={15} />评论{video.comments.length > 0 ? ` ${video.comments.length}` : ""}</button></div><div className="breakdown-content">{breakdownView === "structure" && (video.analysis ? <><DeepRead video={video} onSeek={seek} onAnalyze={reanalyze} /><SignalChips video={video} /></> : <EmptyAnalysis video={video} onAnalyze={reanalyze} />)}{breakdownView === "highlights" && <HighlightsPanel video={video} onSeek={seek} onToast={onToast} onAnalyze={reanalyze} />}{breakdownView === "comments" && <CommentsPanel video={video} onVideo={onVideo} />}</div></div>}
          {stage === "scripts" && <ScriptPanel video={video} aiAvailable={aiConfigured} onVideo={onVideo} onOpenSettings={onOpenSettings} onCreated={() => setStage("review")} onToast={onToast} />}
          {stage === "review" && <ReviewPanel video={video} onVideo={onVideo} onCreateScript={() => setStage("scripts")} onToast={onToast} />}
        </div>
      </section>
    </div>
  </main>;
}



function RetentionTimeline({ video, currentTime, activeBeat, onSeek }: { video: VideoItem; currentTime: number; activeBeat?: StructureBeat; onSeek: (time: number) => void }) {
  const analysis = video.analysis!;
  const duration = video.duration || video.transcript.at(-1)?.end || 1;
  return <div className="retention-block">
    <div className="retention-heading"><h2>爆款结构</h2><span>{analysis.beats.length} 段</span></div>
    <div className="retention-timeline" role="group" aria-label="视频结构时间轴">
      {analysis.beats.map((beat) => <button key={beat.id} className={`beat-segment beat-${beat.kind} ${activeBeat?.id === beat.id ? "active" : ""}`} style={{ flexGrow: Math.max(0.3, beat.end - beat.start) }} onClick={() => onSeek(beat.start)} aria-label={`${BEAT_LABELS[beat.kind]}${beat.note ? ` ${beat.note}` : ""} ${beat.title}，${clock(beat.start)}`} title={`${BEAT_LABELS[beat.kind]}${beat.note ? ` · ${beat.note}` : ""} · ${beat.title}`}><span>{BEAT_LABELS[beat.kind]}</span><small>{clock(beat.start)}</small></button>)}
      <span className="timeline-playhead" style={{ left: `${Math.min(100, Math.max(0, currentTime / duration * 100))}%` }} />
    </div>
    <div className="retention-insight"><span>钩子<strong>{analysis.hook.type}</strong></span><span>观点<strong>{analysis.highlights.length} 条</strong></span><span>内容<strong>{analysis.beats.filter((beat) => beat.kind === "content" || beat.kind === "value").length} 段</strong></span>{analysis.beats.some((beat) => beat.kind === "turn" || beat.note === "反转") && <span>反转点<strong>{clock(analysis.beats.find((beat) => beat.kind === "turn" || beat.note === "反转")!.start)}</strong></span>}</div>
  </div>;
}

function EmptyAnalysis({ video, onAnalyze }: { video: VideoItem; onAnalyze: () => void }) {
  return <div className="panel-empty"><Workflow size={30} /><h3>还没有拆解结果</h3><p>{video.transcript.length ? "字幕已经准备好，可以生成结构、观点和精读。" : "完成转录后，这里会出现可点击证据的分析。"}</p>{video.transcript.length > 0 && <button className="button primary" onClick={onAnalyze}>开始拆解</button>}</div>;
}

function DeepRead({ video, onSeek, onAnalyze }: { video: VideoItem; onSeek: (time: number) => void; onAnalyze: () => void }) {
  const analysis = video.analysis;
  if (!analysis) return <EmptyAnalysis video={video} onAnalyze={onAnalyze} />;
  return <article className="deep-read">
    {analysis.warning && <p className="inline-warning">{analysis.warning}</p>}
    <section><p className="read-lead">{analysis.summary}</p></section>
    <section><h3>目标观众</h3><p>{analysis.audience}</p></section>
    <section><h3>值得学习的地方</h3><ol className="analysis-list">{analysis.strengths.map((item, index) => <li key={index}>{item}</li>)}</ol></section>
    <section><h3>流失风险与适用边界</h3><ol className="analysis-list risk">{analysis.risks.map((item, index) => <li key={index}>{item}</li>)}</ol></section>
    <section><h3>后续研究线索</h3><ol className="analysis-list opportunity">{analysis.opportunities.map((item, index) => <li key={index}>{item}</li>)}</ol></section>
    <p className="analysis-footnote">精读结论由 {analysis.engine} 生成。本文不是真实完播率报告，视觉表达仍需结合原片人工判断。</p>
  </article>;
}



function SignalChips({ video }: { video: VideoItem }) {
  const signals = video.analysis?.signals;
  if (!signals) return null;
  return <div className="structure-signals" aria-label="拆解信号"><div className="signal-chips">
    <span>选题<strong>{signals.topic}</strong></span>
    <span>语速<strong>{signals.charsPerSecond}</strong> 字/秒</span>
    <span>疑问<strong>{signals.questionCount}</strong> 处</span>
    <span>数字<strong>{signals.numberCount}</strong> 处</span>
    <span>转折<strong>{signals.contrastCount}</strong> 处</span>
    <span>互动引导<strong>{signals.ctaCount}</strong> 处</span>
    {signals.techniques.map((tag) => <span className="tag" key={tag}>{tag}</span>)}
  </div></div>;
}

function HighlightsPanel({ video, onSeek, onToast, onAnalyze }: { video: VideoItem; onSeek: (time: number) => void; onToast: (message: string) => void; onAnalyze: () => void }) {
  const analysis = video.analysis;
  const [copied, setCopied] = useState<string>();
  const copy = async (id: string, text: string) => {
    try { await copyText(text); setCopied(id); onToast("已复制观点原文"); window.setTimeout(() => setCopied(undefined), 3000); }
    catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
  };
  if (!analysis) return <EmptyAnalysis video={video} onAnalyze={onAnalyze} />;
  return <div className="highlights-panel"><div className="highlight-explainer"><Highlighter size={18} /><p>这里重点标注原片的核心观点（可独立引用、有明确判断或方法结论的句子）及原文依据。后续仿写选「观点」时，会连同评论区观点一起列出来勾选。</p></div>
    {analysis.highlights.map((highlight, index) => <article className="highlight-row" key={highlight.id}>
      <div className="highlight-rank"><span>观点</span><strong>{String(index + 1).padStart(2, "0")}</strong></div>
      <div className="highlight-body"><div className="highlight-title"><h3>{highlight.title}</h3><button className="time-button" onClick={() => onSeek(highlight.start)}><Play size={12} />{clock(highlight.start)}–{clock(highlight.end)}</button></div><p className="highlight-reason">{highlight.reason}</p><blockquote>{highlight.text}</blockquote><div className="highlight-footer"><div className="tag-row">{highlight.tags.map((tag) => <span key={tag}>{tag}</span>)}</div><button className="text-button" onClick={() => void copy(highlight.id, highlight.text)}>{copied === highlight.id ? <Check size={13} /> : <Copy size={13} />}{copied === highlight.id ? "已复制" : "复制原文"}</button></div></div>
    </article>)}
    {!analysis.highlights.length && <p className="inline-empty">没有找到足够的核心观点，可以在字幕中逐句精读。</p>}
  </div>;
}

import { Sparkles, Wand2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { VideoItem, Viewpoint } from "../../shared/types.ts";
import { splitSentences } from "../../shared/text.ts";
import { api } from "../api.ts";
import { ViewpointPicker } from "./ViewpointPicker.tsx";

interface Props {
  video: VideoItem;
  aiAvailable: boolean;
  onVideo: (video: VideoItem) => void;
  onOpenSettings: () => void;
  onCreated: () => void;
  onToast: (message: string) => void;
}

const DEFAULT_TONE = "自然口语、直接、有具体信息";
const DEFAULT_TARGET_CHARS = 700;
const DEFAULT_AUDIENCE = "与原片相同的目标观众";
const SOURCE_LABELS: Record<Viewpoint["source"], string> = { video: "原片观点", comment: "评论精选观点", custom: "我自己的观点" };

export function ScriptPanel({ video, aiAvailable, onVideo, onOpenSettings, onCreated, onToast }: Props) {
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string>();
  const [rowStatus, setRowStatus] = useState<Record<string, "saving" | "saved" | "error" | undefined>>({});
  const [viewpoints, setViewpoints] = useState<Viewpoint[]>([]);
  const [viewpointLoading, setViewpointLoading] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [writing, setWriting] = useState({ tone: DEFAULT_TONE, audience: DEFAULT_AUDIENCE, targetChars: DEFAULT_TARGET_CHARS });
  useEffect(() => { void api.writingSettings().then(setWriting).catch(() => undefined); }, []);
  const saveTimers = useRef<Record<string, number>>({});
  const savingRows = useRef<Record<string, boolean>>({});
  const queuedSaves = useRef<Record<string, string | undefined>>({});
  const draftsRef = useRef<Record<string, string>>({});
  useEffect(() => {
    setViewpointLoading(true);
    void api.viewpoints(video.id).then((next) => { onVideo(next); setViewpoints(next.viewpoints || []); }).catch((error) => onToast(error.message)).finally(() => setViewpointLoading(false));
  }, [video.id]);
  useEffect(() => {
    setDrafts((current) => {
      const next: Record<string, string> = {};
      let changed = false;
      for (const row of viewpoints) {
        next[row.id] = current[row.id] ?? row.rewrite ?? "";
        if (current[row.id] === undefined) changed = true;
      }
      if (Object.keys(current).length !== Object.keys(next).length) changed = true;
      return changed ? next : current;
    });
  }, [viewpoints]);
  const selected = viewpoints.filter((row) => row.included);
  draftsRef.current = drafts;
  const persistRow = async (rowId: string, content: string) => {
    if (savingRows.current[rowId]) { queuedSaves.current[rowId] = content; return; }
    savingRows.current[rowId] = true;
    setRowStatus((current) => ({ ...current, [rowId]: "saving" }));
    try {
      const next = await api.saveViewpointRewrite(video.id, rowId, content);
      onVideo(next); setViewpoints(next.viewpoints || []);
      setRowStatus((current) => ({ ...current, [rowId]: "saved" }));
    } catch (error) {
      setRowStatus((current) => ({ ...current, [rowId]: "error" }));
      onToast(error instanceof Error ? error.message : String(error));
    } finally {
      savingRows.current[rowId] = false;
      const queued = queuedSaves.current[rowId];
      if (queued !== undefined) { delete queuedSaves.current[rowId]; void persistRow(rowId, queued); }
    }
  };
  const flushRow = (row: Viewpoint) => {
    const timer = saveTimers.current[row.id];
    if (timer) { window.clearTimeout(timer); delete saveTimers.current[row.id]; }
    const value = draftsRef.current[row.id] ?? "";
    if (value === (row.rewrite ?? "")) return;
    void persistRow(row.id, value);
  };
  useEffect(() => {
    for (const row of viewpoints) {
      const value = drafts[row.id] ?? "";
      if (value === (row.rewrite ?? "")) {
        const timer = saveTimers.current[row.id];
        if (timer) { window.clearTimeout(timer); delete saveTimers.current[row.id]; }
        continue;
      }
      window.clearTimeout(saveTimers.current[row.id]);
      saveTimers.current[row.id] = window.setTimeout(() => {
        delete saveTimers.current[row.id];
        void persistRow(row.id, value);
      }, 700);
    }
  }, [drafts, viewpoints]);
  useEffect(() => () => {
    for (const [rowId, timer] of Object.entries(saveTimers.current)) {
      window.clearTimeout(timer);
      void api.saveViewpointRewrite(video.id, rowId, draftsRef.current[rowId] ?? "").catch(() => undefined);
    }
    saveTimers.current = {};
  }, [video.id]);
  const aiRewrite = async (row: Viewpoint) => {
    if (rowBusy) return;
    setRowBusy(row.id);
    try {
      const { content } = await api.aiRewriteViewpoint(video.id, row.id, draftsRef.current[row.id] || "");
      setDrafts((current) => ({ ...current, [row.id]: content }));
      setRowStatus((current) => ({ ...current, [row.id]: undefined }));
      onToast("AI 已自动填入内容");
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { setRowBusy(undefined); }
  };
  const confirmRewrite = async () => {
    if (busy || !selected.length) return;
    setBusy(true);
    const replacements = Object.fromEntries(selected.map((row) => [row.id, (draftsRef.current[row.id] || "").trim()]).filter(([, value]) => value));
    try {
      const next = await api.createScript(video.id, {
        topic: video.title, audience: video.analysis?.audience || DEFAULT_AUDIENCE, tone: writing.tone, targetChars: writing.targetChars,
        viewpointIds: selected.map((row) => row.id), replacements,
      });
      onVideo(next); onCreated(); onToast("已按改写内容生成完整脚本，可继续修改或内容预检");
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  if (!video.analysis) return <div className="panel-empty"><Sparkles size={30} /><h3>先完成爆款结构拆解</h3><p>仿写会沿用原片的结构功能和对标原句，而不是凭空生成一篇无关文案。</p></div>;
  const analysis = video.analysis;
  const hookSentences = splitSentences(analysis.hook.quote || "").length
    ? splitSentences(analysis.hook.quote || "")
    : splitSentences(video.transcript.filter((segment) => segment.start <= Math.max(analysis.hook.end + 1, 5)).map((segment) => segment.text).join(""));
  return <div className="script-create">
    <div className="script-settings-heading script-step-heading"><h3><span className="step-badge">1</span>开头 / 钩子</h3><span>建议不变</span></div>
    <ol className="hook-copy-list">{hookSentences.map((sentence, index) => <li key={index}><span>{sentence}</span></li>)}</ol>
    <div className="script-settings-heading script-step-heading"><h3><span className="step-badge">2</span>观点</h3><span>从原片和评论区凑观点，未勾选不进入新稿</span></div>
    <ViewpointPicker video={video} viewpoints={viewpoints} loading={viewpointLoading} onChange={setViewpoints} onVideo={onVideo} onToast={onToast} />
    <div className="script-settings-heading"><h3><span className="step-badge">3</span>填内容</h3><span>逐条填写或改写内容 · 已选 {selected.length} 条观点</span></div>
    {selected.length ? <div className="rewrite-list">{selected.map((row) => {
      const isOriginal = row.source === "video";
      const replaced = Boolean(row.rewrite?.trim());
      const value = drafts[row.id] || "";
      return <article className="rewrite-item" key={row.id}>
        <header><span className={`rewrite-source source-${row.source}`}>{SOURCE_LABELS[row.source]}</span><strong>{row.text}</strong></header>
        {isOriginal && <div className="rewrite-original"><span>{replaced ? "已替代原文" : "原片原文"}</span><p>{replaced ? row.rewrite : row.evidence}</p></div>}
        <textarea value={value} rows={3} placeholder={isOriginal ? "在这里输入新的内容，替代上面的原文内容" : "写下你准备展开这条观点的内容"} onChange={(event) => { setDrafts((current) => ({ ...current, [row.id]: event.target.value })); setRowStatus((current) => ({ ...current, [row.id]: undefined })); }} onBlur={() => flushRow(row)} />
        <div className="rewrite-actions">
          <span>{rowStatus[row.id] === "saving" ? "保存中…" : rowStatus[row.id] === "saved" ? "已自动保存" : rowStatus[row.id] === "error" ? "保存失败，继续编辑会重试" : value !== (row.rewrite ?? "") ? "输入后自动保存" : ""}</span>
          <button className="button secondary small" disabled={rowBusy === row.id} onClick={() => void aiRewrite(row)}><Wand2 size={14} />{rowBusy === row.id ? "正在填写…" : "AI自动填写"}</button>
        </div>
      </article>;
    })}</div> : <p className="rewrite-empty">回到第 2 步，至少勾选一条观点。</p>}
    {!aiAvailable && <div className="inline-warning">当前没有发现 API 模型或本机 Kimi Code，请先连接模型。</div>}
    <div className="script-create-actions">
      <button className="button primary" disabled={busy || !aiAvailable || !selected.length} onClick={() => void confirmRewrite()}><Sparkles size={16} />{busy ? "正在按改写内容生成脚本…" : "确认改写"}</button>
      {!aiAvailable && <button className="button secondary" onClick={onOpenSettings}>连接模型</button>}
      {video.scripts?.length ? <button className="button secondary" onClick={onCreated}>查看当前脚本</button> : null}
    </div>
  </div>;
}

import { Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import type { Viewpoint, VideoItem } from "../../shared/types.ts";
import { api } from "../api.ts";
import { clock } from "../format.ts";

interface Props {
  video: VideoItem;
  viewpoints: Viewpoint[];
  loading: boolean;
  onChange: (viewpoints: Viewpoint[]) => void;
  onVideo: (video: VideoItem) => void;
  onToast: (message: string) => void;
}

export function ViewpointPicker({ video, viewpoints, loading, onChange, onVideo, onToast }: Props) {
  const [customText, setCustomText] = useState("");
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const saveSelection = async (next: Viewpoint[]) => {
    onChange(next);
    try { onVideo(await api.selectViewpoints(video.id, next.filter((row) => row.included).map((row) => row.id))); }
    catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
  };
  const setAll = (source: Viewpoint["source"], included: boolean) => {
    void saveSelection(viewpoints.map((row) => row.source === source ? { ...row, included } : row));
  };
  const addCustom = async () => {
    if (!customText.trim() || busy || suggesting) return;
    setBusy(true);
    try {
      const next = await api.addCustomViewpoints(video.id, customText);
      onVideo(next); onChange(next.viewpoints || []); setCustomText(""); onToast("已添加，并默认勾选");
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const suggest = async () => {
    if (busy || suggesting) return;
    setSuggesting(true);
    try {
      const next = await api.suggestViewpoints(video.id);
      const added = (next.viewpoints || []).filter((row) => row.source === "custom" && !viewpoints.some((item) => item.id === row.id)).length;
      onVideo(next); onChange(next.viewpoints || []); onToast(`AI 已添加 ${added} 条同话题常见观点，默认勾选`);
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { setSuggesting(false); }
  };
  const groups: { source: Viewpoint["source"]; title: string; empty: string }[] = [
    { source: "video", title: "原片核心观点", empty: "完成拆解后，这里会列出原片观点。" },
    { source: "comment", title: "评论精选观点", empty: "暂无入选的评论观点：只有与视频内容相关、表达明确看法的评论才会放进来。" },
    { source: "custom", title: "我自己的观点", empty: "还没有添加。把想补充、反驳或强调的观点写在下方。" },
  ];
  return <div className="viewpoint-picker">
    {loading ? <div className="viewpoint-loading"><span className="tiny-spinner" />正在整理原片和评论精选观点…</div> : groups.map((group) => {
      const rows = viewpoints.filter((row) => row.source === group.source);
      return <section className={`viewpoint-group source-${group.source}`} key={group.source}>
        <header><h3>{group.title}<span>{rows.filter((row) => row.included).length} / {rows.length}</span></h3>{rows.length > 0 && <div><button onClick={() => setAll(group.source, true)}>全选</button><button onClick={() => setAll(group.source, false)}>清空</button></div>}</header>
        {rows.length ? <div className="viewpoint-list">{rows.map((row) => <label className={`viewpoint-option ${row.included ? "selected" : ""}`} key={row.id}>
          <input type="checkbox" checked={row.included} onChange={() => void saveSelection(viewpoints.map((item) => item.id === row.id ? { ...item, included: !item.included } : item))} />
          <span className="viewpoint-check" />
          <span className="viewpoint-copy"><strong>{row.text}</strong><small>{row.source === "video" && typeof row.start === "number" ? `${clock(row.start)} · ` : ""}{row.evidence}</small></span>
        </label>)}</div> : <p className="viewpoint-empty">{group.empty}</p>}
      </section>;
    })}
    <div className="custom-viewpoint"><textarea value={customText} onChange={(event) => setCustomText(event.target.value)} rows={4} placeholder="添加自己的观点" aria-label="添加自己的观点" /><div><button className="button secondary small" disabled={!customText.trim() || busy || suggesting} onClick={() => void addCustom()}><Plus size={14} />{busy ? "正在添加…" : "添加"}</button><button className="button secondary small" disabled={busy || suggesting} onClick={() => void suggest()}><Sparkles size={14} />{suggesting ? "正在寻找常见观点…" : "AI 自动添加"}</button></div></div>
  </div>;
}

import { AlertTriangle, BookOpen, Check, Download, RefreshCw, Save, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { BEAT_LABELS, type ReviewItem, type ScriptParagraph, type VideoItem } from "../../shared/types.ts";
import { api } from "../api.ts";
import { splitTitleTags } from "../titleTags.ts";
import { ScriptBook } from "./ScriptBook.tsx";

const STATUS = { risk: "优先处理", improve: "建议优化", pass: "可以保留" } as const;

interface Props { video: VideoItem; onVideo: (video: VideoItem) => void; onCreateScript: () => void; onToast: (message: string) => void }

export function ReviewPanel({ video, onVideo, onCreateScript, onToast }: Props) {
  const [selectedId, setSelectedId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [filter, setFilter] = useState<ReviewItem["status"] | "all">("all");
  const [bookOpen, setBookOpen] = useState(false);
  const [paragraphs, setParagraphs] = useState<ScriptParagraph[]>([]);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);
  const [editingTarget, setEditingTarget] = useState(false);
  const [targetDraft, setTargetDraft] = useState("");
  const [savingTarget, setSavingTarget] = useState(false);
  const targetInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleBusyRef = useRef(false);
  const draft = useMemo(() => video.scripts?.find((script) => script.id === selectedId) || video.scripts?.[0], [video.scripts, selectedId]);
  const viewpointNumbers = useMemo(() => {
    const numbers = new Map<string, number>();
    for (const paragraph of paragraphs) {
      const key = paragraph.viewpointId || paragraph.viewpoint;
      if (key && paragraph.viewpoint && !numbers.has(key)) numbers.set(key, numbers.size + 1);
    }
    return numbers;
  }, [paragraphs]);
  useEffect(() => { setSelectedId(video.scripts?.[0]?.id); }, [video.id]);
  type ScriptGroup = { key: string; number?: number; viewpoint?: string; referenceViewpoint?: string; referenceContent?: string; customNotice: boolean; items: { paragraph: ScriptParagraph; index: number }[] };
  const groups = useMemo(() => {
    const list: ScriptGroup[] = [];
    paragraphs.forEach((paragraph, index) => {
      const key = paragraph.viewpoint ? (paragraph.viewpointId || paragraph.viewpoint) : paragraph.referenceContent ? `ref:${paragraph.referenceContent}` : "";
      const last = list[list.length - 1];
      if (key && last && last.key === key) { last.items.push({ paragraph, index }); return; }
      list.push({
        key: key || `single-${paragraph.id}`,
        number: key ? viewpointNumbers.get(key) : undefined,
        viewpoint: paragraph.viewpoint,
        referenceViewpoint: paragraph.referenceViewpoint,
        referenceContent: paragraph.referenceContent ?? paragraph.reference,
        customNotice: paragraph.source === "custom" && !paragraph.referenceContent,
        items: [{ paragraph, index }],
      });
    });
    return list;
  }, [paragraphs, viewpointNumbers]);
  useEffect(() => { if (draft) { setSelectedId(draft.id); setParagraphs(draft.paragraphs); setDirty(false); setFilter("all"); setEditingTitle(false); } }, [draft?.id]);
  useEffect(() => { if (editingTitle) { titleInputRef.current?.focus(); titleInputRef.current?.select(); } }, [editingTitle]);
  useEffect(() => { if (editingTarget) { targetInputRef.current?.focus(); targetInputRef.current?.select(); } }, [editingTarget]);
  useEffect(() => { setEditingTarget(false); }, [draft?.id]);
  const saveChanges = async (notify: boolean) => {
    if (!draft || saving) return false;
    setSaving(true);
    try {
      onVideo(await api.updateScript(video.id, draft.id, { paragraphs }));
      setDirty(false);
      if (notify) onToast("脚本修改已保存，发布预检已按新版本重置");
      return true;
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); return false; }
    finally { setSaving(false); }
  };
  const runPrecheck = async () => {
    if (!draft || busy || saving) return;
    if (dirty && !(await saveChanges(false))) return;
    setBusy(true);
    try { onVideo(await api.reviewScript(video.id, draft.id)); onToast("内容预检已更新"); }
    catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const topicParts = draft ? splitTitleTags(draft.topic) : { title: "", tags: "" };
  const startEditTitle = () => { setTitleDraft(topicParts.title); setEditingTitle(true); };
  const saveTitle = async () => {
    if (!draft || savingTitle || titleBusyRef.current) return;
    titleBusyRef.current = true;
    const nextTitle = titleDraft.trim();
    setEditingTitle(false);
    if (!nextTitle || nextTitle === topicParts.title) { titleBusyRef.current = false; return; }
    setSavingTitle(true);
    try {
      const fullTopic = [nextTitle, topicParts.tags].filter(Boolean).join(" ");
      onVideo(await api.updateScript(video.id, draft.id, { topic: fullTopic }));
      onToast("标题已更新");
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { titleBusyRef.current = false; setSavingTitle(false); }
  };
  const startEditTarget = () => { if (!draft) return; setTargetDraft(String(draft.targetChars)); setEditingTarget(true); };
  const saveTarget = async () => {
    if (!draft || savingTarget || !editingTarget) return;
    const value = Number(targetDraft);
    setEditingTarget(false);
    if (!Number.isFinite(value) || value === draft.targetChars) return;
    const next = Math.round(Math.max(200, Math.min(2000, value)));
    setSavingTarget(true);
    try {
      onVideo(await api.updateScript(video.id, draft.id, { targetChars: next }));
      onToast(`目标字数已改为 ${next} 字`);
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { setSavingTarget(false); }
  };
  if (!draft) return <div className="panel-empty"><ShieldCheck size={30} /><h3>先完成一份仿写脚本</h3><p>预检会逐段检查钩子、结构、表达、机器识别信号和内容本身的实质风险。</p><button className="button primary" onClick={onCreateScript}>去写脚本</button></div>;
  const review = draft.review;
  const totalChars = paragraphs.reduce((sum, paragraph) => sum + paragraph.text.replace(/\s/g, "").length, 0);
  const items = review ? review.items.filter((item) => filter === "all" || item.status === filter) : [];
  const counts = { risk: review ? review.items.filter((item) => item.status === "risk").length : 0, improve: review ? review.items.filter((item) => item.status === "improve").length : 0, pass: review ? review.items.filter((item) => item.status === "pass").length : 0 };
  return <div className="review-page">
    <div className="script-panel">
      <div className="script-toolbar"><div className="script-heading"><div className="script-title-line"><h2>{topicParts.title}</h2>{editingTitle ? <input ref={titleInputRef} className="title-edit-input" value={titleDraft} placeholder="输入新标题" aria-label="输入新标题" onChange={(event) => setTitleDraft(event.target.value)} onKeyDown={(event) => { if (event.nativeEvent.isComposing) return; if (event.key === "Enter") { event.preventDefault(); void saveTitle(); } else if (event.key === "Escape") { setEditingTitle(false); } }} onBlur={() => void saveTitle()} /> : <button className="new-title-button" disabled={savingTitle} onClick={startEditTitle}>创建新标题</button>}</div>{topicParts.tags && <p className="script-topic-tags">{topicParts.tags}</p>}</div><div className="script-toolbar-side"><a className="icon-button" href={`/api/videos/${video.id}/scripts/${draft.id}/export`} aria-label="导出脚本"><Download size={16} /></a><div className="script-note" title="点击修改目标字数">{editingTarget ? <input ref={targetInputRef} className="target-edit-input" type="number" min={200} max={2000} step={50} value={targetDraft} aria-label="目标字数" onChange={(event) => setTargetDraft(event.target.value)} onKeyDown={(event) => { if (event.nativeEvent.isComposing) return; if (event.key === "Enter") { event.preventDefault(); void saveTarget(); } else if (event.key === "Escape") { setEditingTarget(false); } }} onBlur={() => void saveTarget()} /> : <button className="target-button" type="button" disabled={savingTarget} onClick={startEditTarget}><strong>{totalChars} / {draft.targetChars} 字</strong></button>}</div></div></div>
      {video.scripts && video.scripts.length > 1 && <select className="script-version" value={draft.id} onChange={(event) => setSelectedId(event.target.value)}>{video.scripts.map((script) => <option key={script.id} value={script.id}>{new Date(script.createdAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} · {script.topic}</option>)}</select>}
      <div className="script-sheet"><div className="script-column-heading">仿写口播稿</div><div className="script-column-heading reference">原片内容对照</div>
        {groups.map((group) => <div className="script-row" key={group.key}>
          <section className="script-writing">
            {group.viewpoint && <p className="script-viewpoint"><mark>{group.viewpoint}</mark>{group.number ? <span className="viewpoint-number">{circledNumber(group.number)}</span> : null}</p>}
            {group.items.map(({ paragraph, index }) => <textarea key={paragraph.id} aria-label={`内容点 ${index + 1} 仿写口播稿`} value={paragraph.text} onChange={(event) => { const next = [...paragraphs]; next[index] = { ...paragraph, text: event.target.value }; setParagraphs(next); setDirty(true); }} rows={Math.max(1, Math.ceil(paragraph.text.length / 30))} />)}
          </section>
          <aside className="script-reference">
            {group.referenceViewpoint && <p className="script-reference-viewpoint"><mark>{group.referenceViewpoint}</mark>{group.number ? <span className="viewpoint-number">{circledNumber(group.number)}</span> : null}</p>}
            {group.customNotice ? <p className="script-reference-custom">这是你自己添加的观点，原片没有对应内容。</p> : group.referenceContent ? <p className="script-reference-content">{group.referenceContent}</p> : null}
          </aside>
        </div>)}
      </div>
      <div className="script-bottom"><span>{dirty ? (review ? "有未保存的修改，点上方「重新预检」也会先自动保存" : "有未保存的修改，点「内容预检」会先自动保存") : review ? "当前版本已完成预检" : "修改后会自动重置旧预检"}</span>{!review && <button className="button primary" disabled={busy || saving} onClick={() => void runPrecheck()}><ShieldCheck size={16} />{busy ? "正在预检…" : "内容预检"}</button>}{dirty && <button className="button secondary" disabled={busy || saving} onClick={() => void saveChanges(true)}><Save size={15} />保存修改</button>}</div>
    </div>
    {review ? <div className="review-panel"><div className="review-heading"><div><h2>内容预检</h2><p>{review.engine} · {new Date(review.createdAt).toLocaleString("zh-CN")}</p></div><div><button className="button secondary small" disabled={busy || saving} onClick={() => void runPrecheck()}><RefreshCw size={14} />重新预检</button></div></div>
      <section className="review-conclusion"><h3>{review.summary}</h3><p><strong>平台机器信号：</strong>{review.machineSummary}</p></section>
      <div className="review-filters">{(["all", "risk", "improve", "pass"] as const).map((status) => <button key={status} className={filter === status ? "active" : ""} onClick={() => setFilter(status)}>{status === "all" ? `全部 ${review.items.length}` : `${STATUS[status]} ${counts[status]}`}</button>)}</div>
      <div className="review-items">{items.map((item) => {
        const paragraph = item.paragraphId ? draft.paragraphs.find((row) => row.id === item.paragraphId) : undefined;
        return <article className={`review-item review-${item.status}`} key={item.id}><div className="review-item-title"><span>{item.status === "pass" ? <Check size={14} /> : <AlertTriangle size={14} />}{STATUS[item.status]}</span>{paragraph && <small>{BEAT_LABELS[paragraph.kind]}</small>}<h3>{item.title}</h3></div><p>{item.detail}</p><div className="review-suggestion"><strong>最小修改动作</strong><p>{item.suggestion}</p></div></article>;
      })}</div>
      {!items.length && <div className="panel-empty compact"><Check size={28} /><h3>{review.items.length ? "这个分类没有条目" : "没有发现需要优先处理的问题"}</h3><p>{review.items.length ? "切换到其他分类查看。" : "强观点、口语和个人表达可以保留，仍建议发布前人工通读。"}</p></div>}
    </div> : <p className="review-empty">改好后点「内容预检」，逐段结果会显示在这里。</p>}
    <div className="review-read-footer">
      <button type="button" className="read-book-button" onClick={() => setBookOpen(true)}><BookOpen size={17} />查看完整脚本</button>
      <span>像翻书一样左右两页读完整稿，读熟后直接开拍</span>
    </div>
    <ScriptBook open={bookOpen} title={topicParts.title} tags={topicParts.tags} paragraphs={paragraphs} onClose={() => setBookOpen(false)} />
  </div>;
}

/** 观点编号：①~⑳、㉑~㉟、㊱~㊿，超过 50 个退回 (n)。 */
function circledNumber(index: number): string {
  if (index >= 1 && index <= 20) return String.fromCodePoint(0x2460 + index - 1);
  if (index >= 21 && index <= 35) return String.fromCodePoint(0x3251 + index - 21);
  if (index >= 36 && index <= 50) return String.fromCodePoint(0x32b1 + index - 36);
  return `(${index})`;
}

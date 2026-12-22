import { CheckCircle2, MessageSquareText, MonitorUp, ScanText, Upload, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { CommentType, VideoItem } from "../../shared/types.ts";
import { api } from "../api.ts";

const TYPE_LABELS: Record<CommentType, string> = { experience: "经历验证", disagreement: "质疑反例", question: "疑问边界", request: "需求期待", support: "认同共鸣" };
type Session = { spaceId: number; title: string; url: string };
type Busy = "open" | "collect" | "close" | "manual" | null;

interface Props { video: VideoItem; onVideo: (video: VideoItem) => void }

export function CommentsPanel({ video, onVideo }: Props) {
  const [filter, setFilter] = useState<CommentType | "all">("all");
  const [manual, setManual] = useState(false);
  const [text, setText] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState("");
  useEffect(() => { setSession(null); setManual(false); setError(""); setFilter("all"); }, [video.id]);
  const openBrowser = async () => {
    setBusy("open"); setError("");
    try { setSession(await api.openCommentsBrowser(video.id)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(null); }
  };
  const collect = async () => {
    setBusy("collect"); setError("");
    try { onVideo(await api.collectCommentsBrowser(video.id)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(null); }
  };
  const close = async () => {
    setBusy("close"); setError("");
    try { await api.closeCommentsBrowser(video.id); setSession(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(null); }
  };
  const importManual = async () => {
    setBusy("manual"); setError("");
    try { onVideo(await api.importComments(video.id, text)); setManual(false); setText(""); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(null); }
  };
  const comments = video.comments.filter((comment) => filter === "all" || comment.type === filter);
  return <div className="comments-panel">
    <div className="comment-actions">
      {session ? <button className="button primary small" disabled={busy !== null} onClick={() => void collect()}><ScanText size={15} />{busy === "collect" ? "正在读取…" : "读取当前页面评论"}</button> : <button className="button primary small" disabled={busy !== null || !video.sourceUrl} title={!video.sourceUrl ? "本地视频没有原平台页面，请粘贴评论" : "用本机浏览器打开原视频"} onClick={() => void openBrowser()}><MonitorUp size={15} />{busy === "open" ? "正在打开…" : "浏览器免费采集"}</button>}
      <button className="button secondary small" onClick={() => setManual(!manual)}><Upload size={15} />粘贴导入</button>
    </div>
    <p className="service-note">无需评论 API Key。只读取你浏览器里已经显示的公开评论，不会绕过登录、验证或访问限制。</p>
    {session && <div className="browser-session"><CheckCircle2 size={16} /><div><strong>采集页已打开</strong><p>在浏览器里登录、展开或加载更多评论，然后点击“读取当前页面评论”。可以重复读取。</p></div><button disabled={busy !== null} onClick={() => void close()}>{busy === "close" ? "关闭中…" : "关闭采集页"}</button></div>}
    {manual && <div className="manual-comments"><textarea value={text} onChange={(event) => setText(event.target.value)} rows={7} placeholder={'每行一条评论，支持：\n阿珍：结果前置会不会让观众提前划走？\n阿凯：我用过这个方法，但数字必须真实。\n\n也支持评论 JSON 数组。'} /><div><span>{text.trim() ? `${text.trim().split(/\r?\n/).length} 行待导入` : "等待粘贴"}</span><button className="button primary small" disabled={!text.trim() || busy !== null} onClick={() => void importManual()}>{busy === "manual" ? "正在筛选…" : "筛选并导入"}</button></div></div>}
    {error && <p className="inline-error">{error}</p>}
    {video.commentsMeta && <div className="comment-summary"><span><strong>{video.comments.length}</strong> 条有效观点</span><span>已过滤 {video.commentsMeta.filtered} 条噪声 / 重复</span><span>{video.commentsMeta.source}</span></div>}
    {video.analysis?.commentTopics.length ? <div className="comment-topics">{video.analysis.commentTopics.map((topic) => <button key={topic.type} onClick={() => setFilter(topic.type)}><span>{TYPE_LABELS[topic.type]} · {topic.commentIds.length}</span><p>{topic.summary}</p></button>)}</div> : null}
    <div className="comment-filters"><button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>全部 {video.comments.length}</button>{(Object.keys(TYPE_LABELS) as CommentType[]).map((type) => <button key={type} className={filter === type ? "active" : ""} onClick={() => setFilter(type)}>{TYPE_LABELS[type]} {video.comments.filter((comment) => comment.type === type).length}</button>)}</div>
    <div className="comment-list">{comments.map((comment) => <article className="comment-row" key={comment.id}><div className="comment-meta"><span className={`comment-type type-${comment.type}`}>{TYPE_LABELS[comment.type]}</span><strong>{comment.author}</strong>{comment.likes > 0 && <span>{comment.likes} 赞</span>}</div><p>{comment.text}</p></article>)}</div>
    {!comments.length && <div className="panel-empty compact"><MessageSquareText size={27} /><h3>{video.comments.length ? "这个分类还没有观点" : "还没有观点评论"}</h3><p>{video.comments.length ? "切换到其他分类看看。" : "打开浏览器免费采集，或粘贴你已经收集的评论文本。"}</p>{filter !== "all" && <button className="text-button" onClick={() => setFilter("all")}><X size={13} />清除分类筛选</button>}</div>}
  </div>;
}

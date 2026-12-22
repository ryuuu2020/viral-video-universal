import { Bookmark, Check, Clock3, FileVideo, Heart, MessageSquare, PenLine, Play, Search, Sparkles, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { PLATFORM_LABELS, STATUS_LABELS, type Platform, type VideoItem, type VideoStatus } from "../../shared/types.ts";
import { clock, compactNumber, dateLabel } from "../format.ts";
import type { Route } from "./Sidebar.tsx";

interface Props {
  route: Route;
  videos: VideoItem[];
  onOpen: (id: string) => void;
  onFavorite: (video: VideoItem) => void;
  onDelete: (id: string) => void;
}

export function coverUrl(video: VideoItem): string | undefined {
  if (video.isDemo) return "/demo-cover.svg";
  return video.coverPath ? `/media/${video.id}/cover` : undefined;
}

function VideoCard({ video, onOpen, onFavorite, onDelete }: { video: VideoItem; onOpen: () => void; onFavorite: () => void; onDelete: () => void }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const cover = coverUrl(video);
  const busy = ["downloading", "transcribing", "analyzing"].includes(video.status);
  return <article className={`video-card ${busy ? "is-busy" : ""}`}>
    <div className="video-cover" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(event) => { if (event.key === "Enter") onOpen(); }} aria-label={`分析 ${video.title}`}>
      {cover ? <img src={cover} alt="" loading="lazy" /> : <div className="cover-empty"><FileVideo size={38} /><span>{video.status === "downloading" ? "正在读取视频" : "等待视频封面"}</span></div>}
      <span className="cover-scrim" />
      <span className="platform-badge">{PLATFORM_LABELS[video.platform]}</span>
      {video.isDemo && <span className="demo-badge">虚构示例</span>}
      <button className={`card-favorite ${video.favorite ? "selected" : ""}`} aria-label={video.favorite ? "取消收藏" : "收藏素材"} onClick={(event) => { event.stopPropagation(); onFavorite(); }}><Heart size={17} fill={video.favorite ? "currentColor" : "none"} /></button>
      <button className={`card-delete ${confirmDelete ? "confirm" : ""}`} aria-label={confirmDelete ? "再次点击确认删除" : "删除素材"} title={confirmDelete ? "再次点击确认删除" : "删除素材"} onClick={(event) => { event.stopPropagation(); if (confirmDelete) onDelete(); else { setConfirmDelete(true); window.setTimeout(() => setConfirmDelete(false), 3000); } }}>{confirmDelete ? <Check size={17} /> : <Trash2 size={16} />}</button>
      {video.duration > 0 && <span className="duration-badge">{clock(video.duration)}</span>}
      <span className="cover-open"><Play size={16} fill="currentColor" />开始拆解</span>
      {busy && <span className="processing-line" />}
    </div>
    <div className="video-card-body">
      <div className="card-ref"><span>{video.ref}</span><span className={`status-text status-${video.status}`}>{busy && <span className="tiny-spinner" />}{STATUS_LABELS[video.status]}</span></div>
      <h3 onClick={onOpen}>{video.title}</h3>
      <p className="video-author">{video.author}<span>·</span>{dateLabel(video.importedAt)}</p>
      <div className="tag-row">{video.tags.slice(0, 3).map((tag) => <span key={tag}>{tag}</span>)}{!video.tags.length && <span>{video.collection}</span>}</div>
      <div className="card-footer">
        {video.isDemo ? <span><Sparkles size={13} />体验完整分析</span> : <span><MessageSquare size={13} />{compactNumber(video.metrics.comments ?? video.comments.length)} 评论{video.metrics.likes ? ` · ${compactNumber(video.metrics.likes)} 赞` : ""}</span>}
        <span>{video.scripts?.length ? <><PenLine size={13} />{video.scripts.length} 版脚本</> : video.analysis ? <><Check size={13} />{video.analysis.highlights.length} 条观点</> : <><Clock3 size={13} />等待分析</>}</span>
      </div>
    </div>
    {video.error && <p className="card-error" title={video.error}>{video.error}</p>}
  </article>;
}

export function LibraryView({ route, videos, onOpen, onFavorite, onDelete }: Props) {
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<Platform | "all">("all");
  const [status, setStatus] = useState<VideoStatus | "all">("all");
  const [sort, setSort] = useState("recent");
  const scoped = useMemo(() => videos.filter((video) => {
    if (route === "favorites" && !video.favorite) return false;
    if (route.startsWith("collection:") && video.collection !== route.slice(11)) return false;
    return true;
  }), [route, videos]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return scoped.filter((video) => {
      if (platform !== "all" && video.platform !== platform) return false;
      if (status !== "all" && video.status !== status) return false;
      if (needle && ![video.title, video.author, video.collection, video.notes, ...video.tags, ...video.transcript.map((segment) => segment.text)].join(" ").toLowerCase().includes(needle)) return false;
      return true;
    }).sort((a, b) => sort === "duration" ? b.duration - a.duration : sort === "comments" ? (b.metrics.comments || b.comments.length) - (a.metrics.comments || a.comments.length) : b.importedAt.localeCompare(a.importedAt));
  }, [scoped, query, platform, status, sort]);
  const title = route === "favorites" ? "我的收藏" : route.startsWith("collection:") ? route.slice(11) : "素材库";
  const complete = scoped.filter((video) => video.analysis).length;
  const comments = scoped.reduce((sum, video) => sum + video.comments.length, 0);
  return <main className="library-page">
    <header className="library-heading">
      <div><h1>{title}</h1><p>把刷到的好视频，变成能检索、能复查的研究材料。</p></div>
      <div className="library-ledger" aria-label="素材统计"><span><strong>{scoped.length}</strong> 条素材</span><span><strong>{complete}</strong> 条已拆解</span><span><strong>{comments}</strong> 条观点</span></div>
    </header>
    <section className="library-controls" aria-label="筛选素材">
      <div className="platform-tabs">{(["all", "douyin", "xiaohongshu", "channels", "x", "youtube", "local"] as const).map((item) => <button key={item} className={platform === item ? "active" : ""} onClick={() => setPlatform(item)}>{item === "all" ? "全部平台" : PLATFORM_LABELS[item]}</button>)}</div>
      <div className="filter-actions">
        <label className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜标题、作者、标签或字幕" aria-label="搜索素材" />{query && <button onClick={() => setQuery("")} aria-label="清空搜索">×</button>}</label>
        <select value={status} onChange={(event) => setStatus(event.target.value as VideoStatus | "all")} aria-label="按分析状态筛选"><option value="all">全部状态</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="排序方式"><option value="recent">最近导入</option><option value="comments">观点数量</option><option value="duration">视频时长</option></select>
      </div>
    </section>
    <div className="results-caption"><span>{filtered.length} 条结果</span>{(query || platform !== "all" || status !== "all") && <button onClick={() => { setQuery(""); setPlatform("all"); setStatus("all"); }}>清除筛选</button>}</div>
    {filtered.length ? <section className="video-grid">{filtered.map((video) => <VideoCard key={video.id} video={video} onOpen={() => onOpen(video.id)} onFavorite={() => onFavorite(video)} onDelete={() => onDelete(video.id)} />)}</section> : <section className="empty-state"><Search size={30} /><h2>{scoped.length ? "没有符合条件的素材" : "这个合集还没有素材"}</h2><p>{scoped.length ? "试试清除筛选，或搜索其他关键词。" : "在顶部粘贴分享链接，或上传本地视频开始建立素材库。"}</p>{scoped.length > 0 && <button className="button secondary" onClick={() => { setQuery(""); setPlatform("all"); setStatus("all"); }}>查看全部素材</button>}</section>}
  </main>;
}

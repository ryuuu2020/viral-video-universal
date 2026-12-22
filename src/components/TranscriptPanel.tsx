import { Captions, Download, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { VideoItem } from "../../shared/types.ts";
import { activeSegmentIndex, clock } from "../format.ts";

interface Props { video: VideoItem; currentTime: number; onSeek: (time: number) => void }

export function TranscriptPanel({ video, currentTime, onSeek }: Props) {
  const [query, setQuery] = useState("");
  const [follow, setFollow] = useState(true);
  const active = activeSegmentIndex(video.transcript, currentTime);
  const activeRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => video.transcript.map((segment, index) => ({ segment, index })).filter(({ segment }) => !query || segment.text.toLowerCase().includes(query.toLowerCase())), [video.transcript, query]);
  useEffect(() => {
    if (!follow || active < 0 || query) return;
    const list = listRef.current;
    const item = activeRef.current;
    if (!list || !item) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    const target = itemRect.top - listRect.top + list.scrollTop - (list.clientHeight - itemRect.height) / 2;
    list.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  }, [active, follow, query]);
  if (!video.transcript.length) return <div className="panel-empty"><Captions size={30} /><h3>字幕还没有准备好</h3><p>{video.status === "transcribing" ? "本机正在识别语音，完成后会逐句显示在这里。" : video.error || "视频导入后会自动生成带时间戳的字幕。"}</p></div>;
  return <div className="transcript-panel">
    <div className="panel-tools">
      <label className="search-field compact"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索这段文稿" /></label>
      <label className="follow-toggle"><input type="checkbox" checked={follow} onChange={(event) => setFollow(event.target.checked)} />跟随播放</label>
      <a className="icon-button" href={`/api/videos/${video.id}/export?format=srt`} aria-label="下载 SRT 字幕"><Download size={16} /></a>
    </div>
    <div className="transcript-list" ref={listRef}>
      {rows.map(({ segment, index }) => <button key={segment.id} ref={index === active ? activeRef : undefined} className={`transcript-line ${index === active ? "active" : ""}`} onClick={() => onSeek(segment.start)}>
        <span className="timecode">{clock(segment.start)}</span><span className="transcript-text">{query ? <HighlightText text={segment.text} query={query} /> : segment.text}</span>
      </button>)}
      {!rows.length && <p className="inline-empty">文稿中没有“{query}”</p>}
    </div>
  </div>;
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return <>{text}</>;
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + query.length)}</mark>{text.slice(index + query.length)}</>;
}

import { ArrowUp, Bot, Eraser, Settings2, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChatMessage, VideoItem } from "../../shared/types.ts";
import { api } from "../api.ts";

interface Props { video: VideoItem; aiConfigured: boolean; onSeek: (time: number) => void; onOpenSettings: () => void }

const QUICK = ["这条视频的开头承诺，在哪一句得到兑现？", "观众最可能在哪个时间段划走？依据是什么？", "这条视频的核心观点有哪些争议或适用边界？", "如果仿写这条视频，开头钩子最该保留哪一句？"];

export function ChatPanel({ video, aiConfigured, onSeek, onOpenSettings }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const historyRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setMessages([]); setError(""); void api.chat(video.id).then(setMessages).catch((reason) => setError(reason.message)); }, [video.id]);
  useEffect(() => { const history = historyRef.current; if (history) history.scrollTop = history.scrollHeight; }, [messages.length, busy]);
  const send = async (question: string) => {
    const clean = question.trim();
    if (!clean || busy) return;
    if (!aiConfigured) { setError("连接 AI 模型后即可基于完整文稿精读问答"); return; }
    setBusy(true); setError(""); setInput("");
    try { const result = await api.ask(video.id, clean); setMessages(result.messages); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setInput(clean); }
    finally { setBusy(false); }
  };
  return <div className="chat-panel">
    <div className="chat-history" ref={historyRef}>
      {!messages.length && <div className="quick-questions">{QUICK.map((question) => <button key={question} onClick={() => void send(question)}>{question}<ArrowUp size={14} /></button>)}</div>}
      {messages.map((message) => <div key={message.id} className={`chat-message ${message.role}`}>
        <span className="chat-avatar">{message.role === "user" ? <User size={15} /> : <Bot size={15} />}</span>
        <div><span className="chat-role">{message.role === "user" ? "你的问题" : "精读回答"}</span><p>{message.role === "assistant" ? <CitedText text={message.content} onSeek={onSeek} /> : message.content}</p></div>
      </div>)}
      {busy && <div className="chat-thinking"><span className="tiny-spinner" />正在通读字幕与评论，寻找回答依据…</div>}
    </div>
    <div className="chat-compose-wrap">
      {error && <div className="inline-error"><span>{error}</span>{!aiConfigured && <button onClick={onOpenSettings}><Settings2 size={13} />连接模型</button>}</div>}
      {messages.length > 0 && <button className="clear-chat" onClick={() => { void api.clearChat(video.id); setMessages([]); }}><Eraser size={13} />清空对话</button>}
      <div className="chat-compose"><textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(input); } }} placeholder="问这条视频，Enter 发送，Shift+Enter 换行" rows={3} /><button className="send-button" disabled={!input.trim() || busy} onClick={() => void send(input)} aria-label="发送问题"><ArrowUp size={18} /></button></div>
    </div>
  </div>;
}

function CitedText({ text, onSeek }: { text: string; onSeek: (time: number) => void }) {
  const parts = text.split(/(\[(?:\d+:)?\d{1,2}:\d{2}\])/g);
  return <>{parts.map((part, index) => {
    const match = part.match(/^\[((?:\d+:)?\d{1,2}:\d{2})\]$/);
    if (!match) return <span key={index}>{part}</span>;
    const units = match[1].split(":").map(Number);
    const time = units.length === 3 ? units[0] * 3600 + units[1] * 60 + units[2] : units[0] * 60 + units[1];
    return <button className="citation" key={index} onClick={() => onSeek(time)}>{match[1]}</button>;
  })}</>;
}

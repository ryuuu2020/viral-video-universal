import { Minus, Pause, Play, Plus, RotateCcw, Type, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ScriptParagraph } from "../../shared/types.ts";

interface Props {
  open: boolean;
  title: string;
  tags?: string;
  paragraphs: ScriptParagraph[];
  onClose: () => void;
  onToast?: (message: string) => void;
}

type BookBlock =
  | { type: "heading"; text: string; number?: string }
  | { type: "text"; text: string };

interface BookPage {
  blocks: BookBlock[];
  number: number;
}

function circledNumber(index: number): string {
  if (index >= 1 && index <= 20) return String.fromCodePoint(0x2460 + index - 1);
  if (index >= 21 && index <= 35) return String.fromCodePoint(0x3251 + index - 21);
  if (index >= 36 && index <= 50) return String.fromCodePoint(0x32b1 + index - 36);
  return `(${index})`;
}

function splitLongText(text: string, maxChars: number): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];
  const sentences = trimmed.match(/[^。！？!?；;\n]+[。！？!?；;\n]?/g) || [trimmed];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && (current + sentence).length > maxChars) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.flatMap((chunk) => chunk.length > maxChars * 1.35 ? chunk.match(new RegExp(`[\\s\\S]{1,${maxChars}}`, "g")) || [chunk] : [chunk]);
}

function buildBlocks(paragraphs: ScriptParagraph[]): BookBlock[] {
  const numbers = new Map<string, number>();
  const blocks: BookBlock[] = [];
  let lastHeadingKey = "";
  for (const paragraph of paragraphs) {
    if (paragraph.viewpoint) {
      const key = paragraph.viewpointId || paragraph.viewpoint;
      if (key !== lastHeadingKey) {
        if (!numbers.has(key)) numbers.set(key, numbers.size + 1);
        blocks.push({ type: "heading", text: paragraph.viewpoint, number: circledNumber(numbers.get(key) || 1) });
        lastHeadingKey = key;
      }
    }
    for (const part of splitLongText(paragraph.text, 240)) blocks.push({ type: "text", text: part });
  }
  if (!blocks.length) blocks.push({ type: "text", text: "（脚本为空）" });
  return blocks;
}

function splitTwoPages(blocks: BookBlock[]): BookPage[] {
  const weight = (block: BookBlock) => block.type === "heading" ? block.text.length * 0.9 + 8 : block.text.length + 5;
  const total = blocks.reduce((sum, block) => sum + weight(block), 0);
  let split = blocks.length;
  let acc = 0;
  for (let index = 0; index < blocks.length; index++) {
    acc += weight(blocks[index]);
    if (acc >= total / 2 && index < blocks.length - 1) { split = index + 1; break; }
  }
  while (split > 1 && blocks[split - 1].type === "heading") split--;
  if (split >= blocks.length) split = Math.max(1, blocks.length - 1);
  if (split < 1) split = 1;
  const left = blocks.slice(0, split);
  const right = blocks.slice(split);
  if (!right.length && left.length > 1) right.push(left.pop() as BookBlock);
  return [
    { blocks: left, number: 1 },
    { blocks: right, number: 2 },
  ];
}

const SINGLE_START_FONT = 24;
const BASE_BOOK_FONT = 18.5;
const SINGLE_MIN_FONT = BASE_BOOK_FONT;
const MIN_BOOK_FONT = 12.5;

export function ScriptBook({ open, title, tags, paragraphs, onClose }: Props) {
  const [prompting, setPrompting] = useState(false);
  const [twoPages, setTwoPages] = useState(false);
  const [fontSize, setFontSize] = useState(SINGLE_START_FONT);
  const [scrollFallback, setScrollFallback] = useState(false);
  const bodiesRef = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    if (open) return;
    setPrompting(false);
    setTwoPages(false);
    setFontSize(SINGLE_START_FONT);
    setScrollFallback(false);
    bodiesRef.current = [];
  }, [open]);

  useEffect(() => {
    if (!open || prompting) return;
    const onResize = () => {
      setTwoPages(false);
      setFontSize(SINGLE_START_FONT);
      setScrollFallback(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open, prompting]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [open]);

  const blocks = useMemo(() => buildBlocks(paragraphs), [paragraphs, open]);
  const pages = useMemo(() => splitTwoPages(blocks), [blocks]);

  // 内容不多时优先单页显示并尽量用大字号；单页放不下再进入左右两页并自动缩字号
  useLayoutEffect(() => {
    if (!open || prompting) return;
    const bodies = bodiesRef.current.filter((body): body is HTMLDivElement => Boolean(body));
    if (!bodies.length) return;
    const overflowing = bodies.some((body) => body.scrollHeight > body.clientHeight + 0.5);
    const ratio = Math.min(...bodies.map((body) => Math.min(1, body.clientHeight / Math.max(body.scrollHeight, 1))));
    if (!twoPages) {
      if (!overflowing) return;
      if (fontSize <= SINGLE_MIN_FONT + 0.01) {
        setTwoPages(true);
        setFontSize(BASE_BOOK_FONT);
        setScrollFallback(false);
        return;
      }
      const next = Math.max(SINGLE_MIN_FONT, Math.round(fontSize * Math.min(0.98, ratio) * 10) / 10);
      if (next < fontSize - 0.05) setFontSize(next);
      return;
    }
    if (!overflowing) { if (scrollFallback) setScrollFallback(false); return; }
    if (fontSize <= MIN_BOOK_FONT + 0.01) { if (!scrollFallback) setScrollFallback(true); return; }
    const next = Math.max(MIN_BOOK_FONT, Math.round(fontSize * Math.min(0.98, ratio) * 10) / 10);
    if (next < fontSize - 0.05) setFontSize(next);
  }, [open, prompting, fontSize, twoPages, pages, scrollFallback]);

  useEffect(() => {
    if (!open || prompting) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, prompting, onClose]);

  if (!open) return null;
  const scriptText = paragraphs.map((paragraph) => paragraph.text.trim()).filter(Boolean).join("\n\n");
  const singlePage: BookPage = { blocks, number: 1 };

  const renderPage = (page: BookPage | undefined, side: "left" | "right" | "single", index: number, showEnd: boolean) => <div className={`book-page ${side}`}>
    {page ? <div className="book-page-inner">
      <div className="book-page-head"><span className="book-page-title">{title}</span>{tags && <span className="book-page-tags">{tags}</span>}</div>
      <div className="book-page-body" ref={(node) => { bodiesRef.current[index] = node; }}>
        {page.blocks.map((block, blockIndex) => block.type === "heading"
          ? <h3 className="book-viewpoint" key={`h-${blockIndex}`}><span>{block.number}</span>{block.text}</h3>
          : <p className="book-paragraph" key={`t-${blockIndex}`}>{block.text}</p>)}
        {showEnd && <div className="book-end">
          <button type="button" className="book-shoot-button" onClick={() => setPrompting(true)}><Play size={18} fill="currentColor" />开拍</button>
          <small>进入全屏提词模式，按脚本逐字滚动</small>
        </div>}
      </div>
    </div> : null}
  </div>;

  return <div className="book-overlay" role="dialog" aria-modal="true" aria-label="完整脚本" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <button type="button" className="book-close" onClick={onClose} aria-label="关闭完整脚本"><X size={22} /></button>
    <div className={`book-stage ${twoPages ? "" : "single"}`}>
      <div className={`book-spread ${twoPages ? "" : "single"} ${scrollFallback ? "scrollable" : ""}`} style={{ "--book-font-size": `${fontSize}px` } as React.CSSProperties}>
        {twoPages ? <>
          {renderPage(pages[0], "left", 0, false)}
          <div className="book-spine" aria-hidden="true" />
          {renderPage(pages[1], "right", 1, true)}
        </> : renderPage(singlePage, "single", 0, true)}
      </div>
    </div>
    <span className="book-esc-hint">Esc 关闭</span>
    {prompting && <Teleprompter text={scriptText} onExit={() => setPrompting(false)} />}
  </div>;
}

interface TeleprompterProps { text: string; onExit: () => void }

function Teleprompter({ text, onExit }: TeleprompterProps) {
  const [playing, setPlaying] = useState(true);
  const [countdown, setCountdown] = useState(3);
  const [speed, setSpeed] = useState(46);
  const [fontSize, setFontSize] = useState(50);
  const [progress, setProgress] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [finished, setFinished] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef(0);
  const speedRef = useRef(speed);
  const playingRef = useRef(playing);
  const countdownRef = useRef(countdown);
  const hideTimerRef = useRef<number | undefined>(undefined);
  const enteredFullscreen = useRef(false);
  speedRef.current = speed;
  playingRef.current = playing;
  countdownRef.current = countdown;

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setControlsVisible(false), 2600);
  }, []);

  const exitFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);

  const close = useCallback(() => {
    exitFullscreen();
    onExit();
  }, [exitFullscreen, onExit]);

  const restart = useCallback(() => {
    offsetRef.current = 0;
    setProgress(0);
    setFinished(false);
    setCountdown(3);
    setPlaying(true);
    if (trackRef.current) trackRef.current.style.transform = "translate3d(0, 0, 0)";
  }, []);

  // 进入时尝试全屏；退出全屏（例如按 Esc）也同步退出提词模式
  useEffect(() => {
    let active = true;
    const root = document.documentElement;
    if (root.requestFullscreen) {
      root.requestFullscreen().then(() => { if (active) enteredFullscreen.current = true; }).catch(() => undefined);
    }
    const onFullscreenChange = () => {
      if (!document.fullscreenElement && enteredFullscreen.current) {
        enteredFullscreen.current = false;
        onExit();
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      active = false;
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [onExit]);

  // 3-2-1 倒计时
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setTimeout(() => setCountdown((value) => value - 1), 850);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  // 自动滚动
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const viewport = viewportRef.current;
      const track = trackRef.current;
      if (viewport && track && playingRef.current && countdownRef.current <= 0) {
        const maxOffset = Math.max(0, track.scrollHeight - viewport.clientHeight * 0.68);
        const next = Math.min(maxOffset, offsetRef.current + speedRef.current * dt);
        offsetRef.current = next;
        track.style.transform = `translate3d(0, ${-next}px, 0)`;
        setProgress(maxOffset > 0 ? Math.min(1, next / maxOffset) : 1);
        if (next >= maxOffset && maxOffset > 0 && !finished) {
          setFinished(true);
          setPlaying(false);
          setControlsVisible(true);
          if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [finished]);

  useEffect(() => {
    wakeControls();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      else if (event.key === " ") { event.preventDefault(); setFinished(false); setPlaying((value) => !value); }
      else if (event.key === "ArrowUp") { event.preventDefault(); setSpeed((value) => Math.min(140, value + 6)); }
      else if (event.key === "ArrowDown") { event.preventDefault(); setSpeed((value) => Math.max(12, value - 6)); }
      else if (event.key.toLowerCase() === "r") restart();
      wakeControls();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousemove", wakeControls);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mousemove", wakeControls); };
  }, [close, restart, wakeControls]);

  const paragraphTexts = text.split(/\n{2,}/);

  return <div className="prompter" role="dialog" aria-modal="true" aria-label="开拍提词模式">
    <div className="prompter-progress"><span style={{ width: `${Math.round(progress * 100)}%` }} /></div>
    <div className="prompter-viewport" ref={viewportRef}>
      <div className="prompter-track" ref={trackRef} style={{ fontSize: `${fontSize}px` }}>
        <div className="prompter-text">
          {paragraphTexts.map((part, index) => <p key={index}>{part}</p>)}
        </div>
      </div>
    </div>
    <div className="prompter-guide" aria-hidden="true"><span /><span /></div>
    {countdown > 0 && <div className="prompter-countdown">
      <small>准备开拍</small>
      <strong key={countdown}>{countdown}</strong>
      <span>盯住屏幕，按自己的节奏开口</span>
    </div>}
    {finished && <div className="prompter-finished">
      <small>已读完</small>
      <strong>收工</strong>
      <div><button type="button" className="prompter-button" onClick={restart}><RotateCcw size={16} />再来一遍</button><button type="button" className="prompter-button primary" onClick={close}><X size={16} />退出提词</button></div>
    </div>}
    <div className={`prompter-ui ${controlsVisible ? "visible" : ""}`}>
      <div className="prompter-top">
        <span className="prompter-status">{countdown > 0 ? "准备中" : finished ? "已读完" : playing ? "提词中" : "已暂停"}</span>
        <button type="button" className="prompter-icon" onClick={close} aria-label="退出提词"><X size={20} /></button>
      </div>
      <div className="prompter-controls">
        <button type="button" className="prompter-button" onClick={() => { setFinished(false); setPlaying((value) => !value); }} disabled={countdown > 0}>
          {playing ? <Pause size={16} /> : <Play size={16} />}{playing ? "暂停" : "继续"}
        </button>
        <button type="button" className="prompter-button" onClick={restart}><RotateCcw size={16} />重来</button>
        <div className="prompter-stepper"><span>速度</span><button type="button" onClick={() => setSpeed((value) => Math.max(12, value - 6))} aria-label="减速"><Minus size={14} /></button><b>{speed}</b><button type="button" onClick={() => setSpeed((value) => Math.min(140, value + 6))} aria-label="加速"><Plus size={14} /></button></div>
        <div className="prompter-stepper"><Type size={14} /><span>字号</span><button type="button" onClick={() => setFontSize((value) => Math.max(30, value - 4))} aria-label="减小字号"><Minus size={14} /></button><b>{fontSize}</b><button type="button" onClick={() => setFontSize((value) => Math.min(96, value + 4))} aria-label="增大字号"><Plus size={14} /></button></div>
        <span className="prompter-keys">空格 暂停/继续 · ↑↓ 调速 · Esc 退出</span>
      </div>
    </div>
  </div>;
}
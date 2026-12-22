import type { ScriptParagraph, StructureBeat, VideoItem, Viewpoint } from "../shared/types.ts";

/** 去掉标点与空白，只留内容字符，用于相似度比较。 */
const PUNCT = /[\s，,。.!！?？、；;:"“”'‘’（）()\[\]【】—\-…~·]/g;
function plain(text: string): string { return (text || "").replace(PUNCT, ""); }

/** 双字重合格 Dice 相似度（0~1）；包含关系给高分，避免“我认为信息密度更重要”这类短观点匹配不上。 */
export function textSimilarity(a: string, b: string): number {
  const x = plain(a), y = plain(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) {
    const smaller = Math.min(x.length, y.length), larger = Math.max(x.length, y.length);
    return 0.55 + 0.4 * (smaller / larger);
  }
  const grams = (value: string) => { const list: string[] = []; for (let i = 0; i < value.length - 1; i++) list.push(value.slice(i, i + 2)); return list; };
  const left = grams(x), right = grams(y);
  if (!left.length || !right.length) return 0;
  const pool = new Map<string, number>();
  for (const gram of left) pool.set(gram, (pool.get(gram) || 0) + 1);
  let hits = 0;
  for (const gram of right) {
    const count = pool.get(gram) || 0;
    if (count > 0) { hits++; pool.set(gram, count - 1); }
  }
  return (2 * hits) / (left.length + right.length);
}

function noteParts(note: string): string[] {
  const parts = (note || "").split(/——|：|:|\||｜/).map((part) => part.trim()).filter(Boolean);
  return parts.length ? parts : [note || ""].filter(Boolean);
}

/** 找到观点对应的原片结构段（按时间或证据文本匹配）。 */
export function beatsForViewpoint(video: VideoItem, viewpoint: Viewpoint): StructureBeat[] {
  const beats = video.analysis?.beats || [];
  const evidence = plain(viewpoint.evidence || "").slice(0, 30);
  const text = plain(viewpoint.text || "");
  return beats.filter((beat) => {
    if (typeof viewpoint.start === "number" && typeof viewpoint.end === "number" && Math.abs(beat.start - viewpoint.start) < 0.2 && Math.abs(beat.end - viewpoint.end) < 0.2) return true;
    const beatEvidence = plain(beat.evidence || "");
    if (evidence && (beatEvidence.includes(evidence) || evidence.includes(beatEvidence.slice(0, 30)))) return true;
    return Boolean(text && (plain(beat.title) === text || plain(beat.summary || "").includes(text)));
  });
}

/** 观点对应的原片时间段；观点上的时间戳坏掉时（如只有 0.1 秒）改用它匹配到的结构段。 */
export function viewpointTimeRange(video: VideoItem, viewpoint: Viewpoint): { start: number; end: number } | null {
  if (typeof viewpoint.start === "number" && typeof viewpoint.end === "number" && viewpoint.end - viewpoint.start >= 2) return { start: viewpoint.start, end: viewpoint.end };
  const beat = beatsForViewpoint(video, viewpoint).find((row) => row.end - row.start >= 2);
  if (beat) return { start: beat.start, end: beat.end };
  if (typeof viewpoint.start === "number" && typeof viewpoint.end === "number" && viewpoint.end > viewpoint.start) return { start: viewpoint.start, end: viewpoint.end };
  return null;
}

/** 按时间段取原片字幕全文（取字幕中点落在区间内的段落）。 */
export function transcriptTextBetween(video: VideoItem, start: number, end: number): string {
  const segments = video.transcript || [];
  const picked: typeof segments = [];
  let lastIndex = -1;
  segments.forEach((segment, index) => {
    const mid = (segment.start + segment.end) / 2;
    if (mid >= start && mid <= end) { picked.push(segment); lastIndex = index; }
  });
  // 结尾卡在半句（没有标点）时，把后面收尾的字幕一并带上，避免“从0到1的教”这种断句。
  let guard = 0;
  while (picked.length && lastIndex >= 0 && lastIndex < segments.length - 1 && guard < 3 && !/[。！？!?，,、；;：:.…"”」』）)]$/.test(picked[picked.length - 1].text.trim())) {
    lastIndex += 1; guard += 1;
    picked.push(segments[lastIndex]);
  }
  const text = picked.map((segment) => segment.text.trim()).join("");
  return text.replace(/^[，,。.!！?？、；;：:\s]+/, "").trim();
}

/** 原片内容对照里的“原片内容”全文：原片观点取对应时间段字幕；评论观点取评论原文；自己的观点原片没有对应内容。 */
export function originalContentFor(video: VideoItem, viewpoint: Viewpoint): string {
  if (viewpoint.source === "video") {
    const range = viewpointTimeRange(video, viewpoint);
    if (range) {
      const full = transcriptTextBetween(video, range.start, range.end);
      if (full.length >= Math.min(12, (viewpoint.evidence || "").length)) return full;
    }
    return viewpoint.evidence || "";
  }
  if (viewpoint.source === "comment") {
    const comment = video.comments?.find((item) => `comment-${item.id}` === viewpoint.id);
    return comment?.text || viewpoint.evidence || viewpoint.text;
  }
  return "";
}

export interface ParagraphBasis { viewpoint?: Viewpoint; beat?: StructureBeat; }

/** 给一段脚本找它对应的观点或原片结构段：优先匹配拆解出的观点（含其结构段标题），其次匹配结构段，最后兜底评论原文。 */
export function findParagraphBasis(video: VideoItem, paragraph: ScriptParagraph): ParagraphBasis {
  const parts = noteParts(paragraph.note || "");
  const reference = paragraph.reference || "";
  let bestViewpoint: Viewpoint | undefined;
  let bestViewpointScore = 0;
  for (const viewpoint of video.viewpoints || []) {
    const beats = beatsForViewpoint(video, viewpoint);
    const names = [viewpoint.text, ...beats.map((beat) => beat.title)].filter(Boolean);
    let score = 0;
    for (const part of parts) for (const name of names) score = Math.max(score, textSimilarity(part, name));
    if (reference) score = Math.max(score, textSimilarity(reference.slice(0, 60), viewpoint.evidence || "") * 0.92);
    if (paragraph.viewpointId && viewpoint.id === paragraph.viewpointId) score = 1;
    if (score > bestViewpointScore) { bestViewpointScore = score; bestViewpoint = viewpoint; }
  }
  if (bestViewpoint && bestViewpointScore >= 0.5) {
    // 同时比对结构段：脚本段的备注更像某个结构段标题时（如“引导用AI复现活人感”），不要硬套到字面相近的观点上。
    let beatScore = 0;
    for (const beat of video.analysis?.beats || []) {
      for (const part of parts) beatScore = Math.max(beatScore, textSimilarity(part, beat.title));
    }
    if (bestViewpointScore >= beatScore) return { viewpoint: bestViewpoint };
  }
  // 旧脚本的评论观点可能已经不在 viewpoints 列表里，直接在评论里找原文。
  let bestBeat: StructureBeat | undefined;
  let bestBeatScore = 0;
  for (const beat of video.analysis?.beats || []) {
    let score = 0;
    for (const part of parts) score = Math.max(score, textSimilarity(part, beat.title));
    if (reference) score = Math.max(score, textSimilarity(reference.slice(0, 50), beat.evidence || "") * 0.9);
    if (score > bestBeatScore) { bestBeatScore = score; bestBeat = beat; }
  }
  let bestComment: Viewpoint | undefined;
  let bestCommentScore = 0;
  for (const comment of video.comments || []) {
    const text = comment.viewpoint || comment.text;
    const score = Math.max(textSimilarity(paragraph.note || "", text), reference ? textSimilarity(reference.slice(0, 60), comment.text) : 0);
    if (score > bestCommentScore) { bestCommentScore = score; bestComment = { id: `comment-${comment.id}`, text, evidence: comment.text, source: "comment", included: false }; }
  }
  if (bestComment && bestCommentScore >= 0.6 && bestCommentScore >= bestBeatScore) return { viewpoint: bestComment };
  if (bestBeat && bestBeatScore >= 0.5) return { beat: bestBeat };
  if (bestComment && bestCommentScore >= 0.6) return { viewpoint: bestComment };
  return {};
}

/** 给脚本段落补齐“观点 / 原片观点 / 原片内容”字段（生成时写入；历史脚本由 store 启动时自动补齐）。 */
export function applyReferenceFields(video: VideoItem, paragraph: ScriptParagraph): boolean {
  if (paragraph.kind === "hook") return false;
  if (paragraph.referenceViewpoint && paragraph.referenceContent !== undefined) return false;
  const basis = findParagraphBasis(video, paragraph);
  let changed = false;
  const set = <K extends keyof ScriptParagraph>(key: K, value: ScriptParagraph[K]) => {
    if (paragraph[key] !== value && !(paragraph[key] === undefined && value === "")) { paragraph[key] = value; changed = true; }
  };
  if (basis.viewpoint) {
    const viewpoint = basis.viewpoint;
    set("viewpointId", viewpoint.id);
    set("viewpoint", viewpoint.text);
    set("referenceViewpoint", viewpoint.text);
    set("referenceContent", originalContentFor(video, viewpoint));
    if (viewpoint.source) set("source", viewpoint.source);
    return changed;
  }
  if (basis.beat) {
    const full = transcriptTextBetween(video, basis.beat.start, basis.beat.end) || basis.beat.evidence || "";
    set("referenceContent", full);
    return changed;
  }
  return false;
}


import { createHash } from "node:crypto";
import type { Viewpoint, VideoItem } from "../shared/types.ts";
import { completeChat } from "./ai.ts";
import { getAiRules } from "./aiRules.ts";
import { commentViewpointPrompt, isLikelyViewpoint, parseViewpointIndexes } from "./comments.ts";
import { store } from "./store.ts";
import { cleanJson, uid } from "./util.ts";

function originalViewpoints(video: VideoItem): Viewpoint[] {
  const analysis = video.analysis;
  if (!analysis) return [];
  const rows: Viewpoint[] = analysis.highlights.map((highlight) => ({
    id: `video-${highlight.id}`, text: highlight.title, evidence: highlight.text,
    source: "video", included: false, start: highlight.start, end: highlight.end,
  }));
  // 新的三类标注里只有 viewpoint 段是观点；旧数据（含 setup/value/turn 等）仍沿用旧逻辑，避免历史素材观点突然消失。
  const legacy = analysis.beats.some((beat) => ["setup", "value", "turn", "payoff", "cta"].includes(beat.kind));
  const beatPool = legacy ? analysis.beats : analysis.beats.filter((beat) => beat.kind === "viewpoint");
  for (const beat of beatPool) {
    const duplicate = rows.some((row) => row.text === beat.title || row.evidence.includes(beat.evidence.slice(0, 30)) || beat.evidence.includes(row.text));
    if (duplicate) continue;
    rows.push({ id: `video-${beat.id}`, text: beat.title, evidence: beat.evidence, source: "video", included: false, start: beat.start, end: beat.end });
  }
  return rows;
}

function mergeViewpoints(video: VideoItem): Viewpoint[] {
  const existing = video.viewpoints || [];
  const previousOriginals = new Map(existing.filter((row) => row.source === "video").map((row) => [row.id, row]));
  // 原片观点始终跟随最新拆解结果重建；保留同 id 的勾选状态，重拆后自动换成新观点。
  const originals = originalViewpoints(video).map((row) => {
    const previous = previousOriginals.get(row.id);
    return { ...row, included: previous?.included ?? row.included, rewrite: previous?.rewrite };
  });
  const customs = existing.filter((row) => row.source === "custom");
  const previousComments = new Map(existing.filter((row) => row.source === "comment").map((row) => [row.id, row]));
  // 只把判定为“与视频内容相关的有效观点”的评论放入「评论精选观点」；未判定时用规则兜底。
  const comments = video.comments
    .filter((comment) => comment.viewpointSelected ?? isLikelyViewpoint(comment.text))
    .map((comment): Viewpoint => {
      const id = `comment-${comment.id}`;
      return {
        id, text: comment.viewpoint, evidence: `@${comment.author} · ${comment.likes} 赞`, source: "comment",
        included: previousComments.get(id)?.included ?? false, commentType: comment.type,
        rewrite: previousComments.get(id)?.rewrite,
      };
    });
  return [...originals, ...customs, ...comments];
}

export async function judgeCommentViewpoints(video: VideoItem): Promise<VideoItem> {
  const comments = video.comments || [];
  if (!comments.length) return video;
  const key = createHash("sha1").update(comments.map((comment) => `${comment.id}:${comment.text}`).join("\n")).digest("hex");
  if (video.commentViewpointKey === key && comments.every((comment) => typeof comment.viewpointSelected === "boolean")) return video;
  const judged = comments.slice(0, 80);
  let picked: Set<number> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const prompt = commentViewpointPrompt(video, judged);
    const raw = await Promise.race([
      completeChat(prompt.system, prompt.user, true, 400),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("评论观点判定超时")), 90_000); }),
    ]);
    picked = parseViewpointIndexes(raw, judged.length);
  } catch {
    picked = null;
  } finally {
    if (timer) clearTimeout(timer);
  }
  // 模型不可用或返回无法解析时不落盘，列表先用规则兜底，下次再尝试判定。
  if (!picked) return video;
  const nextComments = comments.map((comment, index) => ({
    ...comment,
    viewpointSelected: index < judged.length ? picked!.has(index + 1) : false,
  }));
  return store.patch(video.id, { comments: nextComments, commentViewpointKey: key });
}

export async function ensureViewpoints(video: VideoItem): Promise<VideoItem> {
  const viewpoints = mergeViewpoints(video);
  if (JSON.stringify(viewpoints) === JSON.stringify(video.viewpoints || [])) return video;
  return store.patch(video.id, { viewpoints });
}

export async function setViewpointSelection(video: VideoItem, includedIds: string[]): Promise<VideoItem> {
  const current = await ensureViewpoints(video);
  const selected = new Set(includedIds);
  const viewpoints = (current.viewpoints || []).map((row) => ({ ...row, included: selected.has(row.id) }));
  return store.patch(video.id, { viewpoints });
}

export async function addCustomViewpoints(video: VideoItem, text: string): Promise<VideoItem> {
  const current = await ensureViewpoints(video);
  const rows = text.split(/\r?\n/).map((row) => row.trim()).filter((row) => row.length >= 2).map((row): Viewpoint => ({
    id: `custom-${uid()}`, text: row, evidence: row, source: "custom", included: true,
  })).filter((row) => isSubstantiveViewpoint(row.text));
  if (!rows.length) throw new Error("请写下有具体内容自己的观点，不要只写“我有自己的观点”这类空话");
  return store.patch(video.id, { viewpoints: [...(current.viewpoints || []), ...rows] });
}

export function selectedContent(video: VideoItem, includedIds?: string[]) {
  const selected = new Set(includedIds || (video.viewpoints || []).filter((row) => row.included).map((row) => row.id));
  return (video.viewpoints || []).filter((row) => selected.has(row.id));
}

export async function saveViewpointRewrite(video: VideoItem, viewpointId: string, content: string): Promise<VideoItem> {
  const current = await ensureViewpoints(video);
  const rows = current.viewpoints || [];
  if (!rows.some((row) => row.id === viewpointId)) throw Object.assign(new Error("观点不存在，请刷新后重试"), { status: 404 });
  const rewrite = content.trim();
  const viewpoints = rows.map((row) => row.id === viewpointId ? { ...row, rewrite: rewrite || undefined } : row);
  return store.patch(video.id, { viewpoints });
}

export async function aiRewriteViewpoint(video: VideoItem, viewpointId: string, draft = ""): Promise<string> {
  const current = await ensureViewpoints(video);
  const row = (current.viewpoints || []).find((item) => item.id === viewpointId);
  if (!row) throw Object.assign(new Error("观点不存在，请刷新后重试"), { status: 404 });
  const commentText = row.source === "comment" ? video.comments?.find((comment) => `comment-${comment.id}` === row.id)?.text : undefined;
  const original = draft.trim() || row.rewrite?.trim() || (row.source === "video" ? row.evidence : row.source === "comment" ? (commentText || row.evidence) : row.text);
    const { rewriteViewpointPrompt } = await getAiRules();
  const system = rewriteViewpointPrompt;
  const user = `观点：${row.text}\n原始内容：${original}`;
  const raw = await completeChat(system, user, false, undefined, 0.8);
  const content = raw.trim().replace(/^["“]|["”]$/g, "").trim();
  if (!content) throw new Error("AI 没有返回改写内容，请重试");
  return content;
}


// 过滤没有实质信息的“元表述”观点（如“我认为我有自己的观点”），这类内容不算可用的观点。
export function isSubstantiveViewpoint(text: string): boolean {
  const clean = text.replace(/[\s，,。.!！?？、；;:"“”'‘’（）()\[\]【】—\-…~]/g, "");
  if (clean.length < 6) return false;
  const meta = /^(我|你|他|她|大家|每个人|本人)?(也|确实|真的|只是)?(认为|觉得|想|说|主张|相信|同意|赞成)?(我|你|他|她|本人)?(有|持有|表达|提出)?(我|你|他|她|自己|个人|一点|一个|一些)?(的)?(观点|看法|想法|意见|态度|立场|主见|见解)$/;
  if (meta.test(clean)) return false;
  return true;
}

export async function suggestViewpoints(video: VideoItem): Promise<VideoItem> {
  const current = await ensureViewpoints(video);
  const existing = (current.viewpoints || []).map((row) => row.text.trim()).filter(Boolean);
  const { suggestViewpointsPrompt } = await getAiRules();
  const system = suggestViewpointsPrompt;
  const context = `视频标题：${video.title}\n内容摘要：${video.analysis?.summary || "（暂无）"}\n原片观点：${(video.analysis?.highlights || []).slice(0, 6).map((item) => item.title || item.text).join("；") || "（暂无）"}\n已有观点（不要重复）：${existing.slice(0, 24).join("；") || "无"}`;
  const raw = await completeChat(system, context, true, 500);
  let data: unknown;
  try { data = cleanJson(raw); } catch { throw new Error("AI 没有返回可用的观点，请重试"); }
  const candidate = Array.isArray(data)
    ? data
    : data && typeof data === "object"
      ? ((data as Record<string, unknown>).viewpoints ?? (data as Record<string, unknown>).opinions ?? (data as Record<string, unknown>).items)
      : null;
  const texts = (Array.isArray(candidate) ? candidate : [])
    .map((item) => typeof item === "string" ? item : String((item as Record<string, unknown>)?.text || (item as Record<string, unknown>)?.viewpoint || ""))
    .map((text) => text.trim().replace(/^["“]|["”]$/g, "").trim())
    .filter((text, index, list) => text.length >= 4 && text.length <= 60 && isSubstantiveViewpoint(text) && list.indexOf(text) === index)
    .slice(0, 4);
  if (!texts.length) throw new Error("AI 没有返回可用的观点，请重试");
  const rows: Viewpoint[] = texts.map((text) => ({ id: `custom-${uid()}`, text, evidence: text, source: "custom", included: true }));
  return store.patch(video.id, { viewpoints: [...(current.viewpoints || []), ...rows] });
}

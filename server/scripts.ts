import { BEAT_LABELS, type BeatKind, type LocalReviewRule, type ReviewItem, type ReviewReport, type ScriptDraft, type ScriptParagraph, type VideoItem } from "../shared/types.ts";
import { splitSentences } from "../shared/text.ts";
import { completeChat } from "./ai.ts";
import { getSettings } from "./settings.ts";
import { cleanJson, textForModel, uid } from "./util.ts";
import { originalContentFor } from "./reference.ts";
import { getReviewRules, matchReviewRules } from "./reviewRules.ts";
import { selectedContent } from "./viewpoints.ts";

export function hookSentencesFor(video: VideoItem): string[] {
  const quote = video.analysis?.hook?.quote?.trim() || "";
  let sentences = splitSentences(quote);
  if (!sentences.length) {
    const hookEnd = video.analysis?.hook?.end || 4;
    const opening = video.transcript.filter((segment) => segment.start < Math.max(hookEnd + 1, 5)).map((segment) => segment.text).join("");
    sentences = splitSentences(opening);
  }
  return sentences.slice(0, 6);
}


/** 把长段按句子拆成更短的段落，方便后续按段做字幕；原片依据按比例同步拆分，保持左右对齐。 */
export function splitLongParagraphs(paragraphs: ScriptParagraph[], maxChars = 58): ScriptParagraph[] {
  const out: ScriptParagraph[] = [];
  for (const paragraph of paragraphs) {
    const plain = paragraph.text.replace(/\s/g, "");
    if (paragraph.kind === "hook" || plain.length <= 70) { out.push(paragraph); continue; }
    const pieces = segmentText(paragraph.text, maxChars);
    if (pieces.length <= 1) { out.push(paragraph); continue; }
    const refs = splitReference(paragraph.reference, pieces.length);
    pieces.forEach((text, index) => {
      out.push({ ...paragraph, id: uid(), text, reference: refs[index] ?? "" });
    });
  }
  return out;
}

function segmentText(text: string, maxChars: number): string[] {
  const sentences = splitSentences(text);
  const units: string[] = [];
  for (const sentence of sentences) {
    if (sentence.replace(/\s/g, "").length <= maxChars + 15) { units.push(sentence); continue; }
    const clauses = sentence.match(/[^，、；,;]+[，、；,;]*/g) || [sentence];
    units.push(...clauses.map((item) => item.trim()).filter(Boolean));
  }
  const pieces: string[] = [];
  let current = "";
  for (const unit of units) {
    const projected = (current + unit).replace(/\s/g, "").length;
    if (current && projected > maxChars) { pieces.push(current.trim()); current = unit; }
    else current += unit;
  }
  if (current.trim()) pieces.push(current.trim());
  return pieces;
}

function splitReference(reference: string, count: number): string[] {
  const text = (reference || "").trim();
  if (!text) return Array(count).fill("");
  if (count <= 1) return [text];
  const sentences = splitSentences(text);
  if (sentences.length < 2) return [text, ...Array(count - 1).fill("")];
  const total = sentences.reduce((sum, item) => sum + item.length, 0);
  const buckets: string[][] = Array.from({ length: count }, () => []);
  let acc = 0;
  for (const sentence of sentences) {
    const mid = (acc + sentence.length / 2) / total;
    const index = Math.min(count - 1, Math.floor(mid * count));
    buckets[index].push(sentence);
    acc += sentence.length;
  }
  return buckets.map((list) => list.join(""));
}

export async function generateScript(video: VideoItem, input: { topic: string; audience: string; tone: string; targetChars: number; viewpointIds?: string[]; replacements?: Record<string, string> }): Promise<ScriptDraft> {
  if (!video.analysis || !video.transcript.length) throw new Error("先完成原片转录与内容拆解，再生成仿写脚本");
  const selected = selectedContent(video, input.viewpointIds);
  if (!selected.length) throw new Error("至少勾选一条原片观点、观众观点或自己的观点");
  const replacements = input.replacements || {};
  const units = selected.map((row) => {
    const replacement = (replacements[row.id] || row.rewrite || "").trim();
    return { kind: "content" as BeatKind, id: row.id, text: row.text, evidence: replacement || row.evidence, replacement, source: row.source, viewpoint: row };
  });
  const hookSentences = hookSentencesFor(video);
  const hookBlock = hookSentences.length
    ? hookSentences.map((sentence, index) => `第${index + 1}句：${sentence}`).join("\n")
    : "（未提取到开头钩子，可只输出观点内容）";
  const source = units.map((unit, index) => {
    const origin = unit.source === "video" ? "原片" : unit.source === "comment" ? "评论精选" : "创作者自己的观点";
    return `${index}. 来源：${origin}\n观点：${unit.text}\n${unit.replacement ? `用户填写的新内容（替代原文，优先采用）：${unit.replacement}` : `原文依据：${unit.evidence}`}`;
  }).join("\n\n");
  const system = `你是口播 IP 短视频仿写编辑，按「抄作业四步法」生成仿写脚本（本次覆盖前三步：开头/钩子 / 观点 / 填内容；第四步发布验证留给人工）。
第一步 开头/钩子：以句号为节点，逐句照搬原片开头钩子（原片开头已按句号切好，见输入）。保持每句的句式、节奏、信息落点和顺序，句数一一对应，不缩写、不合并、不新增；只替换与新主题直接冲突的对象词。每一句单独输出一条 step="hook"，original 填对应原句。
第二步 观点：观点只来自下方已勾选的「原片核心观点 / 评论精选观点 / 我自己的观点」。sourceIndex 对应输入编号，不得漏掉或歪曲所选观点；未勾选的原片内容不得进入新稿。
第三步 填内容：把所选观点展开成自然口语的内容段，风格跟随用户选定的表达语气（tone），强调风格一致，不评判内容好坏，也不强行改写成“更爆款”的样子。若某条观点带有“用户填写的新内容（替代原文，优先采用）”，该观点对应的段落必须基于用户填写的新内容展开，不得再使用旧原文；评论精选和创作者自己的观点若提供了新内容，同样用它替代依据。 改写去重手法：换开头（疑问式/断言式/数字式互换）、换叙述顺序（结论先行↔原因先行、并列↔递进）、换用词和例子（书面词改口语、长句拆短句、例子换生活化）、换人称（我/你/大家），核心事实与数字不改，连续 7 个字与原文相同即算没改干净，需重写。
必须输出 JSON：{"paragraphs":[{"step":"hook","text":"照搬后的口播原句","original":"对应原片句"},{"step":"content","sourceIndex":0,"contentPoint":"这一段用了哪个已选观点或信息","text":"对应的口播正文"}]}。
规则：
1. 所有 step="hook" 必须排在 paragraphs 最前面，且句数与输入的原片钩子一一对应。
2. step="content" 的 sourceIndex 必须对应输入观点编号，按原片/勾选顺序覆盖所有已选观点；一个观点可拆成多段，也可合并相邻观点。
3. 观众观点可以作为共鸣、疑问或反例处理；创作者自己的观点应自然融入并适当突出；没有被勾选的内容不得进入新稿。
4. 除第一步的钩子照搬外，其余段落用新的自然表达展开，不逐句换词、不复制长句；保留原意和事实，不虚构新事实。
5. 不得编造用户亲历、数据、资质、案例、产品效果或平台规则。原片中的经历和数据只能作为“原片说法”核对，不得冒充用户自己的经历。
6. 强观点可以保留，但不新增结果承诺，不添加联系方式或站外导流。
7. 口播自然短句，少用书面套话，避免“众所周知、毋庸置疑、综上所述、值得注意的是”。
8. 段落要短、要多：每个 step="content" 段落只放 1~2 句话、约 30~60 字，一段只说清一个意思就分段；长内容必须拆成多个段落（可重复使用同一个 sourceIndex），任何一段都不要超过 80 字，避免大长段，方便后续按段做字幕。`;
  const user = `仿写主题：${input.topic}\n目标受众：${input.audience}\n表达语气（风格）：${input.tone}\n目标字数：${input.targetChars}字（允许上下浮动15%）\n\n原片标题：${video.title}\n原片内容摘要：${video.analysis.summary}\n\n第一步 · 原片开头钩子（已按句号切分，逐句照搬）：\n${hookBlock}\n\n第二步 · 已勾选观点（带编号，即第三步要填内容的观点）：\n${source}\n\n原片完整文稿（仅用于核对上下文）：\n${textForModel(video.transcript, 50_000)}`;
  let data: { paragraphs?: { step?: string; sourceIndex?: number; contentPoint?: string; text?: string; original?: string }[] } = {};
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await completeChat(system, user, true);
      data = cleanJson(raw) as typeof data;
      if (Array.isArray(data.paragraphs) && data.paragraphs.some((row) => row.text?.trim())) break;
      throw new Error("模型没有返回逐段仿写内容");
    } catch (error) {
      lastError = error;
      if (attempt === 1) throw lastError;
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
  if (!Array.isArray(data.paragraphs)) throw new Error("模型没有返回逐段仿写内容");
  const rows = data.paragraphs.filter((row) => row.text?.trim());
  const hookRows = rows.filter((row) => row.step === "hook");
  let contentRows = rows.filter((row) => row.step !== "hook");
  if (!contentRows.length) contentRows = rows; // 兼容未按 step 输出的情况
  const paragraphs: ScriptParagraph[] = [];
  let contentCursor = 0;
  if (hookSentences.length) {
    // 以原片句号为节点一一对应：模型给出的第 i 句优先，缺失或空句时直接用原片原句兜底，保证句数、顺序与开头一致。
    hookSentences.forEach((sentence, index) => {
      const row = hookRows[index];
      paragraphs.push({
        id: uid(), kind: "hook", text: row?.text?.trim() || sentence,
        note: row?.contentPoint?.trim() || `抄开头第 ${index + 1} 句`,
        reference: row?.original?.trim() || sentence,
      });
    });
  } else {
    hookRows.slice(0, 6).forEach((row, index) => paragraphs.push({
      id: uid(), kind: "hook", text: row.text!.trim(), note: row.contentPoint?.trim() || `抄开头第 ${index + 1} 句`, reference: row.original?.trim() || "",
    }));
  }
  for (const row of contentRows.slice(0, units.length * 3 + 4)) {
    const sourceIndex = typeof row.sourceIndex === "number" && units[row.sourceIndex] ? row.sourceIndex : Math.min(contentCursor, units.length - 1);
    const unit = units[sourceIndex];
    contentCursor++;
    paragraphs.push({
      id: uid(), kind: "content", text: row.text!.trim(),
      note: row.contentPoint?.trim() || unit.text,
      reference: unit.evidence,
      source: unit.source,
      viewpointId: unit.id,
      viewpoint: unit.text,
      referenceViewpoint: unit.text,
      referenceContent: originalContentFor(video, unit.viewpoint),
    });
  }
  if (paragraphs.length < 2) throw new Error("生成的仿写内容不完整，请重试");
  const finalParagraphs = splitLongParagraphs(paragraphs);
  const settings = await getSettings();
  const now = new Date().toISOString();
  return {
    id: uid(), topic: input.topic.trim(), audience: input.audience.trim(), tone: input.tone.trim(), targetChars: input.targetChars,
    paragraphs: finalParagraphs, engine: settings.aiApiKey ? settings.aiModel : "本机 Kimi Code", createdAt: now, updatedAt: now,
  };
}

function localReviewItems(draft: ScriptDraft, rules: LocalReviewRule[]): ReviewItem[] {
  const items: ReviewItem[] = [];
  const add = (paragraphId: string | undefined, status: ReviewItem["status"], title: string, detail: string, suggestion: string) => items.push({ id: uid(), paragraphId, status, title, detail, suggestion });
  for (const paragraph of draft.paragraphs) {
    for (const rule of matchReviewRules(paragraph.text, rules)) add(paragraph.id, rule.status, rule.title, rule.detail, rule.suggestion);
  }
  const total = draft.paragraphs.reduce((sum, paragraph) => sum + paragraph.text.replace(/\s/g, "").length, 0);
  if (Math.abs(total - draft.targetChars) > draft.targetChars * 0.2) add(undefined, "improve", "篇幅偏离目标", `当前约 ${total} 字，目标 ${draft.targetChars} 字，口播时长可能明显偏离。`, "优先压缩重复信息，或补充真正有用的细节，不做机械凑字。");
  return items;
}

export async function reviewScript(video: VideoItem, draft: ScriptDraft): Promise<ReviewReport> {
  const localItems = localReviewItems(draft, await getReviewRules());
  const fullText = draft.paragraphs.map((paragraph) => paragraph.text).join("\n\n");
  const system = `你是短视频发布前审稿编辑。分别检查平台机器可能识别的信号与内容本身的实质问题，同时检查仿写是否准确保留了用户已选中的原片观点、关键论据和案例，有没有歪曲或脱离这些已选内容。
只以用户勾选的内容为判断范围：未勾选的原片内容不属于“遗漏”，创作者主动加入的观点不属于“偏离”，观众质疑和反例可以被自然回应。不要要求覆盖全片或套用通用结构。只指出具体且可操作的问题，不因普通强观点、口语或争议表达提出修改。按“抄作业四步法”，开头钩子应逐句对应原片（以句号为节点），不要求改得更“高级”；内容段强调保持所选表达风格一致，而不是评判风格好坏。
输出 JSON：{"summary":"整体结论","machineSummary":"机器信号结论","items":[{"paragraphIndex":0,"status":"pass|improve|risk","title":"问题名","detail":"具体原句和机制","suggestion":"最小修改动作"}],"boundaries":["尚未检查的画面、资质或平台条件"]}。
paragraphIndex 从 0 开始；没有问题的段落不必输出。pass 只用于确实值得保留的段落。不要预测限流比例，不承诺审核通过，不编造敏感词库或规则。`;
  const user = `选题：${draft.topic}\n目标受众：${draft.audience}\n语气：${draft.tone}\n目标字数：${draft.targetChars}\n原片标题：${video.title}\n\n以下是用户主动选择保留或加入的内容。source=video 是原片观点，comment 是观众观点，custom 是创作者自己的观点。reference 是这段内容对应的原始依据：\n${draft.paragraphs.map((paragraph, index) => `${index}. source=${paragraph.source || "video"}\nreference=${paragraph.reference}\n仿写正文=${paragraph.text}`).join("\n\n")}\n\n完整稿件：\n${fullText}`;
  try {
    const raw = await completeChat(system, user, true);
    const data = cleanJson(raw) as { summary?: string; machineSummary?: string; items?: { paragraphIndex?: number; status?: ReviewItem["status"]; title?: string; detail?: string; suggestion?: string }[]; boundaries?: string[] };
    const aiItems = (data.items || []).filter((item) => item.title && item.detail).map((item): ReviewItem => ({
      id: uid(), paragraphId: typeof item.paragraphIndex === "number" ? draft.paragraphs[item.paragraphIndex]?.id : undefined,
      status: ["pass", "improve", "risk"].includes(item.status || "") ? item.status! : "improve",
      title: item.title!.trim(), detail: item.detail!.trim(), suggestion: item.suggestion?.trim() || "回到原句做局部调整。",
    }));
    const seen = new Set<string>();
    const items = [...aiItems, ...localItems].filter((item) => {
      const key = `${item.paragraphId}:${item.title}`;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
    const settings = await getSettings();
    return {
      id: uid(), summary: data.summary?.trim() || "已完成结构、表达和发布风险检查。", machineSummary: data.machineSummary?.trim() || "未由模型发现新的明显机器触发点。",
      items, boundaries: Array.isArray(data.boundaries) ? data.boundaries.map(String).filter(Boolean) : ["画面、主页和评论区尚未纳入本次文本检查。"],
      engine: settings.aiApiKey ? `${settings.aiModel} + 本地规则` : "本机 Kimi Code + 本地规则", createdAt: new Date().toISOString(),
    };
  } catch {
    return {
      id: uid(), summary: localItems.length ? "本地规则发现需要处理的段落，可逐项查看并修改。" : "本地规则未发现明显问题，仍建议发布前人工通读。",
      machineSummary: localItems.some((item) => /联系方式|外链/.test(item.title)) ? "发现联系方式或外链信号，建议优先处理。" : "本地规则未发现明显机器触发点。",
      items: localItems, boundaries: ["AI 预检未完成，本次仅使用本地规则。", "画面、主页和评论区尚未纳入本次文本检查。"],
      engine: "本地规则预检", createdAt: new Date().toISOString(),
    };
  }
}

export function scriptToMarkdown(video: VideoItem, draft: ScriptDraft): string {
  return [
    `# ${draft.topic}`, "", `> 内容来源：${video.title}`, `> 受众：${draft.audience}｜语气：${draft.tone}｜生成：${draft.engine}`, "",
    ...draft.paragraphs.flatMap((paragraph, index) => [`## ${BEAT_LABELS[paragraph.kind]} ${index + 1}｜${paragraph.note}`, "", paragraph.text, "", `> ${paragraph.kind === "hook" ? "原片开头句" : "原始内容"}：${paragraph.reference}`, ""]),
    draft.review ? ["# 发布预检", "", draft.review.summary, "", draft.review.machineSummary, "", ...draft.review.items.map((item) => `- **${item.title}**：${item.detail} 处理：${item.suggestion}`), "", ...draft.review.boundaries.map((item) => `- 边界：${item}`)] : [],
  ].join("\n");
}

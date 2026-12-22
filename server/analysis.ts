import type { BeatKind, Highlight, Segment, StructureBeat, VideoAnalysis, VideoItem } from "../shared/types.ts";
import { analyzeLongWithAi, analyzeWithAi, analysisRequestTokens, contextLimitFromError, resolveModelContextLimit } from "./ai.ts";
import { buildCommentTopics } from "./comments.ts";
import { buildSignals } from "./signals.ts";
import { getSettings } from "./settings.ts";
import { detectProviders, providerOrder } from "./providers.ts";
import { errorMessage, textForModel, uid } from "./util.ts";

const TURN = /但是|但其实是|然而|没想到|反而|真正|事实上|问题是|关键却|并不是|不是.*而是/;
const CTA = /关注|评论|点赞|收藏|分享|私信|链接|试试|去测|对比|告诉我|留言/;
const HOOK_PATTERNS: [RegExp, string][] = [
  [/你是不是|有没有|为什么|怎么办|如何|你知道吗/, "痛点提问"],
  [/不是|错了|别再|其实|以为|真正|后悔|冤枉|浪费/, "反常识"],
  [/结果|成功|涨到|赚到|完成|变成|播放|天|倍|%\d/, "结果前置"],
  [/如果你|普通人|职场|宝妈|学生|创作者|新手|老板/, "人群锁定"],
  [/没想到|竟然|却|反差|秘密|真相/, "冲突悬念"],
];

function textAt(segments: Segment[], start: number, end: number): string {
  return segments.filter((segment) => segment.end > start && segment.start < end).map((segment) => segment.text).join("").trim();
}

const VIEWPOINT = /真正|关键|核心|本质|其实|不是.{0,12}而是|说白了|所以|因此|结论|记住|方法|秘诀|一定要|不要|应该|必须|千万|别急|你以为/;
const LEGACY_KINDS = new Set(["setup", "value", "turn", "payoff", "cta"]);

function beatTitle(kind: BeatKind, text: string): string {
  const prefix: Record<BeatKind, string> = {
    hook: "建立观看期待", viewpoint: "给出核心观点", content: "展开内容信息",
    setup: "交代问题背景", value: "展开内容信息", turn: "改变原有预期", payoff: "兑现开头承诺", cta: "引导下一步",
  };
  const snippet = text.replace(/[，。！？!?；;].*$/, "").slice(0, 12);
  return snippet.length >= 5 ? snippet : prefix[kind];
}

function beatTechnique(kind: BeatKind, text: string): string {
  if (kind === "hook") return HOOK_PATTERNS.find(([pattern]) => pattern.test(text))?.[1] || "直接判断";
  if (kind === "viewpoint") return /\d/.test(text) ? "数字 + 明确判断" : /不是.{0,12}而是/.test(text) ? "反常识判断" : "明确结论 / 方法主张";
  if (kind === "turn") return "认知 / 信息反转";
  if (kind === "cta") return CTA.test(text) ? "明确行动指令" : "回扣与收束";
  if (/\d/.test(text)) return "数字与具体例证";
  if (/比如|例如|就像|假设/.test(text)) return "举例与类比";
  return kind === "setup" ? "背景与冲突铺垫" : kind === "payoff" ? "结论与承诺回扣" : "信息递进";
}

/** 规则初析把主体段都归为 content；有明确判断/主张的句子才标 viewpoint；补充判断写进 note。 */
export function buildBeats(segments: Segment[], duration: number): StructureBeat[] {
  const classified = segments.map((segment) => {
    let kind: BeatKind = "content";
    let note = "";
    if (segment.start < Math.min(3, duration)) kind = "hook";
    else if (segment.start > duration * 0.55 && CTA.test(segment.text)) note = "行动引导";
    else if (segment.start > 3 && TURN.test(segment.text)) { note = "反转"; if (VIEWPOINT.test(segment.text)) kind = "viewpoint"; }
    else if (segment.start < duration * 0.25) note = "铺垫";
    else if (segment.start > duration * 0.76) note = "兑现";
    if (kind === "content" && VIEWPOINT.test(segment.text)) kind = "viewpoint";
    return { segment, kind, note };
  });
  const beats: StructureBeat[] = [];
  for (const row of classified) {
    const previous = beats[beats.length - 1];
    if (previous && previous.kind === row.kind && (previous.note || "") === row.note && row.kind !== "viewpoint") {
      previous.end = row.segment.end;
      previous.evidence += row.segment.text;
      previous.summary = previous.evidence.slice(0, 90);
    } else {
      beats.push({
        id: uid(), kind: row.kind, note: row.note || undefined, start: row.segment.start, end: row.segment.end,
        title: beatTitle(row.kind, row.segment.text), summary: row.segment.text.slice(0, 90),
        evidence: row.segment.text, technique: beatTechnique(row.kind, row.segment.text),
      });
    }
  }
  return beats.map((beat) => ({ ...beat, title: beatTitle(beat.kind, beat.evidence), technique: beatTechnique(beat.kind, beat.evidence) }));
}

function buildHighlights(segments: Segment[], duration: number): Highlight[] {
  const candidates: Highlight[] = [];
  for (let index = 0; index < segments.length; index++) {
    const group: Segment[] = [];
    for (let cursor = index; cursor < segments.length; cursor++) {
      const next = [...group, segments[cursor]];
      const span = next[next.length - 1].end - next[0].start;
      if (span > 22) break;
      group.push(segments[cursor]);
      if (span >= 7) {
        const text = group.map((segment) => segment.text).join("");
        const density = text.length / Math.max(1, span);
        const signal = (text.match(/真正|关键|所以|结果|不是|反而|\d|为什么/g) || []).length;
        const score = Math.min(96, Math.round(58 + Math.min(14, density * 2.5) + Math.min(16, signal * 3) + (/[。！？!?]$/.test(text) ? 6 : 0)));
        candidates.push({
          id: uid(), start: group[0].start, end: group[group.length - 1].end,
          title: text.replace(/[，。！？!?；;].*$/, "").slice(0, 18) || `片段 ${index + 1}`,
          reason: signal >= 2 ? "包含明确判断与信息落点，可回到原文独立精读。" : "信息相对完整，适合作为结构研究的候选片段。",
          score, tags: signal ? ["判断", "信息密度"] : ["完整片段"], text,
        });
      }
    }
  }
  const kept: Highlight[] = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
    if (kept.some((item) => Math.max(item.start, candidate.start) < Math.min(item.end, candidate.end))) continue;
    kept.push(candidate);
    if (kept.length >= 3) break;
  }
  return kept.sort((a, b) => a.start - b.start);
}

export function heuristicAnalysis(video: VideoItem): VideoAnalysis {
  const { transcript, duration } = video;
  if (!transcript.length) throw new Error("需要先有字幕才能分析");
  const opening = textAt(transcript, 0, Math.min(4, duration)) || transcript[0].text;
  const hookType = HOOK_PATTERNS.find(([pattern]) => pattern.test(opening))?.[1] || "直接判断";
  const beats = buildBeats(transcript, duration);
  const hasTurn = beats.some((beat) => beat.kind === "turn" || beat.note === "反转");
  const hasCta = beats.some((beat) => beat.kind === "cta" || beat.note === "行动引导");
  const turns = transcript.filter((segment) => segment.start > 3 && TURN.test(segment.text));
  return {
    summary: `视频围绕“${opening.slice(0, 38)}${opening.length > 38 ? "…" : ""}”展开，共识别 ${beats.length} 个结构段。以下结论来自文稿规则初析，画面、语气与真实留存数据需另行核对。`,
    audience: "依据标题与口播内容判断的目标人群；未提供账号受众数据，需人工确认。",
    hook: {
      type: hookType, quote: opening, start: 0, end: Math.min(3, duration),
      strength: hookType !== "直接判断" && opening.length >= 10 ? "突出" : opening.length >= 6 ? "清晰" : "待加强",
      analysis: `${hookType}让观众迅速识别主题。文本长度 ${opening.length} 字；是否同时出现结果画面、人物动作或大字标题，需要播放视频人工核对。`,
    },
    beats,
    highlights: buildHighlights(transcript, duration),
    strengths: [
      `前 ${Math.min(3, duration)} 秒出现“${hookType}”，主题进入较快。`,
      turns.length ? `第 ${Math.floor(turns[0].start)} 秒附近出现明确转折词，可重点检查期待是否被推进。` : "内容以线性递进为主，未强行标注反转。",
      hasCta ? "结尾包含行动或互动指令，可检查它是否与开头承诺一致。" : "结尾未出现明显互动指令，可核对是否以结论完成收束。",
    ],
    risks: [
      "当前只分析口播文稿，无法判断视觉钩子、镜头变化与语气节奏。",
      hasTurn ? "规则识别到转折词，但是否构成有效反转仍需结合上下文确认。" : "未发现明确反转；若中段信息重复，可能缺少新的观看奖励。",
      "没有创作者后台留存曲线，不能把结构特征直接解释为播放或完播结果。",
    ],
    opportunities: [
      "对比同作者不同开头类型的素材，验证钩子与留存的关系，而不是套用固定公式。",
      "精读问答可继续追问“开头承诺在哪一句兑现”，形成可复查证据。",
      "结合观点评论收集质疑与补充需求，作为后续选题研究的输入。",
    ],
    commentTopics: buildCommentTopics(video.comments),
    signals: buildSignals(transcript, duration),
    engine: "本地规则初析",
    createdAt: new Date().toISOString(),
  };
}

function string(value: unknown, fallback: string): string { return typeof value === "string" && value.trim() ? value.trim() : fallback; }
function seconds(value: unknown, fallback: number, duration: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(duration, number)) : fallback;
}

const ALL_BEAT_KINDS = new Set<BeatKind>(["hook", "viewpoint", "content", "setup", "value", "turn", "payoff", "cta"]);
const LEGACY_NOTES: Partial<Record<BeatKind, string>> = { setup: "铺垫", turn: "反转", payoff: "兑现", cta: "行动引导" };

/** 重点标注只保留 钩子/观点/内容 三类；铺垫/反转/兑现/行动等作为补充判断放进 note。 */
function normalizeBeatKind(rawKind: unknown, rawNote: unknown): { kind: BeatKind; note?: string } {
  const raw = typeof rawKind === "string" && ALL_BEAT_KINDS.has(rawKind as BeatKind) ? rawKind as BeatKind : "";
  const note = typeof rawNote === "string" ? rawNote.trim() : "";
  if (raw === "hook" || raw === "viewpoint" || raw === "content") return { kind: raw, note: note || undefined };
  if (!raw) return { kind: "content", note: note || undefined };
  return { kind: "content", note: note || LEGACY_NOTES[raw] || undefined };
}

function mergeAiAnalysis(raw: unknown, base: VideoAnalysis, video: VideoItem): VideoAnalysis {
  const data = raw as Partial<VideoAnalysis>;
  if (!data || typeof data !== "object" || !Array.isArray(data.beats)) throw new Error("AI 分析缺少结构时间轴");
  const beats = data.beats.map((beat, index) => {
    const fallback = base.beats[Math.min(index, base.beats.length - 1)];
    const start = seconds(beat.start, fallback?.start || 0, video.duration);
    const normalized = normalizeBeatKind(beat.kind, (beat as StructureBeat).note);
    return {
      id: uid(), kind: normalized.kind, note: normalized.note,
      start, end: Math.max(start + 0.1, seconds(beat.end, fallback?.end || start + 1, video.duration)),
      title: string(beat.title, fallback?.title || "结构段"), summary: string(beat.summary, fallback?.summary || ""),
      evidence: string(beat.evidence, fallback?.evidence || ""), technique: string(beat.technique, fallback?.technique || "内容推进"),
    } satisfies StructureBeat;
  }).sort((a, b) => a.start - b.start);
  if (!beats.length) throw new Error("AI 没有返回有效结构段");
  const highlights = Array.isArray(data.highlights) ? data.highlights.map((highlight, index): Highlight => {
    const fallback = base.highlights[Math.min(index, Math.max(0, base.highlights.length - 1))];
    const start = seconds(highlight.start, fallback?.start || 0, video.duration);
    return {
      id: uid(), start, end: Math.max(start + 0.1, seconds(highlight.end, fallback?.end || start + 8, video.duration)),
      title: string(highlight.title, fallback?.title || "核心观点"), reason: string(highlight.reason, fallback?.reason || "AI 选取"),
      score: Math.max(1, Math.min(99, Number(highlight.score) || 75)),
      tags: Array.isArray(highlight.tags) ? highlight.tags.map(String).slice(0, 4) : [], text: string(highlight.text, fallback?.text || ""),
    };
  }).slice(0, 6) : base.highlights;
  const hook = data.hook && typeof data.hook === "object" ? {
    type: string(data.hook.type, base.hook.type), quote: string(data.hook.quote, base.hook.quote),
    start: seconds(data.hook.start, 0, video.duration), end: seconds(data.hook.end, Math.min(3, video.duration), video.duration),
    strength: ["待加强", "清晰", "突出"].includes(data.hook.strength) ? data.hook.strength : base.hook.strength,
    analysis: string(data.hook.analysis, base.hook.analysis),
  } : base.hook;
  return {
    ...base,
    summary: string(data.summary, base.summary), audience: string(data.audience, base.audience), hook, beats, highlights,
    strengths: Array.isArray(data.strengths) ? data.strengths.map(String).filter(Boolean).slice(0, 6) : base.strengths,
    risks: Array.isArray(data.risks) ? data.risks.map(String).filter(Boolean).slice(0, 6) : base.risks,
    opportunities: Array.isArray(data.opportunities) ? data.opportunities.map(String).filter(Boolean).slice(0, 6) : base.opportunities,
    engine: "AI 分析 + 本地时间校验", createdAt: new Date().toISOString(), warning: undefined,
  };
}

export async function analyzeVideo(video: VideoItem): Promise<VideoAnalysis> {
  const base = heuristicAnalysis(video);
  const spokenChars = video.transcript.map((segment) => segment.text).join("").replace(/[^\p{L}\p{N}]/gu, "").length;
  if (spokenChars < Math.max(10, video.duration / 60)) {
    return {
      ...base,
      summary: "未识别到有效口播内容：字幕几乎全为标点或空白，无法拆解结构、钩子与观点。",
      strengths: [],
      risks: ["这段素材的音轨可能是纯背景音乐、环境声，或语音转写失败；请核对原片声音后再判断。"],
      opportunities: ["如原片确有人声，可重新转写或手动校对字幕后重新拆解。"],
      highlights: [],
      warning: "未识别到有效口播内容，已跳过 AI 分析；音轨可能是纯背景音乐、环境声或转写失败。",
    };
  }
  const settings = await getSettings();
  const order = providerOrder(settings.llmProvider, await detectProviders(), Boolean(settings.aiApiKey));
  if (!order.length) {
    return { ...base, warning: "当前没有可用的 AI 通道（所选通道未安装或未配置 API Key），仅完成本地规则初析；请到设置中改用「自动选择」或可用通道。" };
  }
  // 当前模型的上下文上限：优先 AI_CONTEXT_TOKENS，其次从模型服务 /v1/models 探测；未知时按 32768 估算。
  let contextLimit = (await resolveModelContextLimit()) || 32768;
  // 整篇逐字稿超出上下文预算时，自动改走分段拆解 + 汇总。
  let chunked = analysisRequestTokens(video) > contextLimit * 0.75;
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const raw = chunked ? await analyzeLongWithAi(video, contextLimit) : await analyzeWithAi(video);
      return mergeAiAnalysis(raw, base, video);
    } catch (error) {
      lastError = error;
      const message = errorMessage(error);
      const actualLimit = contextLimitFromError(message);
      if (actualLimit && (chunked ? actualLimit < contextLimit : true) && attempt < 2) {
        // 模型报错里给出了真实上下文上限：缩短预算后重试（必要时切到分段拆解）。
        contextLimit = actualLimit;
        chunked = true;
        continue;
      }
      // 模型偶发返回空内容或残缺结构时重试；网络/服务不可达类错误直接降级。
      const malformed = /缺少结构时间轴|没有返回内容|没有返回有效结构段|JSON|Unexpected|Unterminated/.test(message);
      if (!malformed || attempt >= 2) break;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  return { ...base, warning: `AI 分析未完成，已保留规则初析：${errorMessage(lastError)}` };
}

export function analysisContext(video: VideoItem): string {
  return textForModel(video.transcript);
}

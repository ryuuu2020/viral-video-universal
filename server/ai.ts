import { spawn } from "node:child_process";
import { getSettings } from "./settings.ts";
import { cleanJson, formatClock, textForModel } from "./util.ts";
import { DATA_DIR } from "./store.ts";
import { CLI_BINARIES, detectProviders, providerOrder, type ActiveProvider, type CliProvider } from "./providers.ts";
import { callWorkBuddyChat } from "./workbuddy.ts";
import type { BeatKind, ChatMessage, Segment, VideoItem } from "../shared/types.ts";

// 本地大模型推理较慢，默认 120s 可能不够；可用 AI_TIMEOUT_MS 覆盖。
const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 600_000);
// CLI 首次启动要拉起运行时，长视频分析给更宽松的超时。
const CLI_TIMEOUT_MS = Number(process.env.AI_CLI_TIMEOUT_MS || 600_000);

const LOCAL_OLLAMA = /(^|\/\/)(127\.0\.0\.1|localhost):(11434|8001)(\/|$)/;
const LOCAL_SPLASH = /(^|\/\/)(127\.0\.0\.1|localhost):8001(\/|$)/;

function providerParams(base: string): Record<string, unknown> {
  if (LOCAL_OLLAMA.test(base)) return { stream: false, reasoning_effort: "none" };
  return { stream: false };
}

// 记录最近一次成功调用的通道，供脚本/预检标注生成引擎。
let lastUsedProvider: ActiveProvider | null = null;
export function lastProviderUsed(): ActiveProvider | null { return lastUsedProvider; }

function cliInstruction(json: boolean): string {
  return json
    ? "\n\n只输出合法 JSON，不要输出 Markdown 代码块、解释或前后缀；不要调用任何工具，不要读写文件。JSON 字符串内部引用统一用中文引号「」。"
    : "\n\n只输出回答正文，不要调用任何工具，不要读写文件。";
}

function pickText(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item) => pickText(item)).filter(Boolean).join("\n");
  if (typeof value === "object") {
    const row = value as Record<string, unknown>;
    for (const key of ["content", "text", "result", "message"]) {
      if (row[key] !== undefined) {
        const text = pickText(row[key]);
        if (text) return text;
      }
    }
  }
  return "";
}

/** 解析各 CLI 的 JSON / stream-json 输出，兼容字段变化。 */
function extractCliText(provider: CliProvider, stdout: string): string {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const texts: string[] = [];
  for (const line of lines) {
    if (!line.startsWith("{")) continue;
    let event: Record<string, unknown>;
    try { event = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    if (provider === "doubao" && event.type === "result") {
      if (event.is_error === true) throw new Error(pickText(event.result) || String(event.message || "豆包 CLI 返回错误"));
      const text = pickText(event.result) || pickText(event.content);
      if (text) return text;
    }
    if (provider === "kimi") {
      if (event.role === "assistant" && typeof event.content === "string" && event.content.trim()) texts.push(event.content);
      else if (event.type === "assistant" && event.message) {
        const text = pickText(event.message);
        if (text) texts.push(text);
      }
    }
  }
  if (texts.length) return texts.join("\n").trim();
  // 非 JSON 输出回退为纯文本
  return stdout.replace(/^\[[^\]]*\]\s*/gm, "").trim();
}

function runProcess(binary: string, args: string[], input?: string, timeoutMs = CLI_TIMEOUT_MS): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd: DATA_DIR,
      stdio: [input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
      env: process.env,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${binary} 调用超时（${Math.round(timeoutMs / 1000)} 秒）`));
    }, timeoutMs);
    child.stdout!.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr!.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error((stderr || stdout || `${binary} 退出码 ${code}`).slice(-600)));
    });
    if (input !== undefined) {
      child.stdin!.write(input);
      child.stdin!.end();
    }
  });
}

async function callCli(provider: CliProvider, prompt: string, json: boolean): Promise<string> {
  const binary = CLI_BINARIES[provider];
  const clipped = prompt.length > 90_000 ? prompt.slice(0, 90_000) : prompt;
  try {
    let result: { stdout: string; stderr: string };
    if (provider === "doubao") {
      // 豆包从标准输入读取提示词，避免超长提示词触发命令行参数长度限制，也避免等待未关闭的 stdin。
      result = await runProcess(binary, ["-p", "-", "--output-format", "json"], clipped);
    } else if (provider === "kimi") {
      result = await runProcess(binary, ["-p", clipped, "--output-format", "stream-json"]);
    } else {
      result = await runProcess(binary, ["-p", clipped, "--output-format", "json"]);
    }
    const content = extractCliText(provider, result.stdout);
    if (!content) throw new Error(`${binary} 没有返回内容：${(result.stderr || result.stdout).slice(-300)}`);
    return content;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${provider} CLI 调用失败：${message.slice(0, 300)}`);
  }
}

async function callOpenAiCompatible(system: string, user: string, json: boolean, maxTokens?: number, temperature?: number): Promise<string> {
  const settings = await getSettings();
  if (!settings.aiApiKey) throw Object.assign(new Error("尚未配置 API Key"), { status: 409 });
  const base = settings.aiBaseUrl.replace(/\/$/, "");
  const endpoint = /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.aiApiKey}` },
    body: JSON.stringify({
      model: settings.aiModel,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      temperature: temperature ?? (json ? 0.2 : 0.4),
      ...(maxTokens && maxTokens > 0 ? { max_tokens: maxTokens } : {}),
      ...(json && !LOCAL_SPLASH.test(base) ? { response_format: { type: "json_object" } } : {}),
      ...providerParams(base),
    }),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) {
    let message = `模型服务返回 ${response.status}`;
    try {
      const parsed = JSON.parse(body) as { error?: { message?: string }; message?: string };
      message = parsed.error?.message || parsed.message || message;
    } catch { /* retain the status-only error */ }
    throw new Error(message.slice(0, 400));
  }
  const data = JSON.parse(body) as { choices?: { message?: { content?: string } }[] };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("模型没有返回内容");
  return content;
}

export async function completeChat(system: string, user: string, json = false, maxTokens?: number, temperature?: number): Promise<string> {
  const settings = await getSettings();
  const available = await detectProviders();
  const order = providerOrder(settings.llmProvider, available, Boolean(settings.aiApiKey));
  if (!order.length) {
    const label = settings.llmProvider === "api" ? "OpenAI 兼容 API" : "本机 AI CLI";
    throw Object.assign(new Error(`尚未连接可用的 AI 模型（${label} 不可用），请先在设置中配置`), { status: 409 });
  }
  const failures: string[] = [];
  for (const provider of order) {
    try {
      if (provider === "api") {
        const text = await callOpenAiCompatible(system, user, json, maxTokens, temperature);
        lastUsedProvider = provider;
        return text;
      }
      if (provider === "workbuddy") {
        const text = await callWorkBuddyChat(system, `${user}${cliInstruction(json)}`, json, settings.workbuddyModel);
        lastUsedProvider = provider;
        return text;
      }
      const prompt = `${system}\n\n${user}${cliInstruction(json)}`;
      const text = await callCli(provider, prompt, json);
      lastUsedProvider = provider;
      return text;
    } catch (error) {
      failures.push(`${provider}: ${error instanceof Error ? error.message : String(error)}`);
      if (settings.llmProvider !== "auto") break;
    }
  }
  throw new Error(`AI 调用失败：${failures.join("；").slice(0, 600)}`);
}

export async function resolveModelContextLimit(): Promise<number | undefined> {
  const envLimit = Number(process.env.AI_CONTEXT_TOKENS || 0);
  if (Number.isFinite(envLimit) && envLimit >= 1024) return envLimit;
  const settings = await getSettings();
  if (!settings.aiApiKey) return undefined;
  try {
    const base = settings.aiBaseUrl.replace(/\/$/, "");
    const response = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${settings.aiApiKey}` }, signal: AbortSignal.timeout(6000) });
    if (!response.ok) return undefined;
    const data = await response.json() as { data?: Record<string, unknown>[]; models?: Record<string, unknown>[] };
    const rows = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
    const match = rows.find((row) => row.id === settings.aiModel || row.name === settings.aiModel) || rows[0];
    if (!match) return undefined;
    const meta = match.meta && typeof match.meta === "object" ? match.meta as Record<string, unknown> : {};
    const raw = match.context_length ?? match.max_model_len ?? match.context_window ?? match.n_ctx ?? meta.n_ctx;
    const limit = Number(raw);
    return Number.isFinite(limit) && limit >= 1024 ? limit : undefined;
  } catch {
    return undefined;
  }
}

const ANALYSIS_SYSTEM = `你是口播短视频内容研究编辑，不是营销导师。请根据带时间戳的逐字稿拆解短视频。只依据材料，不猜测播放量、完播率或视觉画面，不承诺“必爆款”，区分文本证据与推断。

重点标注三类结构（kind 只用这三类）：
- hook：钩子，视频开头抓住观众、建立观看期待的部分；需要完整钩子句群（通常开头 1–3 句，以句号/问号/叹号分句），因为后面仿写会以句号为节点照搬开头。
- viewpoint：观点，可独立引用、有明确判断/结论/方法/反常识主张的句子或句群，供后面“列观点”直接勾选。
- content：内容，承接钩子、支撑或展开观点的铺垫、案例、论证、故事、步骤、方法细节等主体信息。
其他结构（如铺垫、反转、兑现、行动引导）不要强行贴满；只有原稿有明确证据时才写进 beat.note（自由短语，如“铺垫背景”“反转”“兑现开头”“行动引导”），没有就留空。不要为了凑齐结构硬造反转或价值段。

同时输出：
- hook：钩子类型、原句 quote、起止秒数、强度判断、机制分析。
- highlights：原片的核心观点（不是高光片段大杂烩），优先选取明确可引用的判断句/方法句/反常识句，可独立理解，宁缺毋滥。
- strengths / risks / opportunities 只写研究结论，不写仿写稿。

输出严格 JSON：
{"summary":"100字内","audience":"目标观众及场景","hook":{"type":"钩子类型","quote":"钩子原句（按句号分句保留完整开头）","start":0,"end":3,"strength":"待加强|清晰|突出","analysis":"钩子如何建立期待，缺画面时注明"},"beats":[{"kind":"hook|viewpoint|content","note":"可选：铺垫/反转/兑现/行动等补充判断，没有就空字符串","start":0,"end":3,"title":"不超过14字","summary":"这一段的作用","evidence":"逐字稿原句","technique":"具体技巧"}],"highlights":[{"start":0,"end":12,"title":"观点概括，不超过18字","reason":"为何是可独立引用的核心观点","score":1-99,"tags":["标签"],"text":"观点原话"}],"strengths":["有证据的优点"],"risks":["可能的流失点或适用边界"],"opportunities":["仅供后续研究的方向，不写仿写稿"]}
要求：覆盖整条视频；beats 时间递增且尽量连续；hook 最多 1–2 段且只覆盖开头钩子；viewpoint 必须来自原稿中的明确观点句；content 覆盖其余主体信息；时间必须是文稿内真实秒数；score 是素材研究价值，不是爆款概率；JSON 字符串内部引用统一用中文引号「」，禁止出现未转义的英文双引号。`;

const MAP_SYSTEM = `你是口播短视频内容研究编辑。下面是一条长视频中的一个片段字幕（带 [mm:ss] 时间戳，时间为原视频绝对秒数）。请只基于该片段做结构拆解，供后续汇总整条视频。
重点标注三类（kind 只用这三类）：
- hook：只用于整条视频开头的钩子片段（仅片段范围从 0 秒开始时才可能使用）。
- viewpoint：可独立引用、有明确判断/结论/方法/反常识主张的观点句或句群。
- content：承接、铺垫、案例、论证、步骤等主体内容。
铺垫、反转、兑现、行动引导等不要强行归类；确有明确依据时写到 beat.note，没有就留空。
highlights 只放本片段里可独立引用的核心观点句，宁缺毋滥。

输出严格 JSON：
{"chunkSummary":"本片段内容概要，150字内","beats":[{"kind":"hook|viewpoint|content","note":"可选补充判断，没有就空字符串","start":0,"end":3,"title":"不超过14字","summary":"这一段的作用","evidence":"逐字稿原句","technique":"具体技巧"}],"highlights":[{"start":0,"end":12,"title":"观点概括，不超过18字","reason":"为何是可独立引用的核心观点","score":1-99,"tags":["标签"],"text":"观点原话"}]}
要求：beats 不超过 8 段，时间递增且都在本片段范围内；不要给没有明确依据的片段硬贴反转/兑现；highlights 最多 3 个；所有时间都是原视频的绝对秒数。JSON 字符串内部引用统一用中文引号「」，禁止出现未转义的英文双引号。`;

const REDUCE_SYSTEM = `你是口播短视频内容研究编辑，不是营销导师。下面是一条超长视频的分段概要与结构线索（不含全文）。请基于这些材料输出整条视频的顶层判断，不要输出 beats 和 highlights。
输出严格 JSON：
{"summary":"100字内","audience":"目标观众及场景","hook":{"type":"钩子类型","quote":"开场原句（来自提供的开场字幕，按句号分句保留完整钩子）","start":0,"end":3,"strength":"待加强|清晰|突出","analysis":"钩子如何建立期待，缺画面时注明"},"strengths":["有证据的优点"],"risks":["可能的流失点或适用边界"],"opportunities":["仅供后续研究的方向，不写仿写稿"]}
要求：只依据提供的材料，不猜测播放量、完播率或视觉画面；JSON 字符串内部引用统一用中文引号「」，禁止出现未转义的英文双引号。`;

/** 粗略估算 token：CJK 按 1 字 1 token，其它按 3 字符 1 token（偏保守）。 */
export function estimateTokens(text: string): number {
  let cjk = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) || 0;
    if (code >= 0x2e80 && code <= 0x9fff) cjk++;
  }
  return cjk + Math.ceil((text.length - cjk) / 3);
}

export function analysisRequestTokens(video: VideoItem): number {
  return estimateTokens(`${ANALYSIS_SYSTEM}\n\n标题：${video.title}\n作者：${video.author}\n总时长：${video.duration}秒\n<transcript>\n${textForModel(video.transcript, 2_000_000)}\n</transcript>`);
}

/** 从模型报错里识别上下文上限，例如 "exceeds the available context size (32768 tokens)"。 */
export function contextLimitFromError(message: string): number | undefined {
  const patterns = [
    /context size\s*\((\d+)\s*tokens\)/i,
    /context window:\s*\d+\s*tokens\s*>\s*(\d+)\s*maximum/i,
    /exceeds?[^.]{0,40}maximum input tokens[^.]{0,10}(\d+)/i,
    /maximum context length is\s*(\d+)/i,
    /context_length_exceeded[^\d]{0,30}(\d+)/i,
    /(\d+)\s*maximum input tokens/i,
  ];
  for (const pattern of patterns) {
    const matched = message.match(pattern);
    if (matched) {
      const limit = Number(matched[1]);
      if (Number.isFinite(limit) && limit >= 512) return limit;
    }
  }
  return undefined;
}

export async function analyzeWithAi(video: VideoItem): Promise<unknown> {
  const raw = await completeChat(ANALYSIS_SYSTEM, `标题：${video.title}\n作者：${video.author}\n总时长：${video.duration}秒\n<transcript>\n${textForModel(video.transcript, 2_000_000)}\n</transcript>`, true);
  return cleanJson(raw);
}

interface ChunkResult {
  start: number;
  end: number;
  summary: string;
  beats: Record<string, unknown>[];
  highlights: Record<string, unknown>[];
}

function splitChunks(segments: Segment[], tokenBudget: number): Segment[][] {
  const chunks: Segment[][] = [];
  let current: Segment[] = [];
  let tokens = 0;
  const flush = () => {
    if (current.length) {
      chunks.push(current);
      current = [];
      tokens = 0;
    }
  };
  for (const segment of segments) {
    const lineTokens = estimateTokens(`[00:00] ${segment.text}`) + 1;
    if (current.length && tokens + lineTokens > tokenBudget) flush();
    current.push(segment);
    tokens += lineTokens;
  }
  flush();
  return chunks;
}

async function callModelJson(system: string, user: string, maxTokens: number, retries = 1): Promise<Record<string, unknown>> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const raw = await completeChat(system, user, true, maxTokens);
      const data = cleanJson(raw);
      if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
      throw new Error("模型返回的不是 JSON 对象");
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (/context/i.test(message) || attempt === retries) throw error;
    }
  }
  throw lastError;
}

function clampNumber(value: unknown, min: number, max: number): number | undefined {
  const number = Number(value);
  if (!Number.isFinite(number)) return undefined;
  return Math.max(min, Math.min(max, number));
}

/** 分段解析结果的时间必须落在该片段内（允许少量误差），越界就夹回片段范围。 */
function normalizeChunkRows(result: ChunkResult, duration: number): ChunkResult {
  const kinds = new Set(["hook", "viewpoint", "content", "setup", "value", "turn", "payoff", "cta"]);
  const low = Math.max(0, result.start - 3);
  const high = Math.min(duration, result.end + 3);
  const beats: Record<string, unknown>[] = [];
  for (const row of result.beats.slice(0, 10)) {
    if (!row || typeof row !== "object") continue;
    const start = clampNumber(row.start, low, high);
    const end = clampNumber(row.end, low, high);
    if (start === undefined || end === undefined || end <= start) continue;
    beats.push({
      ...row,
      kind: typeof row.kind === "string" && kinds.has(row.kind) ? row.kind : "content",
      start, end,
    });
  }
  beats.sort((a, b) => Number(a.start) - Number(b.start));
  const highlights: Record<string, unknown>[] = [];
  for (const row of result.highlights.slice(0, 4)) {
    if (!row || typeof row !== "object") continue;
    const start = clampNumber(row.start, low, high);
    const end = clampNumber(row.end, low, high);
    if (start === undefined || end === undefined || end <= start) continue;
    highlights.push({ ...row, start, end });
  }
  return { ...result, beats, highlights };
}

function thinBeats<T extends { start: number }>(rows: T[], max: number): T[] {
  if (rows.length <= max) return rows;
  const sorted = [...rows].sort((a, b) => a.start - b.start);
  const picked: T[] = [];
  const step = (sorted.length - 1) / (max - 1);
  for (let index = 0; index < max; index++) picked.push(sorted[Math.round(index * step)]);
  return [...new Map(picked.map((row) => [row.start, row])).values()].sort((a, b) => a.start - b.start);
}

/**
 * 超长逐字稿（整篇超出模型上下文）的分段拆解：
 * 1) 按上下文预算把字幕切片，逐段抽取结构段与高光；
 * 2) 用分段概要与结构线索让模型给出整条视频的顶层判断；
 * 3) 合并全部时间轴结果，交给 analyzeVideo 统一校验。
 */
export async function analyzeLongWithAi(video: VideoItem, contextLimit: number): Promise<unknown> {
  // 输入预算不超过上下文的一半，给 JSON 输出留足空间（小上下文模型如 8K 尤其重要）。
  const tokenBudget = Math.max(1200, Math.floor(contextLimit * 0.48));
  const chunks = splitChunks(video.transcript, tokenBudget);
  if (!chunks.length) throw new Error("需要先有字幕才能分析");
  const results: ChunkResult[] = [];
  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index];
    const start = chunk[0].start;
    const end = chunk[chunk.length - 1].end;
    const user = `标题：${video.title}\n作者：${video.author}\n总时长：${video.duration}秒\n片段：${index + 1}/${chunks.length}，范围 ${Math.round(start)}–${Math.round(end)} 秒（${formatClock(start)}–${formatClock(end)}）\n<transcript>\n${textForModel(chunk, 2_000_000)}\n</transcript>`;
    const data = await callModelJson(MAP_SYSTEM, user, 2000);
    results.push(normalizeChunkRows({
      start, end,
      summary: typeof data.chunkSummary === "string" ? data.chunkSummary.trim() : "",
      beats: Array.isArray(data.beats) ? data.beats.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object")) : [],
      highlights: Array.isArray(data.highlights) ? data.highlights.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object")) : [],
    }, video.duration));
  }
  type TimedRow = Record<string, unknown> & { start: number; end: number };
  const mergedBeats = thinBeats<TimedRow>(
    results.flatMap((result) => result.beats.map((beat) => ({ ...beat, start: Number(beat.start), end: Number(beat.end) }) as TimedRow)),
    24,
  );
  const candidates: TimedRow[] = results.flatMap((result) => result.highlights.map((highlight) => ({ ...highlight, start: Number(highlight.start), end: Number(highlight.end) }) as TimedRow));
  const keptHighlights: TimedRow[] = [];
  for (const candidate of candidates.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))) {
    if (keptHighlights.some((item) => Math.max(item.start, candidate.start) < Math.min(item.end, candidate.end))) continue;
    keptHighlights.push(candidate);
    if (keptHighlights.length >= 6) break;
  }
  keptHighlights.sort((a, b) => a.start - b.start);

  const opening = textForModel(video.transcript.slice(0, 12).filter((segment) => segment.start < 6), 4000);
  const digest = [
    `标题：${video.title}`, `作者：${video.author}`, `总时长：${Math.round(video.duration)}秒`,
    `开场字幕：\n${opening}`,
    "各片段概要：",
    ...results.map((result, index) => `片段 ${index + 1}（${formatClock(result.start)}–${formatClock(result.end)}）：${result.summary || "（无概要）"}`),
    "结构线索：",
    ...mergedBeats.slice(0, 24).map((beat) => `[${formatClock(Number(beat.start))}]（${String(beat.kind || "content")}${beat.note ? `/${String(beat.note)}` : ""}）${String(beat.title || "")}：${String(beat.summary || "")}`),
  ].join("\n");

  let top: Record<string, unknown> = {};
  try {
    top = await callModelJson(REDUCE_SYSTEM, digest, 1200);
  } catch { /* 顶层汇总失败时退回本地规则概要，仍保留分段 AI 结构 */ }

  return {
    ...top,
    beats: mergedBeats,
    highlights: keptHighlights,
    summary: typeof top.summary === "string" && top.summary.trim() ? top.summary : undefined,
    audience: typeof top.audience === "string" && top.audience.trim() ? top.audience : undefined,
    hook: top.hook && typeof top.hook === "object" ? top.hook : undefined,
    strengths: Array.isArray(top.strengths) ? top.strengths : undefined,
    risks: Array.isArray(top.risks) ? top.risks : undefined,
    opportunities: Array.isArray(top.opportunities) ? top.opportunities : undefined,
  };
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  model?: string;
  reply?: string;
  contextLimit?: number;
  error?: string;
}

/** 用当前设置（或表单里的 API 值）做一次最小对话，验证 AI 通道是否可用。 */
export async function testAiConnection(input: { aiBaseUrl?: string; aiModel?: string; aiApiKey?: string } = {}): Promise<ConnectionTestResult> {
  const saved = await getSettings();
  const started = Date.now();
  const hasFormApi = Boolean(input.aiApiKey?.trim() || input.aiBaseUrl?.trim());
  if (!hasFormApi) {
    try {
      const reply = await completeChat("你是连接测试助手。", "只回复两个字：OK");
      return { ok: true, latencyMs: Date.now() - started, model: saved.llmProvider === "auto" ? "自动选择" : saved.llmProvider, reply: reply.trim().slice(0, 40) };
    } catch (error) {
      return { ok: false, latencyMs: Date.now() - started, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) };
    }
  }
  const baseUrl = (input.aiBaseUrl?.trim() || saved.aiBaseUrl).replace(/\/$/, "");
  const model = input.aiModel?.trim() || saved.aiModel;
  const apiKey = input.aiApiKey?.trim() || saved.aiApiKey;
  if (!apiKey) return { ok: false, latencyMs: 0, error: "请先填写 API Key" };
  try {
    const endpoint = /\/chat\/completions$/.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: "你是连接测试助手。" }, { role: "user", content: "只回复两个字：OK" }],
        temperature: 0,
        max_tokens: 32,
        ...providerParams(baseUrl),
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      let message = `模型服务返回 ${response.status}`;
      try {
        const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
        message = (typeof parsed.error === "string" ? parsed.error : parsed.error?.message) || parsed.message || message;
      } catch { /* keep status message */ }
      return { ok: false, latencyMs, error: message.slice(0, 300) };
    }
    const data = JSON.parse(text) as { model?: string; choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) return { ok: false, latencyMs, error: "模型已响应但没有返回内容" };
    return { ok: true, latencyMs, model: data.model || model, reply: content.slice(0, 40) };
  } catch (error) {
    const latencyMs = Date.now() - started;
    return { ok: false, latencyMs, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) };
  }
}

export async function askVideo(video: VideoItem, history: ChatMessage[], question: string): Promise<string> {
  const comments = video.comments.slice(0, 80).map((comment) => `- [${comment.type}] ${comment.text}`).join("\n");
  const system = `你是这条短视频的精读助手。先给结论，再给依据；只根据完整逐字稿和真实评论回答，材料不足就明确说“素材里没有提到”，常识补充必须标注。引用观点必须附 [mm:ss] 时间戳，引用评论需注明“评论”。不要杜撰平台数据，不做仿写。`;
  const prior = history.slice(-8).map((message) => `${message.role === "user" ? "用户" : "助手"}：${message.content}`).join("\n");
  return completeChat(system, `标题：${video.title}\n<transcript>\n${textForModel(video.transcript)}\n</transcript>\n<comments>\n${comments || "无评论"}\n</comments>\n\n${prior}\n用户：${question}`);
}

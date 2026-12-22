import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LocalReviewRule } from "../shared/types.ts";
import { DATA_DIR } from "./store.ts";

const FILE = path.join(DATA_DIR, "review-rules.json");

export const DEFAULT_REVIEW_RULES: LocalReviewRule[] = [
  {
    id: "contact", title: "联系方式或外链", pattern: "微信|加\\s*[vV]|手机号|联系电话|二维码|https?://|QQ|邮箱", status: "risk", enabled: true,
    detail: "正文出现联系方式、二维码或完整链接，可能触发平台的导流与广告识别。",
    suggestion: "删除具体联系方式，需要转化时改用目标平台当前允许的官方入口。",
  },
  {
    id: "promise", title: "无法证明的承诺", pattern: "包过|包涨|稳拿|保证|100%|必涨|必赚|全网第一|最有效|永久有效|百分百", status: "risk", enabled: true,
    detail: "绝对化结果或排名需要可验证证据，不能只靠措辞保证。",
    suggestion: "删除承诺，或补充真实主体、适用条件、时间和证据来源。",
  },
  {
    id: "health", title: "健康功效需核实", pattern: "治愈|根治|抗癌|降三高|排毒|永久减肥|无副作用", status: "risk", enabled: true,
    detail: "健康功效与产品类别、资质和证明直接相关，不能只靠个人体验保留。",
    suggestion: "先核实产品类别、主体资质和获准表述，再决定删除或补证。",
  },
  {
    id: "cliche", title: "书面套话", pattern: "众所周知|毋庸置疑|综上所述|值得注意的是", status: "improve", enabled: true,
    detail: "这类套话会削弱口播的自然感，本身不提供新信息。",
    suggestion: "删除套话，直接说结论或具体动作。",
  },
  {
    id: "placeholder", title: "需要真实材料", pattern: "【请补充[^】]+】", status: "improve", enabled: true,
    detail: "这一段保留了事实占位符，发布前必须由创作者补齐或删除。",
    suggestion: "补充真实经历、数据或证据；没有材料就删除对应表述。",
  },
];

let cached: LocalReviewRule[] | null = null;

function normalizeRule(input: Partial<LocalReviewRule>, index: number): LocalReviewRule {
  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : `rule-${Date.now()}-${index}`;
  const title = String(input.title || "").trim();
  const pattern = String(input.pattern || "").trim();
  if (!title) throw Object.assign(new Error(`第 ${index + 1} 条规则缺少问题名称`), { status: 400 });
  if (!pattern) throw Object.assign(new Error(`「${title}」缺少匹配规则`), { status: 400 });
  try { new RegExp(pattern); } catch (error) {
    throw Object.assign(new Error(`「${title}」的正则表达式无效：${error instanceof Error ? error.message : String(error)}`), { status: 400 });
  }
  return {
    id,
    title,
    pattern,
    status: input.status === "improve" ? "improve" : "risk",
    detail: String(input.detail || "").trim(),
    suggestion: String(input.suggestion || "").trim(),
    enabled: input.enabled !== false,
  };
}

export async function getReviewRules(): Promise<LocalReviewRule[]> {
  if (cached) return cached;
  try {
    const saved = JSON.parse(await readFile(FILE, "utf8")) as unknown;
    const list = Array.isArray(saved) ? saved : (saved as { rules?: unknown })?.rules;
    if (Array.isArray(list) && list.length) {
      cached = list.map((row, index) => normalizeRule(row as Partial<LocalReviewRule>, index));
      return cached;
    }
  } catch { /* 未保存过时使用默认规则 */ }
  cached = DEFAULT_REVIEW_RULES.map((rule) => ({ ...rule }));
  return cached;
}

export async function updateReviewRules(input: unknown): Promise<LocalReviewRule[]> {
  if (!Array.isArray(input)) throw Object.assign(new Error("规则列表格式不正确"), { status: 400 });
  const rules = input.map((row, index) => normalizeRule((row || {}) as Partial<LocalReviewRule>, index));
  // 同一份正则只保留第一条，避免重复命中。
  const seen = new Set<string>();
  const unique = rules.filter((rule) => { if (seen.has(rule.pattern)) return false; seen.add(rule.pattern); return true; });
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FILE, JSON.stringify(unique, null, 2), { mode: 0o600 });
  await chmod(FILE, 0o600);
  cached = unique;
  return unique;
}

export async function resetReviewRules(): Promise<LocalReviewRule[]> {
  return updateReviewRules(DEFAULT_REVIEW_RULES);
}

/** 按规则列表扫描一段文字，返回命中的规则（供本地预检使用）。 */
export function matchReviewRules(text: string, rules: LocalReviewRule[]): LocalReviewRule[] {
  const hits: LocalReviewRule[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    try {
      if (new RegExp(rule.pattern).test(text)) hits.push(rule);
    } catch { /* 非法正则在保存时已经拦截 */ }
  }
  return hits;
}
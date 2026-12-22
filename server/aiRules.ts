import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "./store.ts";
import { DEFAULT_WRITING_TEMPLATE_ID, WRITING_TEMPLATES } from "../shared/writingTemplates.ts";

const SUGGEST_VIEWPOINTS_PROMPT = "你是短视频选题策划编辑。围绕给定的视频话题，寻找并列出同话题下观众或同行可能会出现的常见观点、立场或疑问，供仿写时补充视角。要求：口语化、每条一句完整判断，不超过30字，必须包含具体的话题信息或判断；与原片及已有观点角度不同，不重复；不做事实承诺、不编造数据；数量3到4条。禁止输出“我有自己的观点”“我认为我有想法”“我的观点是”这类没有信息量的元表述或空话。只输出 JSON：{\"viewpoints\":[\"观点1\",\"观点2\",\"观点3\"]}";

export interface AiRules { suggestViewpointsPrompt: string; rewriteViewpointPrompt: string }

export const DEFAULT_AI_RULES: AiRules = {
  suggestViewpointsPrompt: SUGGEST_VIEWPOINTS_PROMPT,
  rewriteViewpointPrompt: WRITING_TEMPLATES.find((item) => item.id === DEFAULT_WRITING_TEMPLATE_ID)!.prompt,
};

const FILE = path.join(DATA_DIR, "ai-rules.json");

let cached: AiRules | null = null;

function normalize(input: Partial<AiRules> | undefined, fallback: AiRules): AiRules {
  const suggest = typeof input?.suggestViewpointsPrompt === "string" && input.suggestViewpointsPrompt.trim() ? input.suggestViewpointsPrompt.trim() : fallback.suggestViewpointsPrompt;
  const rewrite = typeof input?.rewriteViewpointPrompt === "string" && input.rewriteViewpointPrompt.trim() ? input.rewriteViewpointPrompt.trim() : fallback.rewriteViewpointPrompt;
  return { suggestViewpointsPrompt: suggest, rewriteViewpointPrompt: rewrite };
}

export async function getAiRules(): Promise<AiRules> {
  if (cached) return cached;
  try {
    const saved = JSON.parse(await readFile(FILE, "utf8")) as Partial<AiRules>;
    cached = normalize(saved, DEFAULT_AI_RULES);
    return cached;
  } catch { /* 未保存过时使用默认规则 */ }
  cached = { ...DEFAULT_AI_RULES };
  return cached;
}

export async function updateAiRules(input: Partial<AiRules> | undefined): Promise<AiRules> {
  const current = await getAiRules();
  const next = normalize(input, current);
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
  await chmod(FILE, 0o600);
  cached = next;
  return next;
}

export async function resetAiRules(): Promise<AiRules> {
  return updateAiRules(DEFAULT_AI_RULES);
}

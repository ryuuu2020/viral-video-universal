import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "./store.ts";
import type { LlmProvider, PublicSettings } from "../shared/types.ts";
import { commandExists } from "./util.ts";
import { detectProviders, providerOrder } from "./providers.ts";

interface StoredSettings {
  aiBaseUrl: string;
  aiModel: string;
  aiApiKey?: string;
  llmProvider: LlmProvider;
  workbuddyModel?: string;
  /** 可选：腾讯元宝网页版登录 Cookie，用于视频号视频流解析 */
  yuanbaoCookie?: string;
}

const FILE = path.join(DATA_DIR, "private-settings.json");
let cached: StoredSettings | null = null;
const VALID_PROVIDERS: LlmProvider[] = ["auto", "doubao", "kimi", "workbuddy", "api"];

function normalizeProvider(value: unknown): LlmProvider {
  return typeof value === "string" && (VALID_PROVIDERS as string[]).includes(value) ? value as LlmProvider : "auto";
}

export async function getSettings(): Promise<StoredSettings> {
  if (cached) return cached;
  let saved: Partial<StoredSettings> = {};
  try { saved = JSON.parse(await readFile(FILE, "utf8")) as Partial<StoredSettings>; } catch { /* use environment */ }
  cached = {
    aiBaseUrl: saved.aiBaseUrl || process.env.AI_BASE_URL || "https://ark.cn-beijing.volces.com/api/v3",
    aiModel: saved.aiModel || process.env.AI_MODEL || "doubao-seed-1-6-250615",
    aiApiKey: saved.aiApiKey || process.env.AI_API_KEY || process.env.OPENAI_API_KEY,
    llmProvider: normalizeProvider(saved.llmProvider || process.env.LLM_PROVIDER),
    workbuddyModel: saved.workbuddyModel || process.env.WORKBUDDY_MODEL || "",
    yuanbaoCookie: saved.yuanbaoCookie || process.env.VIRAL_YUANBAO_COOKIE || process.env.YUANBAO_COOKIE,
  };
  return cached;
}

export async function publicSettings(): Promise<PublicSettings> {
  const settings = await getSettings();
  const available = await detectProviders();
  const hasKey = Boolean(settings.aiApiKey);
  const order = providerOrder(settings.llmProvider, available, hasKey);
  return {
    aiBaseUrl: settings.aiBaseUrl,
    aiModel: settings.aiModel,
    aiConfigured: order.length > 0,
    apiKeyConfigured: hasKey,
    llmProvider: settings.llmProvider,
    workbuddyModel: settings.workbuddyModel || "",
    localAsrAvailable: await commandExists("coli"),
    yuanbaoConfigured: Boolean(settings.yuanbaoCookie?.trim()),
  };
}

export async function updateSettings(input: Record<string, unknown>): Promise<PublicSettings> {
  const current = await getSettings();
  const next: StoredSettings = {
    ...current,
    aiBaseUrl: typeof input.aiBaseUrl === "string" && input.aiBaseUrl.trim() ? input.aiBaseUrl.trim().replace(/\/$/, "") : current.aiBaseUrl,
    aiModel: typeof input.aiModel === "string" && input.aiModel.trim() ? input.aiModel.trim() : current.aiModel,
    llmProvider: input.llmProvider !== undefined ? normalizeProvider(input.llmProvider) : current.llmProvider,
    workbuddyModel: typeof input.workbuddyModel === "string" ? input.workbuddyModel.trim() : current.workbuddyModel,
  };
  if (typeof input.aiApiKey === "string" && input.aiApiKey.trim()) next.aiApiKey = input.aiApiKey.trim();
  if (input.clearAiKey === true) delete next.aiApiKey;
  if (typeof input.yuanbaoCookie === "string" && input.yuanbaoCookie.trim()) next.yuanbaoCookie = input.yuanbaoCookie.trim();
  if (input.clearYuanbao === true) delete next.yuanbaoCookie;
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
  await chmod(FILE, 0o600);
  cached = next;
  return publicSettings();
}

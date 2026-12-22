import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "./store.ts";
import { DEFAULT_WRITING_TEMPLATE_ID } from "../shared/writingTemplates.ts";

export interface WritingSettings { tone: string; audience: string; targetChars: number; templateId: string }

const FILE = path.join(DATA_DIR, "writing-settings.json");

export const DEFAULT_WRITING_SETTINGS: WritingSettings = {
  tone: "自然口语、直接、有具体信息",
  audience: "与原片相同的目标观众",
  targetChars: 700,
  templateId: DEFAULT_WRITING_TEMPLATE_ID,
};

let cached: WritingSettings | null = null;

function normalize(input: Partial<WritingSettings> | undefined, fallback: WritingSettings): WritingSettings {
  const tone = typeof input?.tone === "string" && input.tone.trim() ? input.tone.trim().slice(0, 200) : fallback.tone;
  const audience = typeof input?.audience === "string" && input.audience.trim() ? input.audience.trim().slice(0, 200) : fallback.audience;
  const chars = Number(input?.targetChars);
  const targetChars = Number.isFinite(chars) && chars > 0 ? Math.round(Math.max(200, Math.min(2000, chars))) : fallback.targetChars;
  const templateId = typeof input?.templateId === "string" && input.templateId.trim() ? input.templateId.trim().slice(0, 40) : fallback.templateId;
  return { tone, audience, targetChars, templateId };
}

export async function getWritingSettings(): Promise<WritingSettings> {
  if (cached) return cached;
  try {
    const saved = JSON.parse(await readFile(FILE, "utf8")) as Partial<WritingSettings>;
    cached = normalize(saved, DEFAULT_WRITING_SETTINGS);
    return cached;
  } catch { /* 未保存过时使用默认设置 */ }
  cached = { ...DEFAULT_WRITING_SETTINGS };
  return cached;
}

export async function updateWritingSettings(input: Partial<WritingSettings> | undefined): Promise<WritingSettings> {
  const current = await getWritingSettings();
  const next = normalize(input, current);
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
  await chmod(FILE, 0o600);
  cached = next;
  return next;
}

export async function resetWritingSettings(): Promise<WritingSettings> {
  return updateWritingSettings(DEFAULT_WRITING_SETTINGS);
}

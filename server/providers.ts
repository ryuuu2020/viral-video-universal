import type { LlmProvider, ProviderAvailability } from "../shared/types.ts";
import { commandExists } from "./util.ts";
import { isWorkBuddyAvailable } from "./workbuddy.ts";

export const CLI_BINARIES = {
  doubao: "doubao",
  kimi: "kimi",
} as const;

export type CliProvider = keyof typeof CLI_BINARIES;
export type ActiveProvider = CliProvider | "workbuddy" | "api";

/** 探测本机已安装的命令行 AI 客户端，以及已登录的 WorkBuddy 桌面端（不校验登录是否过期，实际调用失败时由 auto 模式继续降级）。 */
export async function detectProviders(): Promise<ProviderAvailability> {
  const [doubao, kimi] = await Promise.all([
    commandExists(CLI_BINARIES.doubao),
    commandExists(CLI_BINARIES.kimi),
  ]);
  return { doubao, kimi, workbuddy: isWorkBuddyAvailable() };
}

/** 按偏好给出可用通道的尝试顺序。auto 优先复用已登录的本机 CLI，其次 WorkBuddy 桌面端，最后 API Key。 */
export function providerOrder(preference: LlmProvider, available: ProviderAvailability, hasApiKey: boolean): ActiveProvider[] {
  if (preference === "api") return hasApiKey ? ["api"] : [];
  if (preference !== "auto") return available[preference] ? [preference] : [];
  const order: ActiveProvider[] = [];
  if (available.doubao) order.push("doubao");
  if (available.kimi) order.push("kimi");
  if (available.workbuddy) order.push("workbuddy");
  if (hasApiKey) order.push("api");
  return order;
}

export const PROVIDER_LABELS: Record<LlmProvider, string> = {
  auto: "自动选择（推荐）",
  doubao: "豆包 CLI",
  kimi: "Kimi CLI",
  workbuddy: "WorkBuddy 桌面端（本机免配置）",
  api: "OpenAI 兼容 API",
};

export function activeProviderLabel(provider: ActiveProvider): string {
  if (provider === "api") return "API Key";
  return PROVIDER_LABELS[provider];
}

/** 生成记录引擎字段时使用的通道名称。 */
export function engineLabel(provider: ActiveProvider | null | undefined, settings: { aiApiKey?: string; aiModel?: string; workbuddyModel?: string }): string {
  if (!provider) return settings.aiApiKey ? settings.aiModel || "API 模型" : "本机 AI CLI";
  if (provider === "api") return settings.aiModel || "API 模型";
  if (provider === "workbuddy") return settings.workbuddyModel || "WorkBuddy 模型";
  return activeProviderLabel(provider);
}

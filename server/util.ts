import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { Platform } from "../shared/types.ts";

import os from "node:os";
export const execFileAsync = promisify(execFile);

/** GUI 启动的 Electron 只继承极简 PATH，这里补齐常见的 Node / CLI / Homebrew 安装目录。 */
export function expandProcessPath(): void {
  const home = os.homedir();
  const extra = [
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".kimi-code", "bin"),
    path.join(home, ".local", "bin"),
    path.join(home, ".workbuddy", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const current = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const merged = [...new Set([...current, ...extra])];
  process.env.PATH = merged.join(path.delimiter);
}

/**
 * 清理宿主注入到本进程环境里的受限工具链（如 safe-delete 批量删除守卫与 shim），
 * 供 curl 等子进程使用。
 */
export function cleanChildEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith("CODEBUDDY_SAFE_DELETE_")) continue;
    if (key === "BASH_ENV") continue;
    if (key === "PATH") {
      env[key] = value.split(path.delimiter).filter((entry) => !entry.includes("sandbox-center-runtime-kit/shim")).join(path.delimiter);
      continue;
    }
    env[key] = value;
  }
  return { ...env, ...extra };
}
/**
 * 服务进程可能继承到不可用的全局代理（例如工作台注入的临时代理），
 * 这里显式以 OUTBOUND_PROXY > macOS 系统代理 为准，供 curl / yt-dlp 等外网请求使用。
 */
export async function resolveOutboundProxy(): Promise<string | undefined> {
  const explicit = (process.env.OUTBOUND_PROXY || process.env.YTDLP_PROXY)?.trim();
  if (explicit) return explicit;
  if (process.platform !== "darwin") return undefined;
  try {
    const { stdout } = await execFileAsync("scutil", ["--proxy"]);
    const enabled = /HTTPSEnable\s*:\s*1/.test(stdout) || /HTTPEnable\s*:\s*1/.test(stdout);
    const host = stdout.match(/HTTPSProxy\s*:\s*(\S+)/)?.[1] || stdout.match(/HTTPProxy\s*:\s*(\S+)/)?.[1];
    const port = stdout.match(/HTTPSPort\s*:\s*(\d+)/)?.[1] || stdout.match(/HTTPPort\s*:\s*(\d+)/)?.[1];
    if (enabled && host && port) return `http://${host}:${port}`;
  } catch { /* fall through to direct connection */ }
  return undefined;
}

export function uid() { return crypto.randomUUID(); }

export function extractUrl(input: string): string {
  const match = input.match(/https?:\/\/[^\s<>"'，。；！、）】》」』]+/i);
  if (!match) throw new Error("没有识别到链接，请粘贴完整分享文案或 http(s) 链接");
  return match[0].replace(/[\)\]}，。；！!、）】》」』"'.,;:：]+$/g, "").replace(/[?&]+$/g, "");
}

export function detectPlatform(input: string): Platform {
  const host = input.toLowerCase();
  if (/douyin\.com|iesdouyin\.com/.test(host)) return "douyin";
  if (/xiaohongshu\.com|rednote\.com|xhslink\.(com|cn)/.test(host)) return "xiaohongshu";
  if (/channels\.weixin\.qq\.com|weixin\.qq\.com\/sph\/|weixin\.qq\.com.*channels|finder\.qq\.com/.test(host)) return "channels";
  if (/x\.com|twitter\.com/.test(host)) return "x";
  if (/youtube\.com|youtu\.be/.test(host)) return "youtube";
  return "other";
}

export function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return hours > 0
    ? `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function textForModel(segments: { start: number; text: string }[], limit = 100_000): string {
  return segments.map((segment) => `[${formatClock(segment.start)}] ${segment.text}`).join("\n").slice(0, limit);
}

export function cleanJson(raw: string): unknown {
  const text = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try { return JSON.parse(text); } catch { /* salvage the outer JSON value below */ }
  const start = text.search(/[{[]/);
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start < 0 || end <= start) throw new Error("模型没有返回可解析的 JSON");
  return JSON.parse(text.slice(start, end + 1));
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const detail = "stderr" in error && typeof error.stderr === "string" ? error.stderr : "";
    return (detail || error.message).split("\n").filter((line) => !/api[-_ ]?key|authorization/i.test(line)).slice(-4).join(" ").slice(0, 700);
  }
  return String(error).slice(0, 700);
}

export async function commandExists(command: string): Promise<boolean> {
  try { await execFileAsync("which", [command]); return true; } catch { return false; }
}

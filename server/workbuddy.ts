import { spawn } from "node:child_process";
import { createDecipheriv, createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * WorkBuddy 桌面端模型服务复用：
 * 1. 用 WorkBuddy 自带的 Electron 二进制以 Node 模式读取构建密钥（workbuddyStorage.loggerGet）
 * 2. 用该密钥离线解密 ~/.workbuddy/auth/workbuddy-desktop.info 中的登录令牌（AES-256-GCM）
 * 3. 直接调用 WorkBuddy 账号的模型接口（copilot.tencent.com/v2/chat/completions）
 * 不修改、不覆盖 WorkBuddy 的登录态；token 过期时由桌面端自己刷新。
 */

// 本地大模型接口：WorkBuddy 只接受流式。
const CHAT_URL = "https://copilot.tencent.com/v2/chat/completions";
export const DEFAULT_WORKBUDDY_MODEL = "deepseek-v4.1-flash";
const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 600_000);

const APP_CANDIDATES = [
  process.env.WORKBUDDY_APP_PATH,
  "/Applications/WorkBuddy.app",
  path.join(os.homedir(), "Applications", "WorkBuddy.app"),
].filter((item): item is string => Boolean(item));

const AUTH_FILE = path.join(os.homedir(), ".workbuddy", "auth", "workbuddy-desktop.info");

function electronBinary(): string | null {
  for (const app of APP_CANDIDATES) {
    for (const relative of ["Contents/MacOS/Electron", "Contents/MacOS/WorkBuddy"]) {
      const candidate = path.join(app, relative);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/** 本机是否安装了已登录的 WorkBuddy 桌面端（不校验令牌是否过期，调用失败时 auto 会降级）。 */
export function isWorkBuddyAvailable(): boolean {
  try {
    return Boolean(electronBinary()) && existsSync(AUTH_FILE);
  } catch {
    return false;
  }
}

let cachedProtectorKey: Buffer | null = null;

function getBuildKeyRaw(): Promise<string> {
  const binary = electronBinary();
  if (!binary) return Promise.reject(new Error("未检测到 WorkBuddy 桌面端（/Applications/WorkBuddy.app）"));
  return new Promise((resolve, reject) => {
    const child = spawn(
      binary,
      ["-e", "process.stdout.write(process._linkedBinding('electron_browser_workbuddy_storage').loggerGet())"],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", ELECTRON_NO_ATTACH_CONSOLE: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("读取 WorkBuddy 构建密钥超时"));
    }, 15_000);
    child.stdout!.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr!.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && stdout.trim()) resolve(stdout);
      else reject(new Error(`读取 WorkBuddy 构建密钥失败（退出码 ${code}）：${stderr.slice(-200)}`));
    });
  });
}

async function getProtectorKey(forceRefresh = false): Promise<{ key: Buffer; keyId: string }> {
  if (!cachedProtectorKey || forceRefresh) {
    const raw = await getBuildKeyRaw();
    let payload: { atRestSecretKey?: string };
    try {
      payload = JSON.parse(raw) as { atRestSecretKey?: string };
    } catch {
      throw new Error("WorkBuddy 构建密钥格式无法识别，请更新 WorkBuddy 桌面端后重试");
    }
    if (typeof payload.atRestSecretKey !== "string" || payload.atRestSecretKey.length !== 44) {
      throw new Error("WorkBuddy 构建密钥缺少 atRestSecretKey");
    }
    // 与 WorkBuddy 内部一致：对 base64 字符串本身做 SHA-256 得到 32 字节密钥
    cachedProtectorKey = createHash("sha256").update(payload.atRestSecretKey, "utf8").digest();
  }
  const keyId = createHash("sha256").update(cachedProtectorKey).digest("hex").slice(0, 16);
  return { key: cachedProtectorKey, keyId };
}

function lengthPrefixed(value: string): Buffer {
  const body = Buffer.from(value, "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32BE(body.length);
  return Buffer.concat([header, body]);
}

/** 还原 WorkBuddy 的 AAD 构造（WB-AAD\0 + 版本 + 格式魔数 + 方案 + suite + keyId + 分帧 + 可选序列/结束标记）。 */
function buildAad(keyId: string, magic: string, framingCode: number): Buffer {
  const suite = Buffer.alloc(4);
  suite.writeUInt32BE(1);
  return Buffer.concat([
    Buffer.from("WB-AAD\0", "ascii"),
    Buffer.from([1]),
    lengthPrefixed(magic),
    lengthPrefixed("sym-v1"),
    suite,
    lengthPrefixed(keyId),
    Buffer.from([framingCode]),
    Buffer.from([0]),
    Buffer.from([0]),
  ]);
}

/** 解密字段级信封（WBEV1）。 */
function openFieldEnvelope(protectorKey: Buffer, envelopeBase64: string): string {
  let envelope: { suite?: number; keyId?: string; nonce?: string; authTag?: string; ciphertext?: string };
  try {
    envelope = JSON.parse(Buffer.from(envelopeBase64, "base64").toString("utf8")) as typeof envelope;
  } catch {
    throw new Error("WorkBuddy 登录态字段不是有效的加密信封");
  }
  if (envelope.suite !== 1 || !envelope.keyId || !envelope.nonce || !envelope.authTag || typeof envelope.ciphertext !== "string") {
    throw new Error("WorkBuddy 登录态信封版本不受支持");
  }
  const decipher = createDecipheriv("aes-256-gcm", protectorKey, Buffer.from(envelope.nonce, "base64"), { authTagLength: 16 });
  decipher.setAAD(buildAad(envelope.keyId, "WBEV1", 2));
  decipher.setAuthTag(Buffer.from(envelope.authTag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, "base64")), decipher.final()]).toString("utf8");
}

function envelopeOf(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const record = value as { envelope?: unknown; $wbEncrypted?: unknown };
    if (typeof record.envelope === "string") return record.envelope;
  }
  return null;
}

export interface WorkBuddySession {
  accessToken: string;
  expiresAt?: number;
  uid?: string;
}

/** 读取并解密当前 WorkBuddy 桌面端登录态（只读，不改动原始文件）。 */
export async function readWorkBuddySession(): Promise<WorkBuddySession> {
  if (!existsSync(AUTH_FILE)) {
    throw new Error("未找到 WorkBuddy 登录态，请先打开并登录 WorkBuddy 桌面端");
  }
  let info: {
    account?: { uid?: string };
    auth?: { accessToken?: unknown; expiresAt?: number };
  };
  try {
    info = JSON.parse(await readFile(AUTH_FILE, "utf8")) as typeof info;
  } catch {
    throw new Error("WorkBuddy 登录态文件无法解析");
  }
  const rawToken = info.auth?.accessToken;
  let accessToken = typeof rawToken === "string" ? rawToken : "";
  if (!accessToken) {
    const envelope = envelopeOf(rawToken);
    if (!envelope) throw new Error("WorkBuddy 登录态尚未包含令牌，请先在桌面端完成登录");
    let protector = await getProtectorKey();
    try {
      accessToken = openFieldEnvelope(protector.key, envelope);
    } catch (firstError) {
      // 构建密钥可能随 WorkBuddy 更新而变化，强制刷新一次再试。
      protector = await getProtectorKey(true);
      try {
        accessToken = openFieldEnvelope(protector.key, envelope);
      } catch {
        throw new Error("无法解密 WorkBuddy 登录态（可能桌面端已更新或登录已失效），请打开 WorkBuddy 桌面端重新登录");
      }
      void firstError;
    }
  }
  const expiresAt = typeof info.auth?.expiresAt === "number" ? info.auth.expiresAt : undefined;
  if (expiresAt && Date.now() > expiresAt - 60_000) {
    throw new Error("WorkBuddy 登录态已过期，请打开 WorkBuddy 桌面端刷新登录后重试");
  }
  if (!accessToken) throw new Error("WorkBuddy 登录态为空，请在桌面端重新登录");
  return { accessToken, expiresAt, uid: info.account?.uid };
}

interface StreamChunk {
  choices?: { delta?: { content?: string | null; reasoning_content?: string | null } }[];
  error?: { message?: string };
  message?: string;
  msg?: string;
  code?: number;
}

/** 调用 WorkBuddy 账号模型接口（SSE 流式，累积文本返回）。 */
export async function callWorkBuddyChat(system: string, user: string, json: boolean, model?: string): Promise<string> {
  const session = await readWorkBuddySession();
  const chosenModel = (model || process.env.WORKBUDDY_MODEL || DEFAULT_WORKBUDDY_MODEL).trim() || DEFAULT_WORKBUDDY_MODEL;
  const response = await fetch(CHAT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${session.accessToken}`,
      "X-Product-Code": "codebuddy",
      "User-Agent": "Mozilla/5.0 (compatible; Genie-IDE/1.0)",
    },
    body: JSON.stringify({
      model: chosenModel,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: json ? 0.2 : 0.4,
      max_tokens: json ? 4096 : 2048,
      stream: true,
    }),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error("WorkBuddy 登录态已失效，请打开 WorkBuddy 桌面端刷新登录");
    }
    let message = `WorkBuddy 模型服务返回 ${response.status}`;
    try {
      const parsed = JSON.parse(body) as { msg?: string; message?: string; error?: { message?: string } };
      message = parsed.error?.message || parsed.msg || parsed.message || message;
    } catch { /* keep status message */ }
    throw new Error(message.slice(0, 400));
  }
  if (!response.body) throw new Error("WorkBuddy 模型服务没有返回内容");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let streamError = "";
  const consumeLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let chunk: StreamChunk;
    try { chunk = JSON.parse(data) as StreamChunk; } catch { return; }
    if (chunk.error?.message) streamError = chunk.error.message;
    if (typeof chunk.code === "number" && chunk.code !== 0 && (chunk.msg || chunk.message)) streamError = chunk.msg || chunk.message || streamError;
    for (const choice of chunk.choices ?? []) {
      const text = choice.delta?.content;
      if (text) content += text;
    }
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      consumeLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) consumeLine(buffer);
  if (streamError && !content) throw new Error(`WorkBuddy 模型返回错误：${streamError.slice(0, 300)}`);
  if (!content.trim()) throw new Error("WorkBuddy 模型没有返回内容");
  return content;
}

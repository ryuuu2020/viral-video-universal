import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { DependenciesStatus, DependencyName, DependencyStatus } from "../shared/types.ts";
import { errorMessage } from "./util.ts";

const execFileAsync = promisify(execFile);

const LABELS: Record<DependencyName, string> = { ffmpeg: "FFmpeg", coli: "coli" };

interface InstallJob {
  state: "installing" | "success" | "error";
  message: string;
}

const jobs = new Map<DependencyName, InstallJob>();

function candidateDirs(): string[] {
  const home = os.homedir();
  return [
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ];
}

function allPathDirs(): string[] {
  const current = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  return [...new Set([...current, ...candidateDirs()])];
}

function childEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { ...process.env, HOME: os.homedir(), PATH: allPathDirs().join(path.delimiter), ...extra };
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findBinary(command: string): Promise<string | undefined> {
  for (const dir of allPathDirs()) {
    const file = path.join(dir, command);
    if (await isExecutable(file)) return file;
  }
  return undefined;
}

export async function dependencyInstalled(name: DependencyName): Promise<boolean> {
  return Boolean(await findBinary(name));
}

function senseVoiceModelFile(): string {
  return path.join(
    os.homedir(),
    ".coli",
    "models",
    "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17",
    "model.int8.onnx",
  );
}

function silentWav(seconds = 0.25): Buffer {
  const sampleRate = 16_000;
  const channels = 1;
  const bitsPerSample = 16;
  const samples = Math.floor(sampleRate * seconds);
  const dataSize = samples * channels * (bitsPerSample / 8);
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28);
  buffer.writeUInt16LE(channels * (bitsPerSample / 8), 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

async function installFfmpeg(setMessage: (message: string) => void): Promise<void> {
  if (await dependencyInstalled("ffmpeg")) return;
  setMessage("正在查找 Homebrew…");
  const brew = await findBinary("brew");
  if (!brew) {
    throw new Error("未检测到 Homebrew，请先安装 Homebrew（https://brew.sh），再回来点击下载并安装。");
  }
  setMessage("正在通过 Homebrew 下载并安装 FFmpeg（可能需要 1～3 分钟）…");
  await execFileAsync(brew, ["install", "ffmpeg"], {
    env: childEnv({
      HOMEBREW_NO_AUTO_UPDATE: "1",
      HOMEBREW_NO_INSTALL_CLEANUP: "1",
      HOMEBREW_NO_ENV_HINTS: "1",
    }),
    timeout: 20 * 60 * 1000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (!(await dependencyInstalled("ffmpeg"))) {
    throw new Error("Homebrew 执行完成，但没有检测到 FFmpeg，请重试或手动运行 brew install ffmpeg。");
  }
}

async function installColi(setMessage: (message: string) => void): Promise<void> {
  let coli = await findBinary("coli");
  if (!coli) {
    setMessage("正在通过 npm 下载并安装 coli…");
    const npm = await findBinary("npm");
    if (!npm) {
      throw new Error("未检测到 npm（Node.js），请先安装 Node.js，再回来点击下载并安装。");
    }
    await execFileAsync(npm, ["install", "-g", "@marswave/coli"], {
      env: childEnv(),
      timeout: 10 * 60 * 1000,
      maxBuffer: 8 * 1024 * 1024,
    });
    coli = await findBinary("coli");
    if (!coli) {
      throw new Error("npm 安装完成，但没有找到 coli 命令，请检查 npm 全局目录是否已加入 PATH。");
    }
  }
  try {
    await access(senseVoiceModelFile(), constants.R_OK);
    return;
  } catch { /* model not downloaded yet: warm up below */ }
  setMessage("正在下载语音识别模型 SenseVoice（约 230MB，请保持网络畅通）…");
  const wavPath = path.join(os.tmpdir(), `viral-asr-warmup-${process.pid}-${Date.now()}.wav`);
  await writeFile(wavPath, silentWav());
  try {
    await execFileAsync(coli, ["asr", "--json", "--model", "sensevoice", wavPath], {
      env: childEnv(),
      timeout: 20 * 60 * 1000,
      maxBuffer: 8 * 1024 * 1024,
    });
  } finally {
    await unlink(wavPath).catch(() => undefined);
  }
}

async function runInstall(name: DependencyName, setMessage: (message: string) => void): Promise<void> {
  if (name === "ffmpeg") await installFfmpeg(setMessage);
  else await installColi(setMessage);
}

async function statusFor(name: DependencyName): Promise<DependencyStatus> {
  const installed = await dependencyInstalled(name);
  const job = jobs.get(name);
  if (job?.state === "installing") {
    return { installed, installing: true, message: job.message };
  }
  if (job?.state === "error") {
    return { installed, installing: false, message: installed ? "已安装" : "安装失败", error: job.message };
  }
  return {
    installed,
    installing: false,
    message: installed ? "已安装" : "未安装",
    ...(job?.state === "success" ? { success: true } : {}),
  };
}

export async function getDependenciesStatus(): Promise<DependenciesStatus> {
  const [ffmpeg, coli] = await Promise.all([statusFor("ffmpeg"), statusFor("coli")]);
  return { ffmpeg, coli };
}

export async function startDependencyInstall(name: DependencyName): Promise<DependencyStatus> {
  const existing = jobs.get(name);
  if (existing?.state !== "installing") {
    jobs.set(name, { state: "installing", message: `正在准备安装 ${LABELS[name]}…` });
    const setMessage = (message: string) => jobs.set(name, { state: "installing", message });
    void runInstall(name, setMessage)
      .then(async () => {
        if (!(await dependencyInstalled(name))) throw new Error(`安装完成但没有检测到 ${LABELS[name]} 命令`);
        jobs.set(name, { state: "success", message: `${LABELS[name]} 安装完成` });
      })
      .catch((error: unknown) => {
        jobs.set(name, { state: "error", message: errorMessage(error) });
      });
  }
  return statusFor(name);
}
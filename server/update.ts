import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { UpdateCheckResult } from "../shared/types.ts";

const DEFAULT_REPO = "ryuuu2020/viral-video-universal";
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function configuredRepo(): string {
  return (process.env.VIRAL_UPDATE_REPO || DEFAULT_REPO).trim();
}

async function currentVersion(): Promise<string> {
  const fromEnv = (process.env.VIRAL_APP_VERSION || process.env.npm_package_version || "").trim();
  if (fromEnv) return fromEnv.replace(/^v/i, "");
  try {
    const raw = await readFile(path.resolve(moduleDir, "../package.json"), "utf8");
    const version = JSON.parse(raw)?.version;
    if (typeof version === "string" && version.trim()) return version.trim().replace(/^v/i, "");
  } catch { /* fall through */ }
  return "0.0.0";
}

function compareVersions(a: string, b: string): number {
  const parse = (value: string) => value.replace(/^v/i, "").split("-")[0].split(".").map((part) => {
    const number = Number.parseInt(part, 10);
    return Number.isFinite(number) ? number : 0;
  });
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const x = left[index] || 0;
    const y = right[index] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function pickDownloadUrl(assets: unknown): string | undefined {
  if (!Array.isArray(assets)) return undefined;
  const list = assets.filter((asset): asset is { name: string; browser_download_url: string } =>
    Boolean(asset) && typeof asset === "object" && typeof (asset as any).name === "string" && typeof (asset as any).browser_download_url === "string");
  const dmgArm = list.find((asset) => /\.dmg$/i.test(asset.name) && /arm64|aarch64/i.test(asset.name));
  const anyDmg = list.find((asset) => /\.dmg$/i.test(asset.name));
  const zipArm = list.find((asset) => /\.zip$/i.test(asset.name) && /arm64|aarch64/i.test(asset.name));
  return (dmgArm || anyDmg || zipArm || list.find((asset) => /\.zip$/i.test(asset.name)))?.browser_download_url;
}

export async function checkForUpdate(): Promise<UpdateCheckResult> {
  const repo = configuredRepo();
  const current = await currentVersion();
  const base: UpdateCheckResult = { configured: Boolean(repo), repo, currentVersion: current, hasUpdate: false };
  if (!repo) return { ...base, configured: false, error: "未配置更新仓库（VIRAL_UPDATE_REPO）" };
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { ...base, error: `更新仓库格式不正确：${repo}` };

  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "viral-video-universal-updater",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (response.status === 404) {
      return { ...base, error: `还没有发布过 Release，或仓库不存在（${repo}）` };
    }
    if (response.status === 403 || response.status === 429) {
      return { ...base, error: `GitHub 访问受限（${response.status}），请稍后再试` };
    }
    if (!response.ok) {
      return { ...base, error: `GitHub 返回 ${response.status}` };
    }
    const release = await response.json() as {
      tag_name?: string;
      name?: string;
      body?: string;
      html_url?: string;
      published_at?: string;
      draft?: boolean;
      prerelease?: boolean;
      assets?: unknown;
    };
    if (release.draft || release.prerelease) return base;
    const rawTag = String(release.tag_name || "").trim();
    if (!rawTag) return { ...base, error: "最新 Release 缺少版本号（tag_name）" };
    const latest = rawTag.replace(/^v/i, "");
    const releaseUrl = typeof release.html_url === "string" ? release.html_url : `https://github.com/${repo}/releases`;
    return {
      ...base,
      latestVersion: latest,
      releaseName: typeof release.name === "string" && release.name.trim() ? release.name.trim() : `v${latest}`,
      notes: typeof release.body === "string" ? release.body.trim().slice(0, 6000) : "",
      publishedAt: typeof release.published_at === "string" ? release.published_at : undefined,
      releaseUrl,
      downloadUrl: pickDownloadUrl(release.assets) || releaseUrl,
      hasUpdate: compareVersions(latest, current) > 0,
    };
  } catch (error) {
    const message = error instanceof Error && error.name === "TimeoutError"
      ? "连接 GitHub 超时，请检查网络后重试"
      : `检查更新失败：${error instanceof Error ? error.message : String(error)}`;
    return { ...base, error: message };
  }
}
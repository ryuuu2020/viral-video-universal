import type { VideoComment, VideoItem, VideoMetrics } from "../shared/types.ts";
import { normalizeComments } from "./comments.ts";
import { cleanChildEnv, execFileAsync, resolveOutboundProxy } from "./util.ts";

const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

export function douyinVideoId(sourceUrl: string): string | undefined {
  return sourceUrl.match(/\/video\/(\d+)/)?.[1] || sourceUrl.match(/[?&](?:modal_id|vid)=(\d+)/)?.[1] || sourceUrl.match(/\/(\d{15,})/)?.[1];
}

async function fetchText(url: string, timeoutMs = 20_000): Promise<string> {
  const proxy = await resolveOutboundProxy();
  const { stdout } = await execFileAsync("curl", [
    "-sL", "--fail", "--max-time", String(Math.ceil(timeoutMs / 1000)), "-A", MOBILE_UA,
    ...(proxy ? ["--proxy", proxy] : []),
    url,
  ], { timeout: timeoutMs + 8_000, maxBuffer: 24 * 1024 * 1024, env: cleanChildEnv() });
  return stdout;
}

/** v.douyin.com 短链先跟随跳转拿到带视频 ID 的落地地址。 */
async function resolveDouyinId(sourceUrl: string): Promise<string> {
  const direct = douyinVideoId(sourceUrl);
  if (direct && !/v\.douyin\.com/.test(sourceUrl)) return direct;
  const proxy = await resolveOutboundProxy();
  const { stdout } = await execFileAsync("curl", [
    "-sL", "-o", "/dev/null", "-w", "%{url_effective}", "--max-time", "15", "-A", MOBILE_UA,
    ...(proxy ? ["--proxy", proxy] : []),
    sourceUrl,
  ], { timeout: 20_000, env: cleanChildEnv() });
  const resolved = douyinVideoId(stdout.trim());
  if (!resolved) throw new Error("短链没有解析出抖音视频 ID");
  return resolved;
}

/** 从页面脚本里按括号配对截出 `_ROUTER_DATA` 的 JSON 对象，避免依赖正则贪婪匹配。 */
function extractRouterData(html: string): unknown {
  const marker = html.indexOf("_ROUTER_DATA");
  if (marker < 0) return undefined;
  const start = html.indexOf("{", marker);
  if (start < 0) return undefined;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, i + 1)); } catch { return undefined; }
      }
    }
  }
  return undefined;
}

interface AwemeLike {
  statistics?: { digg_count?: number; comment_count?: number; collect_count?: number; share_count?: number; play_count?: number };
  desc?: string;
  author?: { nickname?: string };
}

function findAweme(node: unknown, seen = new Set<unknown>()): AwemeLike | undefined {
  if (!node || typeof node !== "object" || seen.has(node)) return undefined;
  seen.add(node);
  const record = node as Record<string, unknown>;
  if (record.statistics && typeof record.statistics === "object") return record as AwemeLike;
  for (const value of Object.values(record)) {
    const found = findAweme(Array.isArray(value) ? value : value, seen);
    if (found) return found;
  }
  return undefined;
}

export interface DouyinShareMeta {
  metrics: VideoMetrics;
  title?: string;
  author?: string;
}

/** 读取抖音移动分享页内嵌的公开数据（无需登录）：点赞 / 评论 / 收藏 / 转发与播放。 */
export async function fetchDouyinShareMeta(sourceUrl: string): Promise<DouyinShareMeta> {
  const id = await resolveDouyinId(sourceUrl);
  const html = await fetchText(`https://www.iesdouyin.com/share/video/${id}/`);
  const data = extractRouterData(html);
  const aweme = findAweme(data);
  if (!aweme?.statistics) throw new Error("抖音分享页里没有读到公开互动数据（可能需要登录或页面改版）");
  const stats = aweme.statistics;
  const metrics: VideoMetrics = {};
  if (Number.isFinite(Number(stats.digg_count))) metrics.likes = Number(stats.digg_count);
  if (Number.isFinite(Number(stats.comment_count))) metrics.comments = Number(stats.comment_count);
  if (Number.isFinite(Number(stats.collect_count))) metrics.favorites = Number(stats.collect_count);
  if (Number.isFinite(Number(stats.share_count))) metrics.shares = Number(stats.share_count);
  if (Number(stats.play_count) > 0) metrics.plays = Number(stats.play_count);
  return { metrics, title: aweme.desc?.trim() || undefined, author: aweme.author?.nickname?.trim() || undefined };
}

interface RawComment {
  text?: string;
  digg_count?: number;
  user?: { nickname?: string };
  reply_comment_total?: number;
}

export interface DouyinCommentsResult {
  comments: VideoComment[];
  filtered: number;
  total: number;
}

/** 读取抖音移动端公开评论接口（未登录可见的热门评论），其余由浏览器采集或手动导入补全。 */
export async function fetchDouyinComments(sourceUrl: string): Promise<DouyinCommentsResult> {
  const id = await resolveDouyinId(sourceUrl);
  const raw = await fetchText(`https://www.iesdouyin.com/web/api/v2/comment/list/?aweme_id=${id}&cursor=0&count=50`);
  let data: { comments?: RawComment[] };
  try { data = JSON.parse(raw) as { comments?: RawComment[] }; }
  catch { throw new Error("抖音评论接口返回的不是 JSON，可能被限流"); }
  const rows = (data.comments || []).map((comment) => ({ author: comment.user?.nickname || "", text: String(comment.text || ""), likes: Number(comment.digg_count || 0) }));
  const normalized = normalizeComments(rows);
  return { ...normalized, total: rows.length };
}

/** 汇总抖音素材的公开互动数据与评论，返回可直接写入素材库的字段。 */
export async function enrichDouyinVideo(video: VideoItem): Promise<Partial<VideoItem>> {
  if (!video.sourceUrl) throw new Error("缺少抖音链接");
  const meta = await fetchDouyinShareMeta(video.sourceUrl).catch(() => undefined);
  const commentResult = await fetchDouyinComments(video.sourceUrl).catch(() => undefined);
  const patch: Partial<VideoItem> = {};
  if (meta) {
    patch.metrics = { ...video.metrics, ...meta.metrics };
    if (meta.title) patch.title = meta.title;
    if (meta.author) patch.author = meta.author;
  }
  if (commentResult && commentResult.comments.length) {
    patch.comments = commentResult.comments;
    patch.commentsMeta = {
      fetchedAt: new Date().toISOString(),
      source: "抖音公开评论接口",
      total: commentResult.total,
      filtered: commentResult.filtered,
    };
  }
  if (!Object.keys(patch).length) throw new Error("没有取到互动数据或评论");
  return patch;
}

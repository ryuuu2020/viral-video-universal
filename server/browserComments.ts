import type { BrowserContext, Page } from "playwright";
import type { VideoItem } from "../shared/types.ts";
import { normalizeComments } from "./comments.ts";
import { closeBrowserContext, openBrowser } from "./browser.ts";

interface BrowserSession { context: BrowserContext; page: Page }

const sessions = new Map<string, BrowserSession>();

const EXTRACT_IN_PAGE = `() => {
  const clean = (value) => String(value || "").replace(/\\s+/g, " ").trim();
  const visible = (node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
  };
  const selector = [
    "[data-e2e='comment-item']", "[data-e2e='comment']", ".comment-item", ".commentItem",
    ".comment-list-item", ".comment-row", ".note-comment", ".finder-comment-item", ".comment"
  ].join(",");
  const nodes = [...document.querySelectorAll(selector)].filter(visible);
  const rows = [];
  const seen = new Set();
  let discarded = 0;
  for (const node of nodes) {
    const authorNode = node.querySelector("[class*='nickname'],[class*='user-name'],[class*='author'],[class*='name']");
    const author = clean(authorNode?.textContent).slice(0, 40) || "匿名观众";
    const contentSelector = "[data-e2e='comment-content'],[class*='comment-content'],[class*='comment_text'],[class*='comment-text'],[class*='content'],[class*='text']";
    const candidates = [];
    if (node.matches(contentSelector)) candidates.push(node);
    candidates.push(...node.querySelectorAll(contentSelector));
    let text = candidates.map((candidate) => clean(candidate.textContent)).filter((value) => value.length >= 1 && value.length <= 500).sort((a, b) => b.length - a.length)[0] || "";
    if (!text) text = clean(node.textContent);
    if (text.startsWith(author)) text = text.slice(author.length).trim();
    text = text.replace(/\\s*\\d+(?:\\.\\d+)?万?\\s*(?:赞|点赞)\\s*$/, "").trim();
    text = text.replace(/(?:\\d+(?:\\.\\d+)?万?\\s*(?:赞|点赞))?\\s*(?:回复|展开更多|查看回复).*$/i, "").trim();
    if (text.length < 4 || text.length > 500 || seen.has(text)) { discarded++; continue; }
    if (/^(回复|赞|点赞|展开更多|查看全部|登录后查看)/.test(text)) { discarded++; continue; }
    seen.add(text);
    const raw = clean(node.textContent);
    const likeMatch = raw.match(/(\\d+(?:\\.\\d+)?)(万?)\\s*(?:赞|点赞)/);
    const likes = likeMatch ? Math.round(Number(likeMatch[1]) * (likeMatch[2] ? 10000 : 1)) : 0;
    rows.push({ author, text, likes });
    if (rows.length >= 100) break;
  }
  return { rows, discarded };
}`;

export async function openCommentBrowser(video: VideoItem): Promise<{ spaceId: number; title: string; url: string }> {
  if (!video.sourceUrl) throw new Error("本地视频没有原平台页面，请使用评论粘贴导入");
  const existing = sessions.get(video.id);
  if (existing) {
    await closeBrowserContext(existing.context);
    sessions.delete(video.id);
  }
  const context = await openBrowser();
  const page = context.pages()[0] || await context.newPage();
  await page.goto(video.sourceUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  sessions.set(video.id, { context, page });
  return { spaceId: 1, title: await page.title(), url: page.url() };
}

export async function collectVisibleComments(video: VideoItem) {
  const session = sessions.get(video.id);
  if (!session) throw new Error("请先打开浏览器采集页");
  const extracted = await session.page.evaluate(EXTRACT_IN_PAGE as unknown as () => { rows: { author?: string; text: string; likes?: number }[]; discarded?: number });
  const rows = extracted?.rows || [];
  if (!rows.length) throw new Error("当前页面没有读到评论。请在浏览器里展开评论区或加载更多后，再点“读取当前页面评论”。");
  const normalized = normalizeComments(rows);
  normalized.filtered += Number(extracted?.discarded || 0);
  if (!normalized.comments.length) throw new Error("读到的内容都是打卡、表情或重复评论，没有可保留的观点。展开更多评论后再试一次。");
  return { ...normalized, source: "本机浏览器可见评论", total: normalized.comments.length + normalized.filtered };
}

export async function closeCommentBrowser(videoId: string): Promise<void> {
  const session = sessions.get(videoId);
  if (!session) return;
  sessions.delete(videoId);
  await closeBrowserContext(session.context);
}

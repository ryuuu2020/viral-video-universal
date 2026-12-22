import { errorMessage, extractUrl } from "./util.ts";
import { withBrowserContext } from "./browser.ts";
import type { SubscriptionFeedItem } from "../shared/types.ts";

export type DouyinFeedVideo = Pick<SubscriptionFeedItem, "id" | "title" | "url" | "duration" | "coverUrl" | "likes">;

export interface DouyinProfileFeed {
  name: string;
  uniqueId?: string;
  avatar?: string;
  items: DouyinFeedVideo[];
}

const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const FEED_LIMIT = 15;

export function extractSecUid(text: string): string | undefined {
  const pathMatch = text.match(/(?:douyin\.com|iesdouyin\.com)\/(?:share\/)?user\/([A-Za-z0-9_-]{20,})/i);
  if (pathMatch) return pathMatch[1];
  const queryMatch = text.match(/[?&]sec_uid=([A-Za-z0-9_-]{20,})/);
  if (queryMatch) return queryMatch[1];
  return undefined;
}

/**
 * Accepts a profile URL, a short v.douyin.com share link or a video share link.
 * Short/video links are followed until the author's sec_uid can be extracted.
 */
export async function resolveDouyinAccount(input: string): Promise<string> {
  const raw = String(input || "").trim();
  if (!raw) throw Object.assign(new Error("请粘贴抖音主页链接或分享链接"), { status: 400 });
  if (/^MS4wLjABAAAA[A-Za-z0-9_-]{10,}$/.test(raw)) return raw;

  let url: string;
  try {
    url = extractUrl(raw);
  } catch {
    throw Object.assign(new Error("没有识别到抖音链接，请粘贴主页链接或复制分享文案"), { status: 400 });
  }
  const direct = extractSecUid(url);
  if (direct) return direct;

  let finalUrl = url;
  let html = "";
  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": MOBILE_UA, "Accept-Language": "zh-CN,zh;q=0.9" },
      signal: AbortSignal.timeout(20_000),
    });
    finalUrl = response.url || url;
    html = await response.text();
  } catch (error) {
    throw new Error(`抖音链接解析失败：${errorMessage(error)}`);
  }

  const fromFinalUrl = extractSecUid(finalUrl);
  if (fromFinalUrl) return fromFinalUrl;
  const fromHtml = html.match(/"sec_uid":"([A-Za-z0-9_-]{20,})"/)
    || html.match(/sec_uid=([A-Za-z0-9_-]{20,})/)
    || html.match(/douyin\.com\/user\/([A-Za-z0-9_-]{20,})/);
  if (fromHtml?.[1]) return fromHtml[1];
  throw new Error("没能从这个链接解析出抖音账号。请打开抖音号主页，复制主页链接（https://www.douyin.com/user/...）后重试。");
}

/**
 * Reads the account profile and latest public posts from Douyin's mobile share page.
 * The page itself requests its public post list; this only reads that response, no login required.
 */
export async function fetchDouyinProfile(secUid: string): Promise<DouyinProfileFeed> {
  const profileUrl = `https://www.iesdouyin.com/share/user/${secUid}?sec_uid=${secUid}`;
  try {
    const result = await withBrowserContext(async (context) => {
      const page = await context.newPage();
      let payload: { aweme_list?: Record<string, any>[] } | null = null;
      page.on("response", (response) => {
        if (payload || !response.url().includes("/web/api/v2/aweme/post/")) return;
        void response.json().then((data) => { if (data && Array.isArray(data.aweme_list) && !payload) payload = data; }).catch(() => undefined);
      });
      const readPostList = async () => {
        await page.waitForTimeout(7000);
        return payload;
      };
      await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
      let current = await readPostList();
      if (!current) {
        await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => undefined);
        current = await readPostList();
      }
      if (!current) throw new Error("抖音分享页没有返回作品列表（可能触发验证或页面调整），稍后再试");
      const user = await page.evaluate(() => {
        const pageData = (window as any)._ROUTER_DATA?.loaderData?.["user_(id)/page"];
        const info = pageData?.userInfoRes?.user_info;
        if (!info) return null;
        const avatarList = info.avatar_thumb?.url_list;
        return {
          nickname: info.nickname || "",
          unique_id: info.unique_id || "",
          avatar: Array.isArray(avatarList) && avatarList[0] ? avatarList[0] : "",
        };
      });
      const items = ((current.aweme_list || []) as Record<string, any>[]).map((item) => ({
        id: String(item.aweme_id || ""),
        desc: String(item.desc || ""),
        duration: item.video ? item.video.duration : undefined,
        likes: item.statistics ? item.statistics.digg_count : undefined,
        cover: item.video?.cover && Array.isArray(item.video.cover.url_list) ? item.video.cover.url_list[0] || "" : "",
      })).filter((item) => item.id);
      return { user, items };
    }, { mobile: true });
    const rows = Array.isArray(result.items) ? result.items : [];
    const items: DouyinFeedVideo[] = rows
      .filter((row) => row && row.id)
      .slice(0, FEED_LIMIT)
      .map((row) => {
        const id = String(row.id);
        const duration = Number(row.duration);
        const likes = Number(row.likes);
        return {
          id,
          title: String(row.desc || "").trim().replace(/\s+/g, " ") || "无描述作品",
          url: `https://www.douyin.com/video/${id}`,
          duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : undefined,
          coverUrl: row.cover || undefined,
          likes: Number.isFinite(likes) ? likes : undefined,
        };
      });
    return {
      name: result.user?.nickname?.trim() || "未命名抖音号",
      uniqueId: result.user?.unique_id?.trim() || undefined,
      avatar: result.user?.avatar || undefined,
      items,
    };
  } catch (error) {
    throw new Error(`抖音账号抓取未完成：${errorMessage(error)}`);
  }
}

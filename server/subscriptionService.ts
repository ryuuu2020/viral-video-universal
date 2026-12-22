import type { Subscription, SubscriptionFeedItem, VideoItem } from "../shared/types.ts";
import { clampInterval, DEFAULT_INTERVAL_MINUTES, subscriptions } from "./subscriptions.ts";
import { fetchDouyinProfile, resolveDouyinAccount, type DouyinFeedVideo } from "./douyinSubscription.ts";
import { createVideoFromLink } from "./ingest.ts";
import { store } from "./store.ts";
import { errorMessage, uid } from "./util.ts";

const MAX_FEED = 30;
const MAX_SEEN = 200;
const AUTO_IMPORT_LIMIT = 3;

export function douyinVideoId(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(/(?:\/video\/|\/share\/video\/|modal_id=|item_ids=)(\d{10,})/);
  return match?.[1];
}

function libraryVideoIds(): Set<string> {
  const ids = new Set<string>();
  for (const video of store.list()) {
    const id = douyinVideoId(video.sourceUrl);
    if (id) ids.add(id);
  }
  return ids;
}

function toFeedItem(video: DouyinFeedVideo, imported: boolean, discoveredAt: string): SubscriptionFeedItem {
  return {
    id: video.id,
    title: video.title,
    url: video.url,
    duration: video.duration,
    coverUrl: video.coverUrl,
    likes: video.likes,
    imported,
    discoveredAt,
  };
}

export interface CreateDouyinSubscriptionOptions {
  autoImport?: boolean;
  intervalMinutes?: number;
  tags?: string[];
  collection?: string;
}

export async function createDouyinSubscription(input: string, options: CreateDouyinSubscriptionOptions = {}): Promise<Subscription> {
  const secUid = await resolveDouyinAccount(input);
  const existing = subscriptions.find(secUid);
  if (existing) throw Object.assign(new Error(`已经订阅了这个抖音号：${existing.name}`), { status: 409 });
  const profile = await fetchDouyinProfile(secUid);
  if (!profile.items.length) throw new Error("这个抖音号没有读取到公开作品，请稍后再试");
  const now = new Date().toISOString();
  const inLibrary = libraryVideoIds();
  const feed = profile.items.map((item) => toFeedItem(item, inLibrary.has(item.id), now));
  const tags = [...new Set((options.tags || []).map(String).map((tag) => tag.trim()).filter(Boolean))].slice(0, 12);
  const sub: Subscription = {
    id: uid(),
    platform: "douyin",
    externalId: secUid,
    name: profile.name,
    uniqueId: profile.uniqueId,
    avatar: profile.avatar,
    profileUrl: `https://www.douyin.com/user/${secUid}`,
    enabled: true,
    autoImport: options.autoImport === true,
    tags,
    collection: options.collection?.trim() || "账号订阅",
    intervalMinutes: clampInterval(options.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES),
    lastCheckedAt: now,
    lastSuccessAt: now,
    seenIds: profile.items.map((item) => item.id),
    feed,
    createdAt: now,
    updatedAt: now,
  };
  return subscriptions.put(sub);
}

export interface CheckSubscriptionResult {
  subscription: Subscription;
  newCount: number;
  importedCount: number;
}

export async function checkDouyinSubscription(id: string): Promise<CheckSubscriptionResult> {
  const current = subscriptions.get(id);
  const checkedAt = new Date().toISOString();
  try {
    const profile = await fetchDouyinProfile(current.externalId);
    const seen = new Set(current.seenIds);
    const videosById = new Map(profile.items.map((item) => [item.id, item]));
    const inLibrary = libraryVideoIds();

    const updatedExisting = current.feed.map((item) => {
      const latest = videosById.get(item.id);
      if (!latest) return item;
      return {
        ...item,
        title: latest.title,
        duration: latest.duration ?? item.duration,
        coverUrl: latest.coverUrl ?? item.coverUrl,
        likes: latest.likes ?? item.likes,
        imported: item.imported || inLibrary.has(item.id),
      };
    });

    const freshItems: SubscriptionFeedItem[] = [];
    for (const video of profile.items) {
      if (seen.has(video.id)) continue;
      seen.add(video.id);
      freshItems.push(toFeedItem(video, inLibrary.has(video.id), checkedAt));
    }

    const freshIds = new Set(freshItems.map((item) => item.id));
    const feed = [...freshItems, ...updatedExisting.filter((item) => !freshIds.has(item.id))].slice(0, MAX_FEED);
    const seenIds = [...freshItems.map((item) => item.id), ...current.seenIds.filter((videoId) => !freshIds.has(videoId))].slice(0, MAX_SEEN);

    let next = await subscriptions.patch(id, {
      name: profile.name || current.name,
      uniqueId: profile.uniqueId ?? current.uniqueId,
      avatar: profile.avatar ?? current.avatar,
      feed,
      seenIds,
      lastCheckedAt: checkedAt,
      lastSuccessAt: checkedAt,
      lastError: undefined,
    });

    let importedCount = 0;
    if (next.autoImport) {
      const autoIds = freshItems.filter((item) => !item.imported).slice(0, AUTO_IMPORT_LIMIT).map((item) => item.id);
      if (autoIds.length) {
        try {
          const result = await importSubscriptionItems(id, autoIds);
          next = result.subscription;
          importedCount = result.videos.length;
        } catch { /* best effort: items remain available for manual import */ }
      }
    }
    return { subscription: next, newCount: freshItems.length, importedCount };
  } catch (error) {
    await subscriptions.patch(id, { lastCheckedAt: checkedAt, lastError: errorMessage(error) });
    throw error;
  }
}

export async function importSubscriptionItems(id: string, ids?: string[]): Promise<{ subscription: Subscription; videos: VideoItem[] }> {
  const sub = subscriptions.get(id);
  const wanted = ids?.length ? new Set(ids.map(String)) : null;
  const targets = sub.feed.filter((item) => !item.imported && (!wanted || wanted.has(item.id)));
  if (!targets.length) return { subscription: sub, videos: [] };
  const inLibrary = libraryVideoIds();
  const created: VideoItem[] = [];
  const doneIds = new Set<string>();
  let lastError: unknown;
  for (const item of targets) {
    if (inLibrary.has(item.id)) { doneIds.add(item.id); continue; }
    try {
      const video = await createVideoFromLink(item.url, { tags: sub.tags, collection: sub.collection });
      created.push(video);
      doneIds.add(item.id);
      inLibrary.add(item.id);
    } catch (error) {
      lastError = error;
    }
  }
  if (!doneIds.size && lastError) throw lastError;
  const feed = sub.feed.map((item) => (doneIds.has(item.id) ? { ...item, imported: true } : item));
  const next = await subscriptions.patch(id, { feed });
  return { subscription: next, videos: created };
}

import type { VideoItem } from "../shared/types.ts";
import { detectPlatform, extractUrl, uid } from "./util.ts";
import { store } from "./store.ts";
import { startPipeline } from "./pipeline.ts";

export interface CreateVideoLinkOptions {
  tags?: string[];
  collection?: string;
}

export async function createVideoFromLink(input: string, options: CreateVideoLinkOptions = {}): Promise<VideoItem> {
  const sourceUrl = extractUrl(input);
  const platform = detectPlatform(sourceUrl);
  if (platform === "other") throw Object.assign(new Error("国内版目前只支持抖音、小红书、视频号链接"), { status: 400 });
  const now = new Date().toISOString();
  const id = uid();
  const tags = Array.isArray(options.tags)
    ? [...new Set(options.tags.map(String).map((tag) => tag.trim()).filter(Boolean))].slice(0, 12)
    : [];
  const video: VideoItem = {
    id,
    ref: `BV–${String(store.list().length + 1).padStart(4, "0")}`,
    title: "正在读取视频信息…",
    author: "待识别",
    platform: detectPlatform(sourceUrl),
    sourceUrl,
    shareText: input,
    duration: 0,
    importedAt: now,
    updatedAt: now,
    status: "downloading",
    favorite: false,
    tags,
    collection: options.collection?.trim() || "待研究",
    notes: "",
    transcript: [],
    comments: [],
    metrics: {},
  };
  await store.put(video);
  startPipeline(id, true);
  return video;
}

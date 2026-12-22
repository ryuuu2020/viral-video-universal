import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChatMessage, VideoItem } from "../shared/types.ts";
import { demoVideo } from "./demo.ts";
import { applyReferenceFields } from "./reference.ts";

export const DATA_DIR = path.resolve(process.env.VIRAL_DATA_DIR || path.join(process.cwd(), "data"));
export const MEDIA_DIR = path.join(DATA_DIR, "media");
const LIBRARY_FILE = path.join(DATA_DIR, "library.json");
const CHAT_FILE = path.join(DATA_DIR, "chats.json");

export class LibraryStore {
  private videos = new Map<string, VideoItem>();
  private chats = new Map<string, ChatMessage[]>();
  private queue: Promise<unknown> = Promise.resolve();

  async init() {
    await mkdir(MEDIA_DIR, { recursive: true });
    try {
      const rows = JSON.parse(await readFile(LIBRARY_FILE, "utf8")) as VideoItem[];
      let migrated = false;
      rows.forEach((video) => {
        const legacy = video as unknown as Record<string, unknown>;
        if (video.tags.includes("方法论") || legacy.methodology || legacy.skillDrafts) {
          video.tags = video.tags.filter((tag) => tag !== "方法论");
          delete legacy.methodology;
          delete legacy.skillDrafts;
          if (!video.analysis && video.transcript.length && video.status === "complete") video.status = "ready";
          migrated = true;
        }
        // 结构标注统一为 钩子/观点/内容 三类；旧数据里的铺垫/价值/反转/兑现/行动转为 content + note，保留原判断。
        const legacyNotes: Record<string, string> = { setup: "铺垫", value: "", turn: "反转", payoff: "兑现", cta: "行动引导" };
        video.analysis?.beats.forEach((beat) => {
          if (!(beat.kind in legacyNotes)) return;
          if (legacyNotes[beat.kind] && !beat.note) beat.note = legacyNotes[beat.kind];
          (beat as { kind: string }).kind = "content";
          migrated = true;
        });
        video.scripts?.forEach((script) => script.paragraphs.forEach((paragraph) => {
          if (paragraph.source) return;
          paragraph.source = video.viewpoints?.find((viewpoint) => viewpoint.evidence === paragraph.reference)?.source || "video";
          migrated = true;
        }));
        // 旧脚本补齐「观点 / 原片观点 / 原片内容」对照字段，供内容预检页分段展示黄底观点和完整原片内容。
        video.scripts?.forEach((script) => script.paragraphs.forEach((paragraph) => {
          if (applyReferenceFields(video, paragraph)) migrated = true;
        }));
        this.videos.set(video.id, video);
      });
      if (migrated) await this.persistVideos();
    } catch {
      const demo = demoVideo();
      this.videos.set(demo.id, demo);
      await this.persistVideos();
    }
    try {
      const rows = JSON.parse(await readFile(CHAT_FILE, "utf8")) as Record<string, ChatMessage[]>;
      Object.entries(rows).forEach(([id, messages]) => this.chats.set(id, messages));
    } catch { /* A missing chat file is an empty history. */ }
  }

  list(): VideoItem[] {
    return [...this.videos.values()].sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  }

  get(id: string): VideoItem {
    const video = this.videos.get(id);
    if (!video) throw Object.assign(new Error("素材不存在或已被删除"), { status: 404 });
    return video;
  }

  async put(video: VideoItem): Promise<VideoItem> {
    video.updatedAt = new Date().toISOString();
    this.videos.set(video.id, video);
    await this.enqueue(() => this.persistVideos());
    return video;
  }

  async patch(id: string, patch: Partial<VideoItem>): Promise<VideoItem> {
    const next = { ...this.get(id), ...patch, id, updatedAt: new Date().toISOString() };
    this.videos.set(id, next);
    await this.enqueue(() => this.persistVideos());
    return next;
  }

  async remove(id: string): Promise<VideoItem> {
    const video = this.get(id);
    this.videos.delete(id);
    this.chats.delete(id);
    await this.enqueue(() => Promise.all([this.persistVideos(), this.persistChats()]));
    return video;
  }

  getChat(id: string): ChatMessage[] { return this.chats.get(id) || []; }

  async addChat(id: string, messages: ChatMessage[]): Promise<void> {
    this.chats.set(id, [...this.getChat(id), ...messages].slice(-100));
    await this.enqueue(() => this.persistChats());
  }

  async clearChat(id: string): Promise<void> {
    this.chats.delete(id);
    await this.enqueue(() => this.persistChats());
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async persistVideos() {
    await writeAtomic(LIBRARY_FILE, JSON.stringify(this.list(), null, 2));
  }

  private async persistChats() {
    await writeAtomic(CHAT_FILE, JSON.stringify(Object.fromEntries(this.chats), null, 2));
  }
}

async function writeAtomic(file: string, contents: string) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, contents, { mode: 0o600 });
  await rename(temp, file);
}

export const store = new LibraryStore();

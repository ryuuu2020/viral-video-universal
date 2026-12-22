import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Subscription } from "../shared/types.ts";
import { DATA_DIR } from "./store.ts";

const FILE = path.join(DATA_DIR, "subscriptions.json");

export const MIN_INTERVAL_MINUTES = 120;
export const DEFAULT_INTERVAL_MINUTES = 240;
export const MAX_INTERVAL_MINUTES = 1440;

export function clampInterval(value: unknown): number {
  const minutes = Number(value);
  if (!Number.isFinite(minutes)) return DEFAULT_INTERVAL_MINUTES;
  return Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(minutes)));
}

export class SubscriptionStore {
  private subs = new Map<string, Subscription>();
  private queue: Promise<unknown> = Promise.resolve();

  async init() {
    try {
      const rows = JSON.parse(await readFile(FILE, "utf8")) as Subscription[];
      rows.forEach((sub) => {
        if (!sub?.id) return;
        this.subs.set(sub.id, {
          ...sub,
          intervalMinutes: clampInterval(sub.intervalMinutes),
          seenIds: Array.isArray(sub.seenIds) ? sub.seenIds : [],
          feed: Array.isArray(sub.feed) ? sub.feed : [],
          tags: Array.isArray(sub.tags) ? sub.tags : [],
        });
      });
    } catch { /* no subscriptions yet */ }
  }

  list(): Subscription[] {
    return [...this.subs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): Subscription {
    const sub = this.subs.get(id);
    if (!sub) throw Object.assign(new Error("订阅不存在或已删除"), { status: 404 });
    return sub;
  }

  find(externalId: string): Subscription | undefined {
    return this.list().find((sub) => sub.externalId === externalId);
  }

  async put(sub: Subscription): Promise<Subscription> {
    this.subs.set(sub.id, sub);
    await this.enqueue(() => this.persist());
    return sub;
  }

  async patch(id: string, patch: Partial<Subscription>): Promise<Subscription> {
    const next = { ...this.get(id), ...patch, id, updatedAt: new Date().toISOString() };
    this.subs.set(id, next);
    await this.enqueue(() => this.persist());
    return next;
  }

  async remove(id: string): Promise<Subscription> {
    const sub = this.get(id);
    this.subs.delete(id);
    await this.enqueue(() => this.persist());
    return sub;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async persist() {
    await mkdir(path.dirname(FILE), { recursive: true });
    const temp = `${FILE}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(this.list(), null, 2), { mode: 0o600 });
    await rename(temp, FILE);
  }
}

export function isDue(sub: Subscription, now = Date.now()): boolean {
  if (!sub.enabled) return false;
  if (!sub.lastCheckedAt) return true;
  const last = Date.parse(sub.lastCheckedAt);
  if (!Number.isFinite(last)) return true;
  return now - last >= sub.intervalMinutes * 60_000;
}

export const subscriptions = new SubscriptionStore();

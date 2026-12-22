import type { ChatMessage, DependenciesStatus, DependencyName, DependencyStatus, Health, InsightsReport, LocalReviewRule, PublicSettings, RemakeJob, RemakeOptions, Subscription, UpdateCheckResult, VideoItem } from "../shared/types.ts";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const text = await response.text();
  let data: unknown = {};
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  if (!response.ok) {
    const message = typeof data === "object" && data && "error" in data ? String(data.error) : `请求失败（${response.status}）`;
    throw new Error(message);
  }
  return data as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
  body: body !== undefined ? JSON.stringify(body) : undefined,
});

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  model?: string;
  reply?: string;
  contextLimit?: number;
  error?: string;
}

export const api = {
  health: () => request<Health>("/api/health"),
  dependencies: () => request<DependenciesStatus>("/api/dependencies"),
  checkUpdate: () => request<UpdateCheckResult>("/api/update/check"),
  installDependency: (name: DependencyName) => request<DependencyStatus>(`/api/dependencies/${name}/install`, json("POST")),
  job: (id: string) => request<import("../shared/types.ts").JobProgress | null>(`/api/jobs/${id}`),
  videos: () => request<VideoItem[]>("/api/videos"),
  video: (id: string) => request<VideoItem>(`/api/videos/${id}`),
  import: (input: string) => request<VideoItem>("/api/videos/import", json("POST", { input })),
  upload: (file: File, options: { platform?: "channels"; sourceUrl?: string; tags?: string[] } = {}) => {
    const body = new FormData();
    body.append("video", file);
    if (options.platform) body.append("platform", options.platform);
    if (options.sourceUrl) body.append("sourceUrl", options.sourceUrl);
    if (options.tags?.length) body.append("tags", options.tags.join("，"));
    return request<VideoItem>("/api/videos/upload", { method: "POST", body });
  },
  importRecording: (id: string, file: File) => {
    const body = new FormData();
    body.append("video", file);
    return request<VideoItem>(`/api/videos/${id}/recording`, { method: "POST", body });
  },
  patch: (id: string, patch: Partial<VideoItem>) => request<VideoItem>(`/api/videos/${id}`, json("PATCH", patch)),
  remove: (id: string) => request<{ ok: boolean }>(`/api/videos/${id}`, json("DELETE")),
  retry: (id: string) => request<VideoItem>(`/api/videos/${id}/retry`, json("POST")),
  transcribe: (id: string) => request<VideoItem>(`/api/videos/${id}/transcribe`, json("POST")),
  analyze: (id: string) => request<VideoItem>(`/api/videos/${id}/analyze`, json("POST")),
  openCommentsBrowser: (id: string) => request<{ spaceId: number; title: string; url: string }>(`/api/videos/${id}/comments/browser/start`, json("POST")),
  collectCommentsBrowser: (id: string) => request<VideoItem>(`/api/videos/${id}/comments/browser/collect`, json("POST")),
  closeCommentsBrowser: (id: string) => request<{ ok: boolean }>(`/api/videos/${id}/comments/browser/close`, json("POST")),
  importComments: (id: string, text: string) => request<VideoItem>(`/api/videos/${id}/comments/import`, json("POST", { text })),
  viewpoints: (id: string) => request<VideoItem>(`/api/videos/${id}/viewpoints`),
  selectViewpoints: (id: string, includedIds: string[]) => request<VideoItem>(`/api/videos/${id}/viewpoints`, json("PATCH", { includedIds })),
  addCustomViewpoints: (id: string, text: string) => request<VideoItem>(`/api/videos/${id}/viewpoints/custom`, json("POST", { text })),
  suggestViewpoints: (id: string) => request<VideoItem>(`/api/videos/${id}/viewpoints/suggest`, json("POST")),
  saveViewpointRewrite: (id: string, viewpointId: string, content: string) => request<VideoItem>(`/api/videos/${id}/viewpoints/${viewpointId}/rewrite`, json("POST", { content })),
  aiRewriteViewpoint: (id: string, viewpointId: string, content = "") => request<{ content: string }>(`/api/videos/${id}/viewpoints/${viewpointId}/ai-rewrite`, json("POST", { content })),
  createScript: (id: string, input: { topic: string; audience: string; tone: string; targetChars: number; viewpointIds: string[]; replacements?: Record<string, string> }) => request<VideoItem>(`/api/videos/${id}/scripts`, json("POST", input)),
  updateScript: (id: string, scriptId: string, input: Record<string, unknown>) => request<VideoItem>(`/api/videos/${id}/scripts/${scriptId}`, json("PATCH", input)),
  reviewScript: (id: string, scriptId: string) => request<VideoItem>(`/api/videos/${id}/scripts/${scriptId}/review`, json("POST")),
  deleteScript: (id: string, scriptId: string) => request<VideoItem>(`/api/videos/${id}/scripts/${scriptId}`, json("DELETE")),
  chat: (id: string) => request<ChatMessage[]>(`/api/videos/${id}/chat`),
  ask: (id: string, question: string) => request<{ answer: string; messages: ChatMessage[] }>(`/api/videos/${id}/ask`, json("POST", { question })),
  clearChat: (id: string) => request<{ ok: boolean }>(`/api/videos/${id}/chat`, json("DELETE")),
  settings: () => request<PublicSettings>("/api/settings"),
  saveSettings: (settings: Record<string, unknown>) => request<PublicSettings>("/api/settings", json("PUT", settings)),
  authorizeYuanbao: () => request<{ ok: boolean; settings: PublicSettings }>("/api/channels/authorize", json("POST", {})),
  testConnection: (settings: Record<string, unknown>) => request<ConnectionTestResult>("/api/settings/test", json("POST", settings)),
  reviewRules: () => request<{ rules: LocalReviewRule[] }>("/api/review-rules"),
  saveReviewRules: (rules: LocalReviewRule[]) => request<{ rules: LocalReviewRule[] }>("/api/review-rules", json("PUT", { rules })),
  resetReviewRules: () => request<{ rules: LocalReviewRule[] }>("/api/review-rules/reset", json("POST")),
  writingSettings: () => request<{ tone: string; audience: string; targetChars: number; templateId: string }>("/api/writing-settings"),
  saveWritingSettings: (input: { tone: string; audience: string; targetChars: number; templateId?: string }) => request<{ tone: string; audience: string; targetChars: number; templateId: string }>("/api/writing-settings", json("PUT", input)),
  resetWritingSettings: () => request<{ tone: string; audience: string; targetChars: number; templateId: string }>("/api/writing-settings/reset", json("POST")),
  aiRules: () => request<{ suggestViewpointsPrompt: string; rewriteViewpointPrompt: string }>("/api/ai-rules"),
  saveAiRules: (input: { suggestViewpointsPrompt: string; rewriteViewpointPrompt: string }) => request<{ suggestViewpointsPrompt: string; rewriteViewpointPrompt: string }>("/api/ai-rules", json("PUT", input)),
  resetAiRules: () => request<{ suggestViewpointsPrompt: string; rewriteViewpointPrompt: string }>("/api/ai-rules/reset", json("POST")),
  subscriptions: () => request<Subscription[]>("/api/subscriptions"),
  createSubscription: (input: { url: string; autoImport?: boolean; tags?: string[]; collection?: string; intervalMinutes?: number }) =>
    request<Subscription>("/api/subscriptions", json("POST", input)),
  updateSubscription: (id: string, patch: { enabled?: boolean; autoImport?: boolean; tags?: string[]; collection?: string; intervalMinutes?: number }) =>
    request<Subscription>(`/api/subscriptions/${id}`, json("PATCH", patch)),
  deleteSubscription: (id: string) => request<{ ok: boolean }>(`/api/subscriptions/${id}`, json("DELETE")),
  checkSubscription: (id: string) => request<{ subscription: Subscription; newCount: number; importedCount: number }>(`/api/subscriptions/${id}/check`, json("POST")),
  importSubscription: (id: string, ids?: string[]) => request<{ subscription: Subscription; videos: VideoItem[] }>(`/api/subscriptions/${id}/import`, json("POST", { ids })),
  remakeOptions: () => request<RemakeOptions>("/api/remakes/options"),
  videoRemakes: (id: string) => request<RemakeJob[]>(`/api/videos/${id}/remakes`),
  createRemake: (id: string, input: { scriptId?: string | null; aspect?: string; note?: string; driver?: string }) =>
    request<RemakeJob>(`/api/videos/${id}/remake`, json("POST", input)),
  runRemake: (jobId: string, driver?: string) => request<RemakeJob>(`/api/remakes/${jobId}/run`, json("POST", { driver })),
  cancelRemake: (jobId: string) => request<RemakeJob>(`/api/remakes/${jobId}/cancel`, json("POST")),
  deleteRemake: (jobId: string) => request<{ ok: boolean }>(`/api/remakes/${jobId}`, json("DELETE")),
  remakeLog: (jobId: string) => request<{ log: string }>(`/api/remakes/${jobId}/log`),
  insights: () => request<InsightsReport>("/api/insights"),
  insightsSummary: () => request<{ summary: NonNullable<InsightsReport["summary"]> }>("/api/insights/summary", json("POST")),
  enrichVideo: (id: string) => request<VideoItem>(`/api/videos/${id}/enrich`, json("POST")),
  enrichDouyin: () => request<{ total: number; updated: number; results: { id: string; ref: string; ok: boolean; error?: string }[] }>("/api/enrich/douyin", json("POST")),
};

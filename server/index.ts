import express from "express";
import multer from "multer";
import path from "node:path";
import { createReadStream } from "node:fs";
import { readdir, stat, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { store, MEDIA_DIR } from "./store.ts";
import { detectPlatform, errorMessage, expandProcessPath, extractUrl, uid, commandExists } from "./util.ts";
import { cancelPipeline, runAnalysis, runTranscription, startPipeline } from "./pipeline.ts";
import { completeJob, failJob, getJob, startJob } from "./jobs.ts";
import { askVideo, testAiConnection } from "./ai.ts";
import { closeCommentBrowser, collectVisibleComments, openCommentBrowser } from "./browserComments.ts";
import { buildCommentTopics, parseCommentText } from "./comments.ts";
import { enrichDouyinVideo } from "./douyinMeta.ts";
import { backfillSignals, buildInsights, generateInsightsSummary, readInsightSummary } from "./insights.ts";
import { publicSettings, updateSettings } from "./settings.ts";
import { getWritingSettings, resetWritingSettings, updateWritingSettings } from "./writingSettings.ts";
import { getAiRules, resetAiRules, updateAiRules } from "./aiRules.ts";
import { toMarkdown, toSrt } from "./exporters.ts";
import { makeCover, normalizeRecording, probeDuration } from "./media.ts";
import { generateScript, reviewScript, scriptToMarkdown } from "./scripts.ts";
import { getReviewRules, resetReviewRules, updateReviewRules } from "./reviewRules.ts";
import { addCustomViewpoints, aiRewriteViewpoint, ensureViewpoints, judgeCommentViewpoints, saveViewpointRewrite, setViewpointSelection, suggestViewpoints } from "./viewpoints.ts";
import type { ChatMessage, Subscription, VideoItem, VideoMetrics } from "../shared/types.ts";
import { createVideoFromLink } from "./ingest.ts";
import { clampInterval, subscriptions } from "./subscriptions.ts";
import { checkDouyinSubscription, createDouyinSubscription, importSubscriptionItems } from "./subscriptionService.ts";
import { startScheduler } from "./scheduler.ts";
import { detectProviders } from "./providers.ts";
import { detectBrowserInstalled } from "./browser.ts";
import { authorizeYuanbao } from "./channels.ts";
import { getDependenciesStatus, startDependencyInstall } from "./dependencies.ts";
import { checkForUpdate } from "./update.ts";

const app = express();
const port = Number(process.env.PORT || 8799);
const upload = multer({ dest: MEDIA_DIR, limits: { fileSize: 500 * 1024 * 1024 } });
app.use(express.json({ limit: "3mb" }));

app.get("/api/jobs/:id", (req, res) => res.json(getJob(req.params.id)));

app.get("/api/health", async (_req, res) => {
  const [ytDlp, ffmpeg, localAsr, browserAvailable, providers] = await Promise.all([
    commandExists("yt-dlp"),
    commandExists("ffmpeg"),
    commandExists("coli"),
    detectBrowserInstalled(),
    detectProviders(),
  ]);
  res.json({ ok: true, ytDlp, ffmpeg, localAsr, browserAvailable, providers, settings: await publicSettings() });
});

app.get("/api/update/check", async (_req, res) => res.json(await checkForUpdate()));

app.get("/api/dependencies", async (_req, res) => res.json(await getDependenciesStatus()));

app.post("/api/dependencies/:name/install", async (req, res) => {
  const name = req.params.name;
  if (name !== "ffmpeg" && name !== "coli") return res.status(400).json({ error: "不支持的依赖" });
  res.status(202).json(await startDependencyInstall(name));
});

app.get("/api/videos", (_req, res) => res.json(store.list()));
app.get("/api/videos/:id", (req, res) => res.json(store.get(req.params.id)));

app.post("/api/videos/import", async (req, res) => {
  const input = String(req.body.input || "").trim();
  const video = await createVideoFromLink(input, {
    tags: Array.isArray(req.body.tags) ? req.body.tags.map(String) : [],
    collection: req.body.collection ? String(req.body.collection) : undefined,
  });
  res.status(202).json(video);
});

app.post("/api/videos/upload", upload.single("video"), async (req, res) => {
  if (!req.file) throw Object.assign(new Error("请选择一个视频文件"), { status: 400 });
  const id = uid();
  const originalName = Buffer.from(req.file.originalname, "latin1").toString("utf8");
  const extension = path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, "") || ".mp4";
  const mediaPath = path.join(MEDIA_DIR, `${id}${extension}`);
  await import("node:fs/promises").then(({ rename }) => rename(req.file!.path, mediaPath));
  try {
    const duration = await probeDuration(mediaPath);
    const now = new Date().toISOString();
    const video: VideoItem = {
      id, ref: `BV–${String(store.list().length + 1).padStart(4, "0")}`,
      title: String(req.body.title || originalName.replace(/\.[^.]+$/, "")), author: String(req.body.author || "本地上传"),
      platform: req.body.sourceUrl ? detectPlatform(String(req.body.sourceUrl)) : req.body.platform === "channels" ? "channels" : "local",
      sourceUrl: req.body.sourceUrl ? extractUrl(String(req.body.sourceUrl)) : undefined,
      mediaPath, coverPath: await makeCover(mediaPath, id, duration).catch(() => undefined), duration,
      importedAt: now, updatedAt: now, status: "ready", favorite: false,
      tags: String(req.body.tags || "").split(/[,，]/).map((tag) => tag.trim()).filter(Boolean).slice(0, 12),
      collection: String(req.body.collection || "待研究"), notes: "", transcript: [], comments: [], metrics: {},
    };
    await store.put(video);
    startPipeline(id, false);
    res.status(202).json(video);
  } catch (error) {
    await unlink(mediaPath).catch(() => undefined);
    throw error;
  }
});

app.post("/api/videos/:id/recording", upload.single("video"), async (req, res) => {
  if (!req.file) throw Object.assign(new Error("请选择一段录屏"), { status: 400 });
  const video = store.get(String(req.params.id));
  let mediaPath = req.file.path;
  try {
    mediaPath = await normalizeRecording(req.file.path, video.id);
    const duration = await probeDuration(mediaPath);
    const coverPath = video.coverPath || await makeCover(mediaPath, video.id, duration).catch(() => undefined);
    const next = await store.patch(video.id, { mediaPath, coverPath, duration, status: "ready", error: undefined });
    startPipeline(video.id, false);
    res.status(202).json(next);
  } catch (error) {
    await unlink(mediaPath).catch(() => undefined);
    await unlink(req.file.path).catch(() => undefined);
    throw error;
  }
});

app.patch("/api/videos/:id", async (req, res) => {
  const allowed = ["title", "author", "favorite", "tags", "collection", "notes"] as const;
  const patch: Record<string, unknown> = {};
  for (const key of allowed) if (req.body[key] !== undefined) patch[key] = req.body[key];
  res.json(await store.patch(req.params.id, patch));
});

app.delete("/api/videos/:id", async (req, res) => {
  cancelPipeline(req.params.id);
  const video = await store.remove(req.params.id);
  const files = await readdir(MEDIA_DIR).catch(() => [] as string[]);
  await Promise.all(files.filter((file) => file.startsWith(`${video.id}.`) || file.startsWith(video.id)).map((file) => unlink(path.join(MEDIA_DIR, file)).catch(() => undefined)));
  res.json({ ok: true });
});

app.post("/api/videos/:id/retry", (req, res) => { startPipeline(req.params.id, !store.get(req.params.id).mediaPath); res.status(202).json(store.get(req.params.id)); });
app.post("/api/videos/:id/transcribe", (req, res) => {
  const id = req.params.id;
  void runTranscription(id).catch(() => undefined);
  res.status(202).json(store.get(id));
});
app.post("/api/videos/:id/analyze", (req, res) => {
  const id = req.params.id;
  void runAnalysis(id).catch(() => undefined);
  res.status(202).json(store.get(id));
});

app.post("/api/videos/:id/comments/import", async (req, res) => {
  const video = store.get(req.params.id);
  const parsed = parseCommentText(String(req.body.text || ""));
  const commentsMeta = { fetchedAt: new Date().toISOString(), source: "手动导入", total: parsed.comments.length + parsed.filtered, filtered: parsed.filtered };
  const analysis = video.analysis ? { ...video.analysis, commentTopics: buildCommentTopics(parsed.comments) } : undefined;
  res.json(await store.patch(video.id, { comments: parsed.comments, commentsMeta, analysis }));
});

app.post("/api/videos/:id/comments/browser/start", async (req, res) => {
  res.json(await openCommentBrowser(store.get(req.params.id)));
});

app.post("/api/videos/:id/comments/browser/collect", async (req, res) => {
  const video = store.get(req.params.id);
  const result = await collectVisibleComments(video);
  const commentsMeta = { fetchedAt: new Date().toISOString(), source: result.source, total: result.total, filtered: result.filtered };
  const analysis = video.analysis ? { ...video.analysis, commentTopics: buildCommentTopics(result.comments) } : undefined;
  res.json(await store.patch(video.id, { comments: result.comments, commentsMeta, analysis }));
});

app.post("/api/videos/:id/comments/browser/close", async (req, res) => {
  await closeCommentBrowser(req.params.id);
  res.json({ ok: true });
});

app.post("/api/videos/:id/enrich", async (req, res) => {
  const video = store.get(req.params.id);
  if (video.platform !== "douyin") throw Object.assign(new Error("目前只支持刷新抖音素材的公开互动数据与评论"), { status: 400 });
  const patch = await enrichDouyinVideo(video);
  const analysis = video.analysis && patch.comments ? { ...video.analysis, commentTopics: buildCommentTopics(patch.comments) } : undefined;
  res.json(await store.patch(video.id, { ...patch, analysis }));
});

app.post("/api/enrich/douyin", async (_req, res) => {
  const targets = store.list().filter((video) => video.platform === "douyin" && video.sourceUrl && !video.isDemo);
  const results: { id: string; ref: string; ok: boolean; metrics?: VideoMetrics; comments?: number; error?: string }[] = [];
  for (const video of targets) {
    try {
      const patch = await enrichDouyinVideo(video);
      const analysis = video.analysis && patch.comments ? { ...video.analysis, commentTopics: buildCommentTopics(patch.comments) } : undefined;
      const next = await store.patch(video.id, { ...patch, analysis });
      results.push({ id: video.id, ref: video.ref, ok: true, metrics: next.metrics, comments: next.comments.length });
    } catch (error) {
      results.push({ id: video.id, ref: video.ref, ok: false, error: errorMessage(error) });
    }
    await new Promise((resolve) => setTimeout(resolve, 900));
  }
  res.json({ total: targets.length, updated: results.filter((item) => item.ok).length, results });
});

app.get("/api/insights", async (_req, res) => {
  const report = buildInsights();
  report.summary = await readInsightSummary();
  res.json(report);
});

app.post("/api/insights/summary", async (_req, res) => {
  res.json({ summary: await generateInsightsSummary() });
});

app.post("/api/signals/backfill", async (_req, res) => {
  res.json({ updated: await backfillSignals() });
});

app.get("/api/videos/:id/chat", (req, res) => res.json(store.getChat(req.params.id)));
app.delete("/api/videos/:id/chat", async (req, res) => { await store.clearChat(req.params.id); res.json({ ok: true }); });
app.post("/api/videos/:id/ask", async (req, res) => {
  const question = String(req.body.question || "").trim();
  if (!question) throw Object.assign(new Error("请输入问题"), { status: 400 });
  const video = store.get(req.params.id);
  if (!video.transcript.length) throw Object.assign(new Error("需要先有字幕才能问答"), { status: 409 });
  const answer = await askVideo(video, store.getChat(video.id), question);
  const now = new Date().toISOString();
  const messages: ChatMessage[] = [
    { id: uid(), role: "user", content: question, createdAt: now },
    { id: uid(), role: "assistant", content: answer, createdAt: new Date().toISOString() },
  ];
  await store.addChat(video.id, messages);
  res.json({ answer, messages: store.getChat(video.id) });
});

app.get("/api/videos/:id/export", (req, res) => {
  const video = store.get(req.params.id);
  const format = String(req.query.format || "markdown");
  if (format === "srt") {
    res.type("text/plain; charset=utf-8").attachment(`${video.ref}-字幕.srt`).send(toSrt(video.transcript));
  } else if (format === "json") {
    res.type("application/json; charset=utf-8").attachment(`${video.ref}-分析.json`).send(JSON.stringify(video, null, 2));
  } else {
    res.type("text/markdown; charset=utf-8").attachment(`${video.ref}-拆解.md`).send(toMarkdown(video));
  }
});

app.get("/api/videos/:id/viewpoints", async (req, res) => {
  const judged = await judgeCommentViewpoints(store.get(req.params.id));
  res.json(await ensureViewpoints(judged));
});
app.patch("/api/videos/:id/viewpoints", async (req, res) => {
  const includedIds = Array.isArray(req.body.includedIds) ? req.body.includedIds.map(String) : [];
  res.json(await setViewpointSelection(store.get(req.params.id), includedIds));
});
app.post("/api/videos/:id/viewpoints/custom", async (req, res) => {
  res.json(await addCustomViewpoints(store.get(req.params.id), String(req.body.text || "")));
});
app.post("/api/videos/:id/viewpoints/suggest", async (req, res) => {
  res.json(await suggestViewpoints(store.get(req.params.id)));
});
app.post("/api/videos/:id/viewpoints/:viewpointId/rewrite", async (req, res) => {
  res.json(await saveViewpointRewrite(store.get(req.params.id), req.params.viewpointId, String(req.body.content ?? "")));
});
app.post("/api/videos/:id/viewpoints/:viewpointId/ai-rewrite", async (req, res) => {
  res.json({ content: await aiRewriteViewpoint(store.get(req.params.id), req.params.viewpointId, String(req.body?.content ?? "")) });
});

app.post("/api/videos/:id/scripts", async (req, res) => {
  const video = await ensureViewpoints(store.get(req.params.id));
  const topic = String(req.body.topic || "").trim();
  if (!topic) throw Object.assign(new Error("先填写这条脚本要讲的选题"), { status: 400 });
  const targetChars = Math.max(200, Math.min(2000, Number(req.body.targetChars) || 700));
  const replacements = req.body.replacements && typeof req.body.replacements === "object"
    ? Object.fromEntries(Object.entries(req.body.replacements as Record<string, unknown>).map(([key, value]) => [String(key), String(value ?? "")]))
    : undefined;
  const script = await generateScript(video, {
    topic,
    audience: String(req.body.audience || "对这个主题感兴趣的目标观众").trim(),
    tone: String(req.body.tone || "自然口语、直接、有具体信息").trim(),
    targetChars,
    viewpointIds: Array.isArray(req.body.viewpointIds) ? req.body.viewpointIds.map(String) : undefined,
    replacements,
  });
  res.status(201).json(await store.patch(video.id, { scripts: [script, ...(video.scripts || [])] }));
});

app.patch("/api/videos/:id/scripts/:scriptId", async (req, res) => {
  const video = store.get(req.params.id);
  const scripts = [...(video.scripts || [])];
  const index = scripts.findIndex((script) => script.id === req.params.scriptId);
  if (index < 0) throw Object.assign(new Error("脚本不存在"), { status: 404 });
  const current = scripts[index];
  const paragraphs = Array.isArray(req.body.paragraphs) ? req.body.paragraphs : current.paragraphs;
  const targetChars = typeof req.body.targetChars === "number" && Number.isFinite(req.body.targetChars)
    ? Math.round(Math.max(200, Math.min(2000, req.body.targetChars)))
    : current.targetChars;
  const audience = typeof req.body.audience === "string" && req.body.audience.trim() ? req.body.audience.trim().slice(0, 200) : current.audience;
  const tone = typeof req.body.tone === "string" && req.body.tone.trim() ? req.body.tone.trim().slice(0, 200) : current.tone;
  const contentChanged = JSON.stringify(paragraphs) !== JSON.stringify(current.paragraphs)
    || targetChars !== current.targetChars || audience !== current.audience || tone !== current.tone;
  scripts[index] = {
    ...current,
    topic: typeof req.body.topic === "string" ? req.body.topic : current.topic,
    audience,
    tone,
    targetChars,
    paragraphs,
    updatedAt: new Date().toISOString(),
    review: contentChanged ? undefined : current.review,
  };
  res.json(await store.patch(video.id, { scripts }));
});

app.delete("/api/videos/:id/scripts/:scriptId", async (req, res) => {
  const video = store.get(req.params.id);
  const scripts = (video.scripts || []).filter((script) => script.id !== req.params.scriptId);
  if (scripts.length === (video.scripts || []).length) throw Object.assign(new Error("脚本不存在"), { status: 404 });
  res.json(await store.patch(video.id, { scripts }));
});

app.post("/api/videos/:id/scripts/:scriptId/review", async (req, res) => {
  const video = store.get(req.params.id);
  const scripts = [...(video.scripts || [])];
  const index = scripts.findIndex((script) => script.id === req.params.scriptId);
  if (index < 0) throw Object.assign(new Error("脚本不存在"), { status: 404 });
  const review = await reviewScript(video, scripts[index]);
  scripts[index] = { ...scripts[index], review, updatedAt: new Date().toISOString() };
  res.json(await store.patch(video.id, { scripts }));
});

app.get("/api/videos/:id/scripts/:scriptId/export", (req, res) => {
  const video = store.get(req.params.id);
  const script = video.scripts?.find((item) => item.id === req.params.scriptId);
  if (!script) throw Object.assign(new Error("脚本不存在"), { status: 404 });
  res.type("text/markdown; charset=utf-8").attachment(`${script.topic}-脚本.md`).send(scriptToMarkdown(video, script));
});

app.get("/api/subscriptions", (_req, res) => res.json(subscriptions.list()));

app.post("/api/subscriptions", async (req, res) => {
  const body = req.body || {};
  const input = String(body.url || body.input || "").trim();
  const rawTags = Array.isArray(body.tags) ? body.tags : String(body.tags || "").split(/[,，]/);
  const sub = await createDouyinSubscription(input, {
    autoImport: body.autoImport === true,
    intervalMinutes: body.intervalMinutes,
    tags: rawTags.map(String),
    collection: typeof body.collection === "string" ? body.collection : undefined,
  });
  res.status(201).json(sub);
});

app.patch("/api/subscriptions/:id", async (req, res) => {
  const body = req.body || {};
  const patch: Partial<Subscription> = {};
  if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
  if (typeof body.autoImport === "boolean") patch.autoImport = body.autoImport;
  if (body.intervalMinutes !== undefined) patch.intervalMinutes = clampInterval(body.intervalMinutes);
  if (Array.isArray(body.tags)) {
    const tags: string[] = (body.tags as unknown[]).map(String).map((tag) => tag.trim()).filter(Boolean);
    patch.tags = [...new Set(tags)].slice(0, 12);
  }
  if (typeof body.collection === "string" && body.collection.trim()) patch.collection = body.collection.trim().slice(0, 40);
  res.json(await subscriptions.patch(req.params.id, patch));
});

app.delete("/api/subscriptions/:id", async (req, res) => {
  await subscriptions.remove(req.params.id);
  res.json({ ok: true });
});

app.post("/api/subscriptions/:id/check", async (req, res) => {
  res.json(await checkDouyinSubscription(req.params.id));
});

app.post("/api/subscriptions/:id/import", async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : undefined;
  res.json(await importSubscriptionItems(req.params.id, ids));
});

app.get("/api/settings", async (_req, res) => res.json(await publicSettings()));
app.put("/api/settings", async (req, res) => res.json(await updateSettings(req.body)));
app.post("/api/channels/authorize", async (_req, res) => {
  try {
    const cookie = await authorizeYuanbao();
    const settings = await updateSettings({ yuanbaoCookie: cookie });
    res.json({ ok: true, settings });
  } catch (error) {
    res.status(400).json({ error: errorMessage(error) });
  }
});
app.post("/api/settings/test", async (req, res) => res.json(await testAiConnection(req.body || {})));

app.get("/api/review-rules", async (_req, res) => res.json({ rules: await getReviewRules() }));
app.put("/api/review-rules", async (req, res) => res.json({ rules: await updateReviewRules(req.body?.rules) }));
app.post("/api/review-rules/reset", async (_req, res) => res.json({ rules: await resetReviewRules() }));
app.get("/api/writing-settings", async (_req, res) => res.json(await getWritingSettings()));
app.put("/api/writing-settings", async (req, res) => res.json(await updateWritingSettings(req.body)));
app.post("/api/writing-settings/reset", async (_req, res) => res.json(await resetWritingSettings()));
app.get("/api/ai-rules", async (_req, res) => res.json(await getAiRules()));
app.put("/api/ai-rules", async (req, res) => res.json(await updateAiRules(req.body)));
app.post("/api/ai-rules/reset", async (_req, res) => res.json(await resetAiRules()));

function safeMediaPath(id: string, kind: "video" | "cover"): string {
  const video = store.get(id);
  const mediaPath = kind === "video" ? video.mediaPath : video.coverPath;
  if (!mediaPath) throw Object.assign(new Error("文件不存在"), { status: 404 });
  const resolved = path.resolve(mediaPath);
  if (!resolved.startsWith(`${path.resolve(MEDIA_DIR)}${path.sep}`)) throw Object.assign(new Error("文件路径无效"), { status: 403 });
  return resolved;
}

app.get("/media/:id/cover", async (req, res) => {
  const file = safeMediaPath(req.params.id, "cover");
  res.type(path.extname(file) === ".png" ? "image/png" : "image/jpeg");
  createReadStream(file).pipe(res);
});

app.get("/media/:id/video", async (req, res) => {
  const file = safeMediaPath(req.params.id, "video");
  const info = await stat(file);
  const mime = path.extname(file) === ".webm" ? "video/webm" : path.extname(file) === ".mov" ? "video/quicktime" : "video/mp4";
  const range = req.headers.range;
  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    const start = match?.[1] ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
    if (start >= info.size || end < start) { res.status(416).set("Content-Range", `bytes */${info.size}`).end(); return; }
    res.status(206).set({ "Content-Range": `bytes ${start}-${end}/${info.size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1, "Content-Type": mime });
    createReadStream(file, { start, end }).pipe(res);
  } else {
    res.set({ "Content-Length": info.size, "Content-Type": mime, "Accept-Ranges": "bytes" });
    createReadStream(file).pipe(res);
  }
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = typeof error === "object" && error && "status" in error ? Number(error.status) : 500;
  res.status(Number.isFinite(status) ? status : 500).json({ error: errorMessage(error) });
});

expandProcessPath();
await store.init();
await subscriptions.init();
startScheduler();
const currentDir = path.dirname(fileURLToPath(import.meta.url));
if (process.env.NODE_ENV === "production" || process.env.SERVE_STATIC === "1") {
  const dist = process.env.VIRAL_STATIC_DIR || path.resolve(currentDir, "../dist");
  app.use(express.static(dist));
  app.use((req, res, next) => {
    if (req.path.startsWith("/api/") || req.path.startsWith("/media/")) return next();
    res.sendFile(path.join(dist, "index.html"));
  });
}
app.listen(port, "127.0.0.1", () => console.log(`爆款视频分析服务：http://127.0.0.1:${port}`));

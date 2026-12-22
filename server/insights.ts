import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { InsightsReport, InsightsVideoRow, VideoItem } from "../shared/types.ts";
import { completeChat } from "./ai.ts";
import { buildSignals } from "./signals.ts";
import { store, DATA_DIR } from "./store.ts";
import { cleanJson, errorMessage } from "./util.ts";

const SUMMARY_PATH = path.join(DATA_DIR, "insights.json");

export function engagementScore(video: VideoItem): number {
  const m = video.metrics || {};
  return Math.round((m.likes || 0) + (m.comments || 0) * 2 + (m.favorites || 0) * 3 + (m.shares || 0) * 4);
}

function topEntries(counts: Map<string, number>, limit = 12) {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([name, count]) => ({ name, count }));
}

function bump(map: Map<string, number>, key: string, by = 1) {
  if (!key) return;
  map.set(key, (map.get(key) || 0) + by);
}

function hookFamily(type: string): string {
  if (/冲突|反差|反常识|争议/.test(type)) return "冲突 / 反差";
  if (/成果|结果|利益|收益|赚钱|价值|数字/.test(type)) return "利益 / 结果";
  if (/痛点|共鸣|人群|身份/.test(type)) return "痛点 / 人群";
  if (/假设|情境|故事/.test(type)) return "故事 / 情境";
  if (/好奇|悬念|疑问|提问/.test(type)) return "好奇 / 悬念";
  return "其他";
}

export function buildInsights(): InsightsReport {
  const videos = store.list().filter((video) => video.analysis && !video.isDemo);
  const hookTypes = new Map<string, number>();
  const hookFamilies = new Map<string, number>();
  const hookStrengths = new Map<string, number>();
  const topics = new Map<string, number>();
  const techniques = new Map<string, number>();
  const totals = { videos: 0, likes: 0, comments: 0, favorites: 0, shares: 0, plays: 0 };
  const rows: InsightsVideoRow[] = [];
  for (const video of videos) {
    const analysis = video.analysis!;
    const signals = analysis.signals || buildSignals(video.transcript, video.duration);
    bump(hookTypes, analysis.hook?.type || "未标注");
    bump(hookFamilies, hookFamily(analysis.hook?.type || ""));
    bump(hookStrengths, analysis.hook?.strength || "未标注");
    bump(topics, signals.topic);
    for (const tag of signals.techniques) bump(techniques, tag);
    const m = video.metrics || {};
    if (m.likes !== undefined || m.favorites !== undefined || m.shares !== undefined || m.comments !== undefined) {
      totals.videos += 1;
      totals.likes += m.likes || 0;
      totals.comments += m.comments || 0;
      totals.favorites += m.favorites || 0;
      totals.shares += m.shares || 0;
      totals.plays += m.plays || 0;
    }
    rows.push({
      id: video.id, ref: video.ref, title: video.title, author: video.author, platform: video.platform,
      duration: video.duration, hookType: analysis.hook?.type || "未标注", hookStrength: analysis.hook?.strength || "未标注",
      topic: signals.topic, beats: analysis.beats.length, charsPerSecond: signals.charsPerSecond,
      techniques: signals.techniques, metrics: m, engagementScore: engagementScore(video),
      commentCount: video.comments.length,
      commentDigest: video.comments.slice(0, 3).map((comment) => comment.text.slice(0, 60)),
    });
  }
  rows.sort((a, b) => b.engagementScore - a.engagementScore);
  const withMetrics = rows.filter((row) => row.engagementScore > 0);
  const avg = (list: number[]) => list.length ? Math.round(list.reduce((sum, value) => sum + value, 0) / list.length * 10) / 10 : 0;
  return {
    generatedAt: new Date().toISOString(),
    total: store.list().length,
    analyzed: videos.length,
    hookTypes: topEntries(hookTypes),
    hookFamilies: topEntries(hookFamilies),
    hookStrengths: topEntries(hookStrengths),
    topics: topEntries(topics),
    techniques: topEntries(techniques),
    averages: {
      duration: avg(videos.map((video) => video.duration)),
      beats: avg(videos.map((video) => video.analysis!.beats.length)),
      charsPerSecond: avg(videos.map((video) => (video.analysis!.signals || buildSignals(video.transcript, video.duration)).charsPerSecond)),
      engagementScore: avg(withMetrics.map((row) => row.engagementScore)),
    },
    metrics: totals,
    videos: rows,
  };
}

export async function backfillSignals(): Promise<number> {
  let updated = 0;
  for (const video of store.list()) {
    if (!video.analysis || video.analysis.signals || !video.transcript.length) continue;
    await store.patch(video.id, { analysis: { ...video.analysis, signals: buildSignals(video.transcript, video.duration) } });
    updated += 1;
  }
  return updated;
}

const SUMMARY_SYSTEM = `你是短视频内容研究编辑。下面是素材库里多条已拆解爆款视频的横向数据（部分含公开互动数据，部分没有；没有数据的不要参与比较，也不要编造）。
请只依据给定数据，提炼跨视频的共性规律与差异，不承诺“必爆”，不把相关性说成因果。
输出严格 JSON：
{"findings":["3-5条跨视频共性或差异，指出支撑它的素材数量或具体标题"],"patterns":["2-4条可复用的结构/选题规律"],"cautions":["2-3条数据局限或反例提醒"]}
所有字符串内部引用统一用中文引号「」，不要出现未转义的英文双引号，不要输出 JSON 以外的文字。`;

export async function generateInsightsSummary(): Promise<InsightsReport["summary"]> {
  const report = buildInsights();
  const rows = report.videos.slice(0, 24).map((row) => ({
    标题: row.title.slice(0, 40),
    平台: row.platform,
    时长秒: Math.round(row.duration),
    钩子类型: row.hookType,
    钩子强度: row.hookStrength,
    选题: row.topic,
    结构段数: row.beats,
    语速字每秒: row.charsPerSecond,
    话术标签: row.techniques.join("、"),
    点赞: row.metrics.likes ?? null,
    评论: row.metrics.comments ?? null,
    收藏: row.metrics.favorites ?? null,
    转发: row.metrics.shares ?? null,
    互动指数: row.engagementScore || null,
    评论样本: row.commentDigest,
  }));
  const payload = {
    素材总数: report.total,
    已拆解数: report.analyzed,
    钩子类型分布: report.hookTypes,
    钩子归类: report.hookFamilies,
    钩子强度分布: report.hookStrengths,
    选题分布: report.topics,
    话术标签分布: report.techniques,
    平均值: report.averages,
    互动合计: report.metrics,
    素材明细: rows,
  };
  let text: string;
  let engine = "AI 横向提炼";
  let warning: string | undefined;
  try {
    const raw = await completeChat(SUMMARY_SYSTEM, JSON.stringify(payload, null, 1), true);
    const parsed = cleanJson(raw) as { findings?: unknown[]; patterns?: unknown[]; cautions?: unknown[] };
    const findings = Array.isArray(parsed.findings) ? parsed.findings.map(String).filter(Boolean) : [];
    const patterns = Array.isArray(parsed.patterns) ? parsed.patterns.map(String).filter(Boolean) : [];
    const cautions = Array.isArray(parsed.cautions) ? parsed.cautions.map(String).filter(Boolean) : [];
    if (!findings.length && !patterns.length) throw new Error("模型没有返回有效结论");
    text = JSON.stringify({ findings, patterns, cautions });
  } catch (error) {
    // 模型不可用时退回确定性摘要，保证页面仍可阅读。
    engine = "本地规则摘要";
    warning = `AI 提炼未完成，已保留规则摘要：${errorMessage(error)}`;
    const top = report.videos.filter((row) => row.engagementScore > 0).slice(0, 5);
    const findings = [
      `已拆解 ${report.analyzed} 条素材，其中 ${report.metrics.videos} 条拿到了公开互动数据。`,
      `最常见的钩子类型：${report.hookTypes.slice(0, 3).map((item) => `${item.name}（${item.count}）`).join("、") || "暂无"}。`,
      `高频话术标签：${report.techniques.slice(0, 4).map((item) => `${item.name}（${item.count}）`).join("、") || "暂无"}。`,
      top.length ? `互动指数前三：${top.map((row) => `${row.title.slice(0, 16)}（${row.engagementScore}）`).join("；")}。` : "暂无互动数据可排序。",
    ];
    const patterns = ["优先对照同选题下不同钩子类型的互动表现，而不是只凭单条结论。", "语速、结构段数与互动高低需结合素材类型解读，样本过少时不要下结论。"];
    const cautions = ["公开数据未做平台口径校正，点赞/收藏/转发权重为自定义互动指数，不等同于平台推荐结果。", "部分素材缺少互动数据或评论样本，横向对比时已按可用数据计算。"];
    text = JSON.stringify({ findings, patterns, cautions });
  }
  const summary: InsightsReport["summary"] = { text, engine, generatedAt: new Date().toISOString(), warning };
  await writeFile(SUMMARY_PATH, JSON.stringify(summary, null, 2), "utf8").catch(() => undefined);
  return summary;
}

export async function readInsightSummary(): Promise<InsightsReport["summary"] | undefined> {
  try {
    return JSON.parse(await readFile(SUMMARY_PATH, "utf8")) as InsightsReport["summary"];
  } catch { return undefined; }
}

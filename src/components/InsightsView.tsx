import { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Sparkles, TrendingUp } from "lucide-react";
import type { InsightsReport } from "../../shared/types.ts";
import { api } from "../api.ts";
import { clock } from "../format.ts";

interface Props { onOpen: (id: string) => void }

function compact(value?: number) {
  if (value === undefined || value === null || !Number.isFinite(value)) return "—";
  if (value >= 10000) return `${(value / 10000).toFixed(1)}万`;
  return value.toLocaleString();
}

function hookFamily(type: string): string {
  if (/冲突|反差|反常识|争议/.test(type)) return "冲突 / 反差";
  if (/成果|结果|利益|收益|赚钱|价值|数字/.test(type)) return "利益 / 结果";
  if (/痛点|共鸣|人群|身份/.test(type)) return "痛点 / 人群";
  if (/假设|情境|故事/.test(type)) return "故事 / 情境";
  if (/好奇|悬念|疑问|提问/.test(type)) return "好奇 / 悬念";
  return "其他";
}

interface SummaryBody { findings: string[]; patterns: string[]; cautions: string[] }

function parseSummary(text?: string): SummaryBody | null {
  if (!text) return null;
  try {
    const data = JSON.parse(text) as Partial<SummaryBody>;
    return {
      findings: Array.isArray(data.findings) ? data.findings.map(String) : [],
      patterns: Array.isArray(data.patterns) ? data.patterns.map(String) : [],
      cautions: Array.isArray(data.cautions) ? data.cautions.map(String) : [],
    };
  } catch { return null; }
}

function BarList({ title, hint, items, average }: { title: string; hint?: string; items: { name: string; count: number; avg?: number }[]; average?: string }) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return <section className="insight-card">
    <div className="insight-card-head"><h3>{title}</h3>{hint && <span>{hint}</span>}</div>
    {items.length ? <div className="bar-list">{items.map((item) => <div className="bar-row" key={item.name}>
      <span className="bar-name" title={item.name}>{item.name}</span>
      <span className="bar-track"><span className="bar-fill" style={{ width: `${Math.max(4, (item.count / max) * 100)}%` }} /></span>
      <span className="bar-value">{item.count}{average && item.avg !== undefined ? ` · ${average} ${item.avg}` : ""}</span>
    </div>)}</div> : <p className="inline-empty">暂无数据</p>}
  </section>;
}

export function InsightsView({ onOpen }: Props) {
  const [report, setReport] = useState<InsightsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [summarizing, setSummarizing] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    try { setReport(await api.insights()); setError(""); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const summarize = async () => {
    setSummarizing(true);
    setError("");
    try {
      await api.insightsSummary();
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setSummarizing(false); }
  };

  const summary = useMemo(() => parseSummary(report?.summary?.text), [report]);
  const familyPerformance = useMemo(() => {
    if (!report) return [];
    const groups = new Map<string, { count: number; scores: number[] }>();
    for (const row of report.videos) {
      const family = hookFamily(row.hookType);
      const group = groups.get(family) || { count: 0, scores: [] };
      group.count += 1;
      if (row.engagementScore > 0) group.scores.push(row.engagementScore);
      groups.set(family, group);
    }
    return [...groups.entries()].map(([name, group]) => ({
      name, count: group.count,
      avg: group.scores.length ? Math.round(group.scores.reduce((sum, value) => sum + value, 0) / group.scores.length) : undefined,
    })).sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1));
  }, [report]);

  if (loading && !report) return <main className="library-page insights-page"><div className="panel-empty"><Loader2 className="spin" size={28} /><h3>正在汇总素材库数据…</h3></div></main>;
  if (error && !report) return <main className="library-page insights-page"><div className="panel-empty"><h3>读取爆款对比失败</h3><p>{error}</p><button className="button secondary" onClick={() => void load()}><RefreshCw size={15} />重试</button></div></main>;
  if (!report) return null;

  const rated = report.videos.filter((row) => row.engagementScore > 0);
  return <main className="library-page insights-page">
    <header className="library-heading">
      <div><h1>爆款对比</h1><p>把已拆解的素材放在一起看：钩子类型、选题、话术与公开互动数据，找出共性而不是迷信单条结论。</p></div>
      <div className="library-ledger" aria-label="对比概览">
        <span><strong>{report.analyzed}</strong> 条已拆解</span>
        <span><strong>{report.metrics.videos}</strong> 条有互动数据</span>
        <span><strong>{compact(report.metrics.likes)}</strong> 总点赞</span>
      </div>
    </header>

    {error && <p className="inline-error">{error}</p>}

    <section className="insight-stats">
      <div><span>平均时长</span><strong>{Math.round(report.averages.duration)} 秒</strong></div>
      <div><span>平均结构段数</span><strong>{report.averages.beats} 段</strong></div>
      <div><span>平均语速</span><strong>{report.averages.charsPerSecond} 字/秒</strong></div>
      <div><span>平均互动指数</span><strong>{compact(report.averages.engagementScore)}</strong></div>
      <div><span>点赞 / 收藏 / 转发</span><strong>{compact(report.metrics.likes)} / {compact(report.metrics.favorites)} / {compact(report.metrics.shares)}</strong></div>
    </section>
    <p className="insight-note">互动指数 = 点赞×1 + 评论×2 + 收藏×3 + 转发×4，仅用于站内素材相对排序，不等同于平台推荐结果；缺少互动数据的素材不参与均值计算。</p>

    <section className="insight-summary">
      <div className="insight-summary-head">
        <div><h2>AI 共性提炼</h2><p>{report.summary ? `${report.summary.engine} · ${new Date(report.summary.generatedAt).toLocaleString("zh-CN")}` : "还没有生成跨视频结论"}</p></div>
        <button className="button primary" disabled={summarizing} onClick={() => void summarize()}><Sparkles size={16} />{summarizing ? "正在提炼…" : report.summary ? "重新提炼" : "提炼共性"}</button>
      </div>
      {report.summary?.warning && <p className="inline-warning">{report.summary.warning}</p>}
      {summary ? <div className="summary-columns">
        {summary.findings.length > 0 && <div><h4>共性发现</h4><ol>{summary.findings.map((item, index) => <li key={index}>{item}</li>)}</ol></div>}
        {summary.patterns.length > 0 && <div><h4>可复用规律</h4><ol>{summary.patterns.map((item, index) => <li key={index}>{item}</li>)}</ol></div>}
        {summary.cautions.length > 0 && <div><h4>数据局限</h4><ol>{summary.cautions.map((item, index) => <li key={index}>{item}</li>)}</ol></div>}
      </div> : <p className="inline-empty">点击「提炼共性」，让本地模型基于上面的分布与素材明细给出横向结论。</p>}
    </section>

    <div className="insight-grid">
      <BarList title="钩子类型 × 平均互动指数" hint="按归类合并" items={familyPerformance} average="均分" />
      <BarList title="选题分布" items={report.topics} />
      <BarList title="高频话术标签" hint="按出现素材数" items={report.techniques} />
      <BarList title="钩子强度分布" items={report.hookStrengths} />
    </div>

    <section className="insight-table-section">
      <div className="insight-card-head"><h3>素材横向明细</h3><span>{rated.length} 条有互动数据，按互动指数排序</span></div>
      {report.videos.length ? <div className="insight-table-wrap"><table className="insight-table">
        <thead><tr><th>排名</th><th>素材</th><th>钩子</th><th>选题</th><th>时长</th><th>段数</th><th>语速</th><th>互动指数</th><th>赞 / 藏 / 评 / 转</th><th>评论样本</th></tr></thead>
        <tbody>{report.videos.map((row, index) => <tr key={row.id} onClick={() => onOpen(row.id)} title="打开素材拆解">
          <td className="col-rank">{row.engagementScore > 0 ? index + 1 : "—"}</td>
          <td className="col-title"><strong>{row.title}</strong><span>{row.ref} · {row.author}</span></td>
          <td><span className="hook-chip">{row.hookType}</span><small>{row.hookStrength}</small></td>
          <td>{row.topic}</td>
          <td className="col-num">{row.duration ? clock(row.duration) : "—"}</td>
          <td className="col-num">{row.beats}</td>
          <td className="col-num">{row.charsPerSecond}</td>
          <td className="col-num strong">{row.engagementScore ? compact(row.engagementScore) : "—"}</td>
          <td className="col-num">{compact(row.metrics.likes)} / {compact(row.metrics.favorites)} / {compact(row.metrics.comments)} / {compact(row.metrics.shares)}</td>
          <td className="col-comment">{row.commentCount ? `${row.commentCount} 条` : "—"}</td>
        </tr>)}</tbody>
      </table></div> : <div className="panel-empty compact"><TrendingUp size={26} /><h3>还没有已拆解的素材</h3><p>先在素材库导入并完成拆解，再回来横向对比。</p></div>}
    </section>
  </main>;
}

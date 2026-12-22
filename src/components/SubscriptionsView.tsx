import { Check, CircleAlert, Clock3, ExternalLink, FileVideo, Heart, Loader2, Plus, RefreshCw, Rss, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Subscription } from "../../shared/types.ts";
import { api } from "../api.ts";
import { clock, compactNumber } from "../format.ts";

interface Props {
  subscriptions: Subscription[];
  onRefresh: () => Promise<void>;
  onImported: () => void;
  notify: (message: string) => void;
}

const INTERVAL_OPTIONS = [
  { value: 240, label: "每 4 小时" },
  { value: 360, label: "每 6 小时" },
  { value: 720, label: "每 12 小时" },
  { value: 1440, label: "每天" },
];

function checkedLabel(iso?: string): string {
  if (!iso) return "尚未检查";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "尚未检查";
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

export function SubscriptionsView({ subscriptions, onRefresh, onImported, notify }: Props) {
  const [input, setInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<{ id: string; action: "check" | "import" | "delete" } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const pendingTotal = subscriptions.reduce((sum, sub) => sum + sub.feed.filter((item) => !item.imported).length, 0);

  const addSubscription = async () => {
    const value = input.trim();
    if (!value || adding) return;
    setAdding(true);
    try {
      const sub = await api.createSubscription({ url: value });
      setInput("");
      await onRefresh();
      notify(`已订阅「${sub.name}」，读取到 ${sub.feed.length} 条公开作品`);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setAdding(false);
    }
  };

  const checkSubscription = async (sub: Subscription) => {
    if (busy) return;
    setBusy({ id: sub.id, action: "check" });
    try {
      const result = await api.checkSubscription(sub.id);
      await onRefresh();
      if (result.newCount > 0) {
        notify(`检查完成：发现 ${result.newCount} 条新作品${result.importedCount ? `，已自动导入 ${result.importedCount} 条` : ""}`);
      } else {
        notify("检查完成：没有新作品");
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
      await onRefresh();
    } finally {
      setBusy(null);
    }
  };

  const importItems = async (sub: Subscription, ids?: string[]) => {
    if (busy) return;
    setBusy({ id: sub.id, action: "import" });
    try {
      const result = await api.importSubscription(sub.id, ids);
      await onRefresh();
      if (result.videos.length) {
        onImported();
        notify(`已导入 ${result.videos.length} 条到素材库，正在下载与转录`);
      } else {
        notify("没有可导入的新作品");
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
      await onRefresh();
    } finally {
      setBusy(null);
    }
  };

  const patchSubscription = async (sub: Subscription, patch: { enabled?: boolean; autoImport?: boolean; intervalMinutes?: number }) => {
    try {
      await api.updateSubscription(sub.id, patch);
      await onRefresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  };

  const removeSubscription = async (sub: Subscription) => {
    if (confirmDelete !== sub.id) {
      setConfirmDelete(sub.id);
      window.setTimeout(() => setConfirmDelete((current) => (current === sub.id ? null : current)), 3000);
      return;
    }
    setConfirmDelete(null);
    setBusy({ id: sub.id, action: "delete" });
    try {
      await api.deleteSubscription(sub.id);
      await onRefresh();
      notify(`已取消订阅「${sub.name}」，已导入的素材保留`);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  return <main className="library-page subscriptions-page">
    <header className="library-heading">
      <div><h1>账号订阅</h1><p>订阅抖音号，定时检查最新公开作品，确认后再导入素材库。</p></div>
      <div className="library-ledger" aria-label="订阅统计"><span><strong>{subscriptions.length}</strong> 个订阅</span><span><strong>{pendingTotal}</strong> 条可导入</span></div>
    </header>

    <section className="sub-add" aria-label="添加抖音订阅">
      <form onSubmit={(event) => { event.preventDefault(); void addSubscription(); }}>
        <div className="sub-add-field">
          <Rss size={17} />
          <input value={input} onChange={(event) => setInput(event.target.value)} placeholder="粘贴抖音主页链接或分享链接，如 https://www.douyin.com/user/… 或 v.douyin.com 分享文案" aria-label="抖音账号链接" />
        </div>
        <button className="button primary" type="submit" disabled={!input.trim() || adding}>
          {adding ? <Loader2 className="spin" size={16} /> : <Plus size={17} />}
          <span>{adding ? "正在读取账号…" : "添加订阅"}</span>
        </button>
      </form>
      <p className="sub-policy"><ShieldCheck size={13} />仅读取公开主页与公开作品列表；不登录、不点赞、不评论；检查频率最低 2 小时，避免频繁访问。</p>
    </section>

    {subscriptions.length ? <section className="sub-list">
      {subscriptions.map((sub) => {
        const pending = sub.feed.filter((item) => !item.imported).length;
        const isChecking = busy?.id === sub.id && busy.action === "check";
        const isImporting = busy?.id === sub.id && busy.action === "import";
        const isDeleting = busy?.id === sub.id && busy.action === "delete";
        const locked = busy?.id === sub.id;
        return <article className="sub-card" key={sub.id}>
          <header className="sub-head">
            <span className="sub-avatar">{sub.avatar ? <img src={sub.avatar} alt="" referrerPolicy="no-referrer" /> : <Rss size={20} />}</span>
            <div className="sub-identity">
              <div className="sub-name-row">
                <h2>{sub.name}</h2>
                {sub.uniqueId && <span className="sub-uid">抖音号 {sub.uniqueId}</span>}
                <a href={sub.profileUrl} target="_blank" rel="noreferrer" aria-label={`打开 ${sub.name} 的抖音主页`}><ExternalLink size={14} /></a>
              </div>
              <p className="sub-meta">
                <Clock3 size={12} />上次检查 {checkedLabel(sub.lastCheckedAt)}
                <span>·</span>
                <label className="sub-interval">
                  <select value={sub.intervalMinutes} onChange={(event) => void patchSubscription(sub, { intervalMinutes: Number(event.target.value) })} aria-label="检查频率">
                    {[...new Set([...INTERVAL_OPTIONS.map((option) => option.value), sub.intervalMinutes])].sort((a, b) => a - b).map((value) => <option key={value} value={value}>{INTERVAL_OPTIONS.find((option) => option.value === value)?.label || `每 ${Math.round(value / 60)} 小时`}</option>)}
                  </select>
                </label>
              </p>
              {sub.lastError && <p className="sub-error"><CircleAlert size={13} />{sub.lastError}</p>}
            </div>
            <div className="sub-actions">
              <label className="sub-switch"><input type="checkbox" checked={sub.enabled} onChange={(event) => void patchSubscription(sub, { enabled: event.target.checked })} /><span>定时检查</span></label>
              <label className="sub-switch"><input type="checkbox" checked={sub.autoImport} onChange={(event) => void patchSubscription(sub, { autoImport: event.target.checked })} /><span>自动导入新作品</span></label>
              <button className="button secondary small" type="button" disabled={Boolean(locked)} onClick={() => void checkSubscription(sub)}>
                {isChecking ? <Loader2 className="spin" size={14} /> : <RefreshCw size={14} />}<span>{isChecking ? "检查中…" : "立即检查"}</span>
              </button>
              <button className={`button secondary small delete-sub ${confirmDelete === sub.id ? "confirm" : ""}`} type="button" disabled={Boolean(locked)} onClick={() => void removeSubscription(sub)}>
                <Trash2 size={14} /><span>{isDeleting ? "删除中…" : confirmDelete === sub.id ? "再点一次确认" : "取消订阅"}</span>
              </button>
            </div>
          </header>

          {sub.feed.length ? <div className="sub-feed">
            <div className="sub-feed-bar">
              <span><strong>{pending}</strong> 条可导入 · 最近 {sub.feed.length} 条作品</span>
              {pending > 0 && <button className="button primary small" type="button" disabled={Boolean(busy)} onClick={() => void importItems(sub)}>
                {isImporting ? <Loader2 className="spin" size={14} /> : <Plus size={14} />}<span>导入全部新作品</span>
              </button>}
            </div>
            <ul className="sub-feed-list">
              {sub.feed.slice(0, 12).map((item) => <li key={item.id} className={`sub-feed-item ${item.imported ? "imported" : ""}`}>
                <span className="sub-cover">{item.coverUrl ? <img src={item.coverUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <FileVideo size={18} />}</span>
                <div className="sub-item-copy">
                  <p className="sub-item-title">{item.title}</p>
                  <p className="sub-item-meta">
                    {item.duration ? clock(item.duration) : "时长未知"}
                    {item.likes !== undefined && <><Heart size={11} />{compactNumber(item.likes)} 赞</>}
                    {item.imported && <span className="sub-imported-note"><Check size={12} />已导入素材库</span>}
                  </p>
                </div>
                {item.imported
                  ? <span className="sub-item-done" aria-label="已导入"><Check size={15} /></span>
                  : <button className="button secondary small" type="button" disabled={Boolean(busy)} onClick={() => void importItems(sub, [item.id])}><span>导入</span></button>}
              </li>)}
            </ul>
          </div> : <p className="sub-empty">还没有读取到作品，点一下“立即检查”再试。</p>}
        </article>;
      })}
    </section> : <section className="empty-state">
      <Rss size={30} />
      <h2>还没有订阅抖音号</h2>
      <p>在上方粘贴抖音主页链接或分享文案。添加后会读取最近公开作品，之后按设定频率检查更新，由你决定导入哪些。</p>
    </section>}
  </main>;
}

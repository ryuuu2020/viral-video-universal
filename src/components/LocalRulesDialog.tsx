import { Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { LocalReviewRule } from "../../shared/types.ts";
import { api } from "../api.ts";

interface Props { onClose?: () => void; onSaved?: (message: string) => void; embedded?: boolean }

const STATUS_OPTIONS: { value: LocalReviewRule["status"]; label: string }[] = [
  { value: "risk", label: "优先处理" },
  { value: "improve", label: "建议优化" },
];

function patternError(pattern: string): string {
  if (!pattern.trim()) return "请填写匹配规则";
  try { new RegExp(pattern); return ""; } catch (error) { return error instanceof Error ? error.message : String(error); }
}

export function LocalRulesDialog({ onClose, onSaved, embedded }: Props) {
  const [rules, setRules] = useState<LocalReviewRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    api.reviewRules().then(({ rules: next }) => { if (live) setRules(next); })
      .catch((err) => { if (live) setError(err instanceof Error ? err.message : String(err)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (embedded) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, embedded]);

  const update = (index: number, patch: Partial<LocalReviewRule>) => setRules((current) => current.map((rule, i) => i === index ? { ...rule, ...patch } : rule));
  const remove = (index: number) => setRules((current) => current.filter((_, i) => i !== index));
  const add = () => setRules((current) => [...current, { id: `custom-${Date.now()}`, title: "", pattern: "", status: "improve", detail: "", suggestion: "", enabled: true }]);

  const save = async () => {
    setError(""); setMessage("");
    const emptyTitle = rules.findIndex((rule) => !rule.title.trim());
    if (emptyTitle >= 0) { setError(`第 ${emptyTitle + 1} 条规则缺少问题名称`); return; }
    const bad = rules.findIndex((rule) => patternError(rule.pattern));
    if (bad >= 0) { setError(`「${rules[bad].title}」的正则表达式无效：${patternError(rules[bad].pattern)}`); return; }
    setBusy(true);
    try {
      const { rules: next } = await api.saveReviewRules(rules);
      setRules(next);
      setMessage(`内容规则已保存（共 ${next.length} 条）`);
      onSaved?.(`内容规则已保存（共 ${next.length} 条）`);
      if (!embedded) onClose?.();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const reset = async () => {
    setError(""); setMessage(""); setBusy(true);
    try {
      const { rules: next } = await api.resetReviewRules();
      setRules(next);
      setMessage("已恢复默认规则，保存或直接关闭都可以");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const content = <>
      <header>
        <div>
          <h2 id="rules-title">内容规则</h2>
          <p>内容预检会先用这些本地规则逐段扫描。可以修改问题名称、匹配正则、命中说明与修改建议，也可以停用或新增规则；保存后下一次预检生效。</p>
        </div>
        {!embedded && <button className="icon-button" onClick={() => onClose?.()} aria-label="关闭内容规则"><X size={20} /></button>}
      </header>
      <div className="rules-body">
        {error && <p className="inline-error">{error}</p>}
        {loading && <p className="rules-loading">正在读取内容规则…</p>}
        {!loading && rules.map((rule, index) => {
          const invalid = patternError(rule.pattern);
          return <article className={`rule-card ${rule.enabled ? "" : "is-disabled"}`} key={rule.id}>
            <div className="rule-card-head">
              <label className="rule-enabled"><input type="checkbox" checked={rule.enabled} onChange={(event) => update(index, { enabled: event.target.checked })} />启用</label>
              <input className="rule-title-input" value={rule.title} onChange={(event) => update(index, { title: event.target.value })} placeholder="问题名称，如：联系方式或外链" aria-label={`第 ${index + 1} 条规则的问题名称`} />
              <select value={rule.status} onChange={(event) => update(index, { status: event.target.value === "improve" ? "improve" : "risk" })} aria-label={`第 ${index + 1} 条规则的级别`}>
                {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
              <button className="icon-button rule-remove" onClick={() => remove(index)} aria-label={`删除第 ${index + 1} 条规则`} title="删除这条规则"><Trash2 size={15} /></button>
            </div>
            <label className="rule-pattern">匹配正则
              <input className={invalid ? "invalid" : ""} value={rule.pattern} spellCheck={false} onChange={(event) => update(index, { pattern: event.target.value })} placeholder="用 | 分隔多个关键词，如：微信|二维码|https?://" aria-label={`第 ${index + 1} 条规则的匹配正则`} />
            </label>
            {invalid && <p className="rule-error">规则写法有问题：{invalid}</p>}
            <div className="rule-copy-grid">
              <label>命中说明<textarea rows={2} value={rule.detail} onChange={(event) => update(index, { detail: event.target.value })} placeholder="为什么这条会被标出来" /></label>
              <label>最小修改动作<textarea rows={2} value={rule.suggestion} onChange={(event) => update(index, { suggestion: event.target.value })} placeholder="建议怎么改" /></label>
            </div>
          </article>;
        })}
        {!loading && <button className="button secondary small rules-add" onClick={add}><Plus size={14} />添加规则</button>}
        <p className="rules-footnote">「篇幅偏离目标」按目标字数 ±20% 自动判断，不在规则列表中；AI 预检的结论也不受这里修改影响。</p>
      </div>
      <footer>
        <span className="rules-message">{message}</span>
        <div className="rules-actions">
          <button className="button" onClick={() => void reset()} disabled={busy || loading}><RotateCcw size={14} />恢复默认</button>
          {!embedded && <button className="button" onClick={() => onClose?.()} disabled={busy}>取消</button>}
          <button className="button primary" onClick={() => void save()} disabled={busy || loading}><Save size={14} />{busy ? "正在保存…" : "保存规则"}</button>
        </div>
      </footer>
  </>;
  if (embedded) return <section className="rules-dialog embedded" aria-label="内容规则">{content}</section>;
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
    <section className="rules-dialog" role="dialog" aria-modal="true" aria-labelledby="rules-title">{content}</section>
  </div>;
}
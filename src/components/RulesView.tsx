import { Check, RotateCcw, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { WRITING_TEMPLATES } from "../../shared/writingTemplates.ts";
import { api } from "../api.ts";
import { LocalRulesDialog } from "./LocalRulesDialog.tsx";

interface Props { onToast: (message: string) => void }

export function RulesView({ onToast }: Props) {
  const [ai, setAi] = useState({ suggestViewpointsPrompt: "", rewriteViewpointPrompt: "" });
  const [writing, setWriting] = useState({ tone: "", audience: "", targetChars: "700" });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([api.aiRules(), api.writingSettings()])
      .then(([rules, settings]) => {
        if (!live) return;
        setAi(rules);
        setWriting({ tone: settings.tone, audience: settings.audience, targetChars: String(settings.targetChars) });
      })
      .catch((error) => { if (live) onToast(error instanceof Error ? error.message : String(error)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [onToast]);

  const activeTemplate = useMemo(() => {
    const found = WRITING_TEMPLATES.find((item) => item.prompt === ai.rewriteViewpointPrompt && item.tone === writing.tone);
    return found?.id || "custom";
  }, [ai.rewriteViewpointPrompt, writing.tone]);

  const applyTemplate = (id: string) => {
    const template = WRITING_TEMPLATES.find((item) => item.id === id);
    if (!template) return;
    setWriting((current) => ({ ...current, tone: template.tone }));
    setAi((current) => ({ ...current, rewriteViewpointPrompt: template.prompt }));
    setDirty(true);
  };

  const saveAll = async () => {
    if (!ai.suggestViewpointsPrompt.trim() || !ai.rewriteViewpointPrompt.trim()) { onToast("AI 规则不能为空"); return; }
    const chars = Number(writing.targetChars);
    if (!Number.isFinite(chars) || chars < 200 || chars > 2000) { onToast("目标字数请填写 200–2000 之间的数字"); return; }
    setBusy(true);
    try {
      const nextAi = await api.saveAiRules({ suggestViewpointsPrompt: ai.suggestViewpointsPrompt.trim(), rewriteViewpointPrompt: ai.rewriteViewpointPrompt.trim() });
      const nextWriting = await api.saveWritingSettings({ tone: writing.tone.trim() || "自然口语、直接、有具体信息", audience: writing.audience.trim() || "与原片相同的目标观众", targetChars: Math.round(chars), templateId: activeTemplate });
      setAi(nextAi);
      setWriting({ tone: nextWriting.tone, audience: nextWriting.audience, targetChars: String(nextWriting.targetChars) });
      setDirty(false);
      const name = WRITING_TEMPLATES.find((item) => item.id === activeTemplate)?.name || "自定义";
      onToast(`仿写规则已保存（写作模板：${name}）`);
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  const resetAll = async () => {
    setBusy(true);
    try {
      const [nextAi, nextWriting] = await Promise.all([api.resetAiRules(), api.resetWritingSettings()]);
      setAi(nextAi);
      setWriting({ tone: nextWriting.tone, audience: nextWriting.audience, targetChars: String(nextWriting.targetChars) });
      setDirty(false);
      onToast("已恢复默认仿写规则");
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  return <div className="rules-page">
    <div className="rules-page-head">
      <h1>AI 规则</h1>
      <p>集中管理仿写脚本和内容检测用到的 AI 与本地规则，保存后下次使用生效。</p>
    </div>

    <section className="rules-page-section">
      <h2>仿写脚本</h2>
      <div className="rules-page-card">
        <h3>写作模板</h3>
        <p>换模板会同时替换下方「自动填写内容」的规则和对应语气；选定后点最下方「保存仿写规则」生效。</p>
        <div className="template-grid">
          {WRITING_TEMPLATES.map((template) => <button key={template.id} type="button" className={`template-card ${activeTemplate === template.id ? "active" : ""}`} onClick={() => applyTemplate(template.id)} disabled={loading}>
            <span className="template-card-head"><strong>{template.name}</strong>{activeTemplate === template.id && <em><Check size={12} />当前使用</em>}</span>
            <span className="template-card-desc">{template.description}</span>
          </button>)}
        </div>
        {activeTemplate === "custom" && <p className="rules-page-hint">当前为自定义规则：已手动改过表达语气或自动填写内容，点上面任一模板可一键套用。</p>}
      </div>
      <div className="rules-page-card">
        <div className="rules-card-head-row">
          <h3>自动填写内容</h3>
          <label className="rules-chars"><span>默认目标字数</span><input type="number" min={200} max={2000} step={50} disabled={loading} value={writing.targetChars} onChange={(event) => { setWriting((current) => ({ ...current, targetChars: event.target.value })); setDirty(true); }} aria-label="默认目标字数" /></label>
        </div>
        <p>在「仿写脚本 → 填内容」点「AI自动填写」时使用的规则：改写手法、禁止改动的事实和输出格式。切换上方写作模板会自动替换这段规则，也可以再手动微调；右上角目标字数用于之后新建的脚本（已有脚本可在「内容预检」右上角单独改）。</p>
        <textarea className="rules-prompt" rows={14} spellCheck={false} value={ai.rewriteViewpointPrompt} disabled={loading} onChange={(event) => { setAi((current) => ({ ...current, rewriteViewpointPrompt: event.target.value })); setDirty(true); }} aria-label="自动填写内容规则" />
      </div>
      <div className="rules-page-card">
        <h3>自动添加观点</h3>
        <p>在「仿写脚本 → 观点」点「AI 自动添加」时使用的规则：要求模型围绕视频话题补充哪些角度的观点、数量和输出格式。</p>
        <textarea className="rules-prompt" rows={7} spellCheck={false} value={ai.suggestViewpointsPrompt} disabled={loading} onChange={(event) => { setAi((current) => ({ ...current, suggestViewpointsPrompt: event.target.value })); setDirty(true); }} aria-label="自动添加观点规则" />
      </div>
      <div className="rules-page-actions">
        <button className="button primary" disabled={busy || loading || !dirty} onClick={() => void saveAll()}><Save size={15} />{busy ? "保存中…" : "保存仿写规则"}</button>
        <button className="button secondary" disabled={busy || loading} onClick={() => void resetAll()}><RotateCcw size={14} />恢复默认</button>
        {dirty && <span className="rules-page-hint">有未保存的修改</span>}
      </div>
    </section>

    <section className="rules-page-section">
      <h2>内容检测</h2>
      <p className="rules-page-note">发布前本地逐段扫描，不依赖 AI；模型不可用时也能兜底，AI 预检会另外给出整体结论。不需要的规则可以单条停用或删除。</p>
      <LocalRulesDialog embedded onSaved={(message) => onToast(message)} />
    </section>
  </div>;
}

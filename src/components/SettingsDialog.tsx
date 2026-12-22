import { Check, Download, Film, KeyRound, LoaderCircle, Mic, Server, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { DependenciesStatus, DependencyName, Health, LlmProvider } from "../../shared/types.ts";
import { api } from "../api.ts";

interface Props { health: Health | null; onClose: () => void; onSaved: (health: Health) => void }

const PROVIDER_OPTIONS: { value: LlmProvider; label: string; hint: string }[] = [
  { value: "auto", label: "自动选择（推荐）", hint: "按豆包 → Kimi → WorkBuddy 桌面端 → API Key 的顺序尝试可用通道" },
  { value: "doubao", label: "豆包 CLI", hint: "复用本机已登录的 doubao 命令行" },
  { value: "kimi", label: "Kimi CLI", hint: "复用本机已登录的 kimi 命令行" },
  { value: "workbuddy", label: "WorkBuddy 桌面端（本机免配置）", hint: "直接复用本机已登录的 WorkBuddy 桌面端模型服务，无需安装命令行或填写 API Key" },
  { value: "api", label: "OpenAI 兼容 API", hint: "填写自己的接口地址、模型名与 API Key" },
];

export function SettingsDialog({ health, onClose, onSaved }: Props) {
  const [aiBaseUrl, setAiBaseUrl] = useState(health?.settings.aiBaseUrl || "https://ark.cn-beijing.volces.com/api/v3");
  const [aiModel, setAiModel] = useState(health?.settings.aiModel || "doubao-seed-1-6-250615");
  const [aiApiKey, setAiApiKey] = useState("");
  const [llmProvider, setLlmProvider] = useState<LlmProvider>(health?.settings.llmProvider || "auto");
  const [workbuddyModel, setWorkbuddyModel] = useState(health?.settings.workbuddyModel || "");
  const [yuanbaoCookie, setYuanbaoCookie] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [deps, setDeps] = useState<DependenciesStatus | null>(null);
  const [depError, setDepError] = useState("");
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    let alive = true;
    api.dependencies().then((next) => { if (alive) setDeps(next); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const anyInstalling = Boolean(deps?.ffmpeg.installing || deps?.coli.installing);
  useEffect(() => {
    if (!anyInstalling) return;
    let alive = true;
    const timer = window.setInterval(async () => {
      try {
        const next = await api.dependencies();
        if (!alive) return;
        setDeps(next);
        if (!next.ffmpeg.installing && !next.coli.installing) {
          window.clearInterval(timer);
          try {
            const fresh = await api.health();
            if (alive) onSaved(fresh);
          } catch { /* keep dialog usable even if health refresh fails */ }
        }
      } catch { /* local service may briefly restart; keep polling */ }
    }, 1200);
    return () => { alive = false; window.clearInterval(timer); };
  }, [anyInstalling, onSaved]);
  const installDependency = async (name: DependencyName) => {
    setDepError("");
    try {
      await api.installDependency(name);
      setDeps(await api.dependencies());
    } catch (error) {
      setDepError(error instanceof Error ? error.message : String(error));
    }
  };
  const dependencyRow = (name: DependencyName, title: string, description: string, icon: ReactNode) => {
    const status = deps?.[name];
    const installed = status?.installed ?? Boolean(name === "ffmpeg" ? health?.ffmpeg : health?.localAsr);
    const installing = Boolean(status?.installing);
    const error = status?.error;
    const canInstall = !installed || Boolean(error);
    return <div className="dependency-item" key={name}>
      <span className="dependency-icon">{icon}</span>
      <div className="dependency-main">
        <h4>{title}</h4>
        <p>{description}</p>
        {installing && status?.message ? <p className="dependency-progress">{status.message}</p> : null}
        {error && !installing ? <p className="dependency-error">{error}</p> : null}
      </div>
      <div className="dependency-actions">
        <span className={`dependency-state ${installed ? "ok" : ""}`}>{installed ? <><Check size={13} />已安装</> : <><Server size={13} />未安装</>}</span>
        {installing
          ? <button className="button primary small" type="button" disabled><LoaderCircle className="spin" size={13} />安装中…</button>
          : canInstall
            ? <button className="button primary small" type="button" onClick={() => void installDependency(name)}><Download size={13} />{installed ? "重新下载" : "下载并安装"}</button>
            : null}
      </div>
    </div>;
  };
  const save = async () => {
    setBusy(true); setMessage("");
    try {
      await api.saveSettings({ aiBaseUrl, aiModel, llmProvider, workbuddyModel, ...(aiApiKey ? { aiApiKey } : {}), ...(yuanbaoCookie.trim() ? { yuanbaoCookie: yuanbaoCookie.trim() } : {}) });
      setAiApiKey(""); setYuanbaoCookie(""); onSaved(await api.health()); setMessage("设置已保存在本机");
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const cliAvailable = Boolean(health?.providers.doubao || health?.providers.kimi || health?.providers.workbuddy);
  const aiReady = Boolean(health?.settings.aiConfigured);
  const selectedAvailable = llmProvider === "auto"
    ? aiReady
    : llmProvider === "api"
      ? Boolean(health?.settings.apiKeyConfigured)
      : Boolean(health?.providers[llmProvider]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header><div><h2 id="settings-title">服务设置</h2><p>语音转录在本机完成；AI 分析可复用已登录的国产 AI CLI，也可以填写兼容接口的 API Key。</p></div><button className="icon-button" onClick={onClose} aria-label="关闭设置"><X size={20} /></button></header>
      <div className="environment-row">
        <span className={health?.browserAvailable ? "ok" : ""}>{health?.browserAvailable ? <Check size={14} /> : <Server size={14} />}链接解析 {health?.browserAvailable ? "可用" : "需安装 Chrome"}</span>
        <span className={health?.providers.doubao ? "ok" : ""}>{health?.providers.doubao ? <Check size={14} /> : <Server size={14} />}豆包 CLI {health?.providers.doubao ? "已安装" : "未安装"}</span>
        <span className={health?.providers.kimi ? "ok" : ""}>{health?.providers.kimi ? <Check size={14} /> : <Server size={14} />}Kimi CLI {health?.providers.kimi ? "已安装" : "未安装"}</span>
        <span className={health?.providers.workbuddy ? "ok" : ""}>{health?.providers.workbuddy ? <Check size={14} /> : <Server size={14} />}WorkBuddy 桌面端 {health?.providers.workbuddy ? "已登录" : "未检测到"}</span>
      </div>
      <div className="settings-section dependency-section">
        <div className="settings-section-title"><Download size={17} /><div><h3>语音转写依赖</h3><p>本机语音转写需要 FFmpeg 和 coli；检测到缺失时，点击「下载并安装」会自动下载安装到本机。</p></div></div>
        <div className="dependency-list">
          {dependencyRow("ffmpeg", "FFmpeg", "从视频中提取音频，是语音转写的前置工具。", <Film size={17} />)}
          {dependencyRow("coli", "coli", "本机离线语音识别（SenseVoice 模型），转写不消耗 AI 额度；首次安装会自动下载约 230MB 模型。", <Mic size={17} />)}
        </div>
        {depError ? <p className="dependency-error">{depError}</p> : null}
      </div>
      <div className="settings-section">
        <div className="settings-section-title"><KeyRound size={17} /><div><h3>AI 精读与分析</h3><p>{aiReady ? "当前已有可用的 AI 通道：可用 CLI 或 API Key。" : "当前没有可用 AI 通道：请安装并登录豆包 / Kimi CLI，或在下方填写 API Key。"} 字幕会发送给你选择的模型服务。</p></div></div>
        <div className="settings-grid">
          <label className="full-field">AI 通道
            <select value={llmProvider} onChange={(event) => setLlmProvider(event.target.value as LlmProvider)} style={{ width: "100%", height: 38, marginTop: 6, padding: "8px 10px", fontSize: 12 }}>
              {PROVIDER_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <small style={{ display: "block", marginTop: 6, color: selectedAvailable ? "#68758a" : "#b45309", fontSize: 10 }}>{PROVIDER_OPTIONS.find((option) => option.value === llmProvider)?.hint} · {selectedAvailable ? "当前可用" : (llmProvider === "auto" ? (cliAvailable ? "请改选已安装的通道" : "未检测到可用的 AI CLI 或 API Key") : "当前不可用（本机未安装对应 CLI 或未配置）")}</small>
          </label>
          <label>接口地址<input value={aiBaseUrl} onChange={(event) => setAiBaseUrl(event.target.value)} placeholder="https://ark.cn-beijing.volces.com/api/v3" /></label>
          <label>模型名称<input value={aiModel} onChange={(event) => setAiModel(event.target.value)} placeholder="doubao-seed-1-6-250615" /></label>
          <label>WorkBuddy 模型（可选）<input value={workbuddyModel} onChange={(event) => setWorkbuddyModel(event.target.value)} placeholder="留空默认 deepseek-v4.1-flash" /></label>
          <label className="full-field">API Key<input type="password" autoComplete="off" value={aiApiKey} onChange={(event) => setAiApiKey(event.target.value)} placeholder={health?.settings.apiKeyConfigured ? "已保存；留空保持不变" : "只保存在本机，不写入项目文件"} /></label>
          <label className="full-field">腾讯元宝 Cookie（可选，用于解析视频号视频流）
            <input type="password" autoComplete="off" value={yuanbaoCookie} onChange={(event) => setYuanbaoCookie(event.target.value)} placeholder={health?.settings.yuanbaoConfigured ? "已保存；留空保持不变" : "登录 yuanbao.tencent.com 后从浏览器开发者工具复制 Cookie；不填则只能读取视频号文案与封面"} />
          </label>
          <div className="full-field" style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button className="button" type="button" disabled={busy} onClick={async () => {
              setBusy(true); setMessage("已打开浏览器窗口，请扫码登录腾讯元宝（登录成功后会自动保存）…");
              try { await api.authorizeYuanbao(); onSaved(await api.health()); setMessage("腾讯元宝登录成功，视频号视频流解析已可用"); }
              catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
              finally { setBusy(false); }
            }}>{health?.settings.yuanbaoConfigured ? "重新登录腾讯元宝" : "扫码登录腾讯元宝"}</button>
            <small style={{ color: "#68758a", fontSize: 10 }}>视频号官方预览页只给文案与封面；登录元宝后可借此换取视频直链。</small>
          </div>
        </div>
      </div>
      <div className="settings-section"><div className="settings-section-title"><Check size={17} /><div><h3>评论采集免费</h3><p>抖音、小红书和视频号评论通过本机浏览器读取当前页面已经显示的公开内容，不需要评论 API Key，也不会自动绕过登录与验证。</p></div></div></div>
      <footer><span>{message}</span><button className="button primary" disabled={busy} onClick={() => void save()}>{busy ? "正在保存…" : "保存设置"}</button></footer>
    </section>
  </div>;
}

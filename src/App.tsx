import { Link2, Loader2, Plus, Smartphone, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Health, Subscription, UpdateCheckResult, VideoItem } from "../shared/types.ts";
import { api } from "./api.ts";
import { Sidebar, type Route } from "./components/Sidebar.tsx";
import { LibraryView } from "./components/LibraryView.tsx";
import { AnalysisView } from "./components/AnalysisView.tsx";
import { SubscriptionsView } from "./components/SubscriptionsView.tsx";
import { InsightsView } from "./components/InsightsView.tsx";
import { SettingsDialog } from "./components/SettingsDialog.tsx";
import { RecordingImportDialog } from "./components/RecordingImportDialog.tsx";
import { RulesView } from "./components/RulesView.tsx";
import { UpdateDialog } from "./components/UpdateDialog.tsx";

export default function App() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [route, setRoute] = useState<Route>("library");
  const [previousRoute, setPreviousRoute] = useState<Route>("library");
  const [selectedId, setSelectedId] = useState<string>();
  const [linkInput, setLinkInput] = useState("");
  const [importing, setImporting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return window.localStorage.getItem("sidebar-collapsed") === "1"; } catch { return false; }
  });
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((value) => {
      const next = !value;
      try { window.localStorage.setItem("sidebar-collapsed", next ? "1" : "0"); } catch { /* storage may be unavailable */ }
      return next;
    });
  }, []);
  const [recordingTarget, setRecordingTarget] = useState<string | null | undefined>(undefined);
  const [toast, setToast] = useState("");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const updateCheckingRef = useRef(false);
  const [loadError, setLoadError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<number>(undefined);
  const notify = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 3600);
  }, []);
  const rememberUpdateReminder = useCallback((version?: string) => {
    if (!version) return;
    try { window.localStorage.setItem(`viral-update-remind-after-${version}`, String(Date.now() + 24 * 60 * 60 * 1000)); } catch { /* ignore */ }
  }, []);
  const checkUpdate = useCallback(async (manual = false) => {
    if (updateCheckingRef.current) return;
    updateCheckingRef.current = true;
    setUpdateChecking(true);
    try {
      const info = await api.checkUpdate();
      if (info.hasUpdate) {
        if (!manual) {
          try {
            const until = Number(window.localStorage.getItem(`viral-update-remind-after-${info.latestVersion}`) || 0);
            if (Date.now() < until) return;
          } catch { /* show anyway */ }
        }
        setUpdateInfo(info);
      } else if (manual) {
        notify(info.error ? info.error : `当前已是最新版本 v${info.currentVersion}`);
      }
    } catch (error) {
      if (manual) notify(error instanceof Error ? error.message : String(error));
    } finally {
      updateCheckingRef.current = false;
      setUpdateChecking(false);
    }
  }, [notify]);
  const dismissUpdate = useCallback(() => {
    rememberUpdateReminder(updateInfo?.latestVersion);
    setUpdateInfo(null);
  }, [rememberUpdateReminder, updateInfo]);
  const openUpdateDownload = useCallback(() => {
    const url = updateInfo?.releaseUrl || updateInfo?.downloadUrl;
    if (url) window.open(url, "_blank");
    rememberUpdateReminder(updateInfo?.latestVersion);
    setUpdateInfo(null);
  }, [rememberUpdateReminder, updateInfo]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void checkUpdate(false); }, 2000);
    return () => window.clearTimeout(timer);
  }, [checkUpdate]);
  const loadVideos = useCallback(async () => {
    try { setVideos(await api.videos()); setLoadError(""); }
    catch (error) { setLoadError(error instanceof Error ? error.message : String(error)); }
  }, []);
  const loadSubscriptions = useCallback(async () => {
    try { setSubscriptions(await api.subscriptions()); } catch { /* the badge is optional */ }
  }, []);
  useEffect(() => { void loadVideos(); void api.health().then(setHealth).catch(() => undefined); }, [loadVideos]);
  useEffect(() => {
    void loadSubscriptions();
    const timer = window.setInterval(() => void loadSubscriptions(), 60_000);
    return () => window.clearInterval(timer);
  }, [loadSubscriptions, route]);
  const pendingSubscriptions = subscriptions.reduce((sum, sub) => sum + sub.feed.filter((item) => !item.imported).length, 0);
  const hasActive = videos.some((video) => ["downloading", "transcribing", "analyzing"].includes(video.status));
  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => void loadVideos(), 1800);
    return () => window.clearInterval(timer);
  }, [hasActive, loadVideos]);
  const updateVideo = useCallback((next: VideoItem) => {
    setVideos((current) => current.some((video) => video.id === next.id) ? current.map((video) => video.id === next.id ? next : video) : [next, ...current]);
  }, []);
  const openVideo = (id: string) => {
    if (route !== "analysis") setPreviousRoute(route);
    setSelectedId(id); setRoute("analysis");
    window.scrollTo(0, 0);
  };
  const importLink = async () => {
    const input = linkInput.trim();
    if (!input || importing) return;
    setImporting(true);
    try {
      const video = await api.import(input);
      updateVideo(video); setLinkInput(""); openVideo(video.id); notify("已加入素材库，正在下载与转录");
    } catch (error) { notify(error instanceof Error ? error.message : String(error)); }
    finally { setImporting(false); }
  };
  const upload = async (file?: File) => {
    if (!file) return;
    setImporting(true);
    try { const video = await api.upload(file); updateVideo(video); openVideo(video.id); notify("视频已保存到本机，正在转录"); }
    catch (error) { notify(error instanceof Error ? error.message : String(error)); }
    finally { setImporting(false); if (fileRef.current) fileRef.current.value = ""; }
  };
  const deleteVideo = async (id: string) => {
    try { await api.remove(id); setVideos((current) => current.filter((video) => video.id !== id)); setRoute(previousRoute === "analysis" ? "library" : previousRoute); setSelectedId(undefined); notify("素材已移出库"); }
    catch (error) { notify(error instanceof Error ? error.message : String(error)); }
  };
  const selected = videos.find((video) => video.id === selectedId);
  return <div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
    <Sidebar route={route} videos={videos} subscriptionPending={pendingSubscriptions} onRoute={(next) => { setRoute(next); if (next !== "analysis") setSelectedId(undefined); if (next === "subscriptions") void loadSubscriptions(); }} onSettings={() => setSettingsOpen(true)} onCheckUpdate={() => void checkUpdate(true)} updateChecking={updateChecking} aiConfigured={Boolean(health?.settings.aiConfigured)} collapsed={sidebarCollapsed} onToggle={toggleSidebar} />
    <div className="app-main">
      <header className="topbar">
        <form className="global-import" onSubmit={(event) => { event.preventDefault(); void importLink(); }}><Link2 size={18} /><input value={linkInput} onChange={(event) => setLinkInput(event.target.value)} placeholder="粘贴抖音 / 小红书 / 视频号 / X / YouTube 链接，回车导入" aria-label="视频分享链接" />{linkInput && <button type="button" className="clear-input" onClick={() => setLinkInput("")} aria-label="清空链接"><X size={15} /></button>}<kbd>Enter</kbd></form>
        <button className="button primary import-button" disabled={!linkInput.trim() || importing} onClick={() => void importLink()}>{importing ? <Loader2 className="spin" size={16} /> : <Plus size={17} />}<span>导入链接</span></button>
        <span className="topbar-divider" />
        <input ref={fileRef} type="file" accept="video/*,.mov,.m4v" hidden onChange={(event) => void upload(event.target.files?.[0])} />
        <button className="button secondary recording-button" onClick={() => setRecordingTarget(null)}><Smartphone size={17} /><span>录屏导入</span></button>
        <button className="button secondary upload-button" disabled={importing} onClick={() => fileRef.current?.click()}><Upload size={17} /><span>上传视频</span></button>
      </header>
      {loadError && <div className="global-error">{loadError}<button onClick={() => void loadVideos()}>重新连接</button></div>}
      {route === "subscriptions"
        ? <SubscriptionsView subscriptions={subscriptions} onRefresh={loadSubscriptions} onImported={() => void loadVideos()} notify={notify} />
        : route === "rules"
          ? <RulesView onToast={notify} />
        : route === "insights"
          ? <InsightsView onOpen={openVideo} />
        : route === "analysis" && selected
          ? <AnalysisView video={selected} aiConfigured={Boolean(health?.settings.aiConfigured)} onBack={() => setRoute(previousRoute === "analysis" ? "library" : previousRoute)} onVideo={updateVideo} onDelete={(id) => void deleteVideo(id)} onOpenSettings={() => setSettingsOpen(true)} onToast={notify} onImportRecording={() => setRecordingTarget(selected.id)} />
          : <LibraryView route={route} videos={videos} onOpen={openVideo} onFavorite={(video) => { void api.patch(video.id, { favorite: !video.favorite }).then(updateVideo).catch((error) => notify(error.message)); }} onDelete={(id) => void deleteVideo(id)} />}
    </div>
    {settingsOpen && <SettingsDialog health={health} onClose={() => setSettingsOpen(false)} onSaved={(next) => { setHealth(next); notify("本机服务设置已更新"); }} />}
    {recordingTarget !== undefined && <RecordingImportDialog video={recordingTarget ? videos.find((video) => video.id === recordingTarget) : undefined} onClose={() => setRecordingTarget(undefined)} onVideo={updateVideo} onOpen={openVideo} />}
    {updateInfo && <UpdateDialog info={updateInfo} onClose={dismissUpdate} onDownload={openUpdateDownload} />}
    {toast && <div className="toast" role="status">{toast}<button onClick={() => setToast("")} aria-label="关闭通知"><X size={14} /></button></div>}
  </div>;
}

import { Bookmark, BookOpen, Clapperboard, FolderOpen, Layers, Library, Lightbulb, PanelLeftClose, PanelLeftOpen, RefreshCw, Rss, Settings, SlidersHorizontal, Tags, Target, TrendingUp } from "lucide-react";
import type { VideoItem } from "../../shared/types.ts";

const COLLECTION_ICONS = [FolderOpen, Tags, Lightbulb, BookOpen, Target, Layers];

export type Route = "library" | "favorites" | "insights" | "subscriptions" | "rules" | "analysis" | `collection:${string}`;

interface Props {
  route: Route;
  videos: VideoItem[];
  subscriptionPending: number;
  onRoute: (route: Route) => void;
  onSettings: () => void;
  onCheckUpdate?: () => void;
  updateChecking?: boolean;
  aiConfigured: boolean;
  collapsed: boolean;
  onToggle: () => void;
}

export function Sidebar({ route, videos, subscriptionPending, onRoute, onSettings, onCheckUpdate, updateChecking, aiConfigured, collapsed, onToggle }: Props) {
  const collections = [...new Set(videos.map((video) => video.collection).filter(Boolean))].sort();
  const renderNavItem = ({ key, id, label, icon: Icon, count, countTitle }: { key?: string; id: Route; label: string; icon: typeof Library; count?: number; countTitle?: string }) => <button key={key || id} className={`nav-item ${route === id ? "active" : ""}`} onClick={() => onRoute(id)} title={collapsed ? label : undefined}>
    <Icon size={18} /><span>{label}</span>{count !== undefined && <span className="nav-count" title={countTitle}>{count}</span>}
  </button>;
  return <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
    <div className="sidebar-head">
      <button className="brand" onClick={() => onRoute("library")} aria-label="返回素材库">
        <span className="brand-mark"><Clapperboard size={21} strokeWidth={1.8} /></span>
        <span className="brand-copy"><strong>爆款视频分析</strong><small>REFERENCE LIBRARY</small></span>
      </button>
      <button type="button" className="sidebar-toggle" onClick={onToggle} aria-label={collapsed ? "展开菜单栏" : "收起菜单栏"} aria-expanded={!collapsed} title={collapsed ? "展开菜单栏" : "收起菜单栏"}>
        {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
      </button>
    </div>
    <nav className="sidebar-nav" aria-label="素材导航">
      <div className="nav-group">
        <div className="nav-group-title">素材库</div>
        {renderNavItem({ id: "library", label: "全部素材", icon: Library, count: videos.length })}
        {renderNavItem({ id: "favorites", label: "我的收藏", icon: Bookmark, count: videos.filter((video) => video.favorite).length })}
        <div className="nav-subgroup">
          <div className="nav-group-title sub"><span>研究合集</span><FolderOpen size={13} /></div>
          {collections.map((collection, index) => {
            const CollectionIcon = COLLECTION_ICONS[index % COLLECTION_ICONS.length];
            return <button key={collection} className={`nav-item collection-link ${route === `collection:${collection}` ? "active" : ""}`} onClick={() => onRoute(`collection:${collection}`)} title={collapsed ? collection : undefined}>
              <CollectionIcon size={16} /><span>{collection}</span><span className="nav-count">{videos.filter((video) => video.collection === collection).length}</span>
            </button>;
          })}
          {!collections.length && <p className="nav-empty">导入后可按研究主题归档</p>}
        </div>
      </div>
      <div className="nav-group">
        <div className="nav-group-title">分析</div>
        {renderNavItem({ id: "insights", label: "爆款对比", icon: TrendingUp, count: videos.filter((video) => video.analysis).length, countTitle: "已拆解条数" })}
      </div>
      <div className="nav-group">
        <div className="nav-group-title">素材来源</div>
        {renderNavItem({ id: "subscriptions", label: "账号订阅", icon: Rss, count: subscriptionPending, countTitle: "待导入条数" })}
      </div>
    </nav>
    <div className="sidebar-spacer" />
    <div className="local-note" title={collapsed ? (aiConfigured ? "本地素材库 · AI 可用" : "本地素材库 · 规则分析可用") : undefined}><span className={`connection-dot ${aiConfigured ? "connected" : ""}`} /><span>{aiConfigured ? "本地素材库 · AI 可用" : "本地素材库 · 规则分析可用"}</span></div>
    <div className="nav-group settings-group">
      <div className="nav-group-title">设置</div>
      {renderNavItem({ id: "rules", label: "AI 规则", icon: SlidersHorizontal })}
      <button className={`nav-item settings-link ${route === "analysis" ? "" : ""}`} onClick={onSettings} title={collapsed ? "服务设置" : undefined}><Settings size={18} /><span>服务设置</span></button>
      <button className="nav-item" onClick={onCheckUpdate} title={collapsed ? "检查更新" : undefined}><RefreshCw size={18} className={updateChecking ? "spin" : ""} /><span>{updateChecking ? "正在检查…" : "检查更新"}</span></button>
    </div>
  </aside>;
}
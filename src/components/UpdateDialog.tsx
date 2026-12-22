import { Download, X } from "lucide-react";
import { useEffect } from "react";
import type { UpdateCheckResult } from "../../shared/types.ts";

interface Props {
  info: UpdateCheckResult;
  onClose: () => void;
  onDownload: () => void;
}

export function UpdateDialog({ info, onClose, onDownload }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const published = info.publishedAt ? (() => {
    const date = new Date(info.publishedAt);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("zh-CN");
  })() : "";
  const notes = info.notes?.trim() || "作者这次没有填写更新说明，可以前往 GitHub Release 页面查看。";
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="update-dialog" role="dialog" aria-modal="true" aria-labelledby="update-title">
      <header>
        <div>
          <span className="update-kicker">发现新版本</span>
          <h2 id="update-title">v{info.latestVersion}</h2>
          <p>当前版本 v{info.currentVersion}{published ? ` · 发布于 ${published}` : ""} · GitHub Release</p>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="关闭更新提示"><X size={20} /></button>
      </header>
      <div className="update-body">
        <div className="update-notes-label">更新内容</div>
        <pre className="update-notes">{notes}</pre>
      </div>
      <footer>
        <span className="update-repo">github.com/{info.repo}</span>
        <div className="update-actions">
          <button className="button secondary" type="button" onClick={onClose}>稍后</button>
          <button className="button primary" type="button" onClick={onDownload}><Download size={15} />去下载新版本</button>
        </div>
      </footer>
    </section>
  </div>;
}
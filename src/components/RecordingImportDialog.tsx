import { FileVideo, Link2, Smartphone, Upload, X } from "lucide-react";
import { useState } from "react";
import type { VideoItem } from "../../shared/types.ts";
import { api } from "../api.ts";

interface Props {
  video?: VideoItem;
  onClose: () => void;
  onVideo: (video: VideoItem) => void;
  onOpen: (id: string) => void;
}

export function RecordingImportDialog({ video, onClose, onVideo, onOpen }: Props) {
  const [file, setFile] = useState<File>();
  const [sourceUrl, setSourceUrl] = useState(video?.sourceUrl || "");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    if (!file || busy) return;
    setBusy(true); setError("");
    try {
      const next = video ? await api.importRecording(video.id, file) : await api.upload(file, { platform: "channels", sourceUrl: sourceUrl.trim() || undefined });
      onVideo(next); onOpen(next.id); onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="recording-dialog" role="dialog" aria-modal="true" aria-labelledby="recording-title">
      <header><div><h2 id="recording-title">视频号录屏导入</h2><p>{video ? `关联到《${video.title}》，保留原标题、作者和原链接。` : "把手机或电脑录屏变成可转录、可拆解的本地素材。"}</p></div><button className="icon-button" disabled={busy} onClick={onClose} aria-label="关闭录屏导入"><X size={20} /></button></header>
      <div className="recording-guide"><Smartphone size={20} /><ol><li>在微信视频号里正常播放内容。</li><li>使用手机系统录屏，先录 10 秒确认画面和声音。</li><li>在照片里裁掉操作画面，AirDrop 或发送到电脑后导入。</li></ol></div>
      <div className={`recording-dropzone ${dragging ? "dragging" : ""} ${file ? "has-file" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); setFile(event.dataTransfer.files[0]); }}>
        {file ? <FileVideo size={30} /> : <Upload size={30} />}
        <h3>{file ? file.name : "把录屏拖到这里"}</h3>
        <p>{file ? `${(file.size / 1024 / 1024).toFixed(1)} MB · 准备导入` : "支持 MP4、MOV 等常见录屏格式，文件只保存在本机"}</p>
        <label className="button secondary small"><Upload size={14} />{file ? "重新选择" : "选择录屏"}<input type="file" accept="video/*,.mov,.m4v" hidden onChange={(event) => setFile(event.target.files?.[0])} /></label>
      </div>
      {!video && <label className="recording-source"><span><Link2 size={14} />视频号原链接（可选）</span><input value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://weixin.qq.com/sph/..." /></label>}
      <p className="service-note">需要时自动整理为可播放 MP4；不会擅自裁剪内容，也不会绕过微信的播放或下载限制。</p>
      {error && <p className="inline-error">{error}</p>}
      <footer><span>{busy ? "正在保存并准备转录，请勿关闭页面…" : "导入后会自动转录并进入爆款拆解。"}</span><button className="button primary" disabled={!file || busy} onClick={() => void submit()}>{busy ? "正在导入…" : "导入并分析"}</button></footer>
    </section>
  </div>;
}

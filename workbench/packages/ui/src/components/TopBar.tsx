import type { Job } from "@visualhyper/core";
import { AlertTriangle, CheckCircle2, ChevronDown, Cloud, Download, ExternalLink, FileVideo2, FolderOpen, LoaderCircle, PanelLeft, Redo2, Undo2, Workflow, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { cancelRender, getArtifact, openExistingProject, startRender, type ExportFormat, type ResolvedArtifactClient } from "../api";
import { isEmbedMode, useEditorStore } from "../store";
import { KANVIS_HOMEPAGE_URL } from "../website";

export function TopBar() {
  const { project, mode, connection, connectionMessage, setMode, undo, redo, load } = useEditorStore();
  const [renderable, setRenderable] = useState(false);
  const [resolvedArtifact, setResolvedArtifact] = useState<ResolvedArtifactClient | null>(null);
  const [artifactHistory, setArtifactHistory] = useState({ undo: false, redo: false });
  const [renderError, setRenderError] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [exportQuality, setExportQuality] = useState<"draft" | "standard" | "high">("standard");
  const [exportFormat, setExportFormat] = useState<ExportFormat>("mp4");
  const [trackedRenderId, setTrackedRenderId] = useState("");
  const [startingRender, setStartingRender] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectPath, setProjectPath] = useState("");
  const [openingProject, setOpeningProject] = useState(false);
  const [projectOpenMessage, setProjectOpenMessage] = useState("");
  const activeRender = useMemo(() => [...project.jobs].reverse().find((job) => job.type === "render" && ["queued", "running"].includes(job.status)), [project.jobs]);
  const trackedRender = useMemo(() => trackedRenderId ? project.jobs.find((job) => job.id === trackedRenderId) : undefined, [project.jobs, trackedRenderId]);

  useEffect(() => {
    const refresh = () => void getArtifact().then((result) => {
      setResolvedArtifact(result);
      setRenderable(Boolean(result?.artifact.capabilities.render && ["preview-ready", "rendered", "failed"].includes(result.artifact.status)));
      setArtifactHistory({ undo: Boolean(result?.artifact.history.length), redo: Boolean(result?.artifact.redoStack.length) });
    }).catch(() => { setResolvedArtifact(null); setRenderable(false); setArtifactHistory({ undo: false, redo: false }); });
    refresh();
    const timer = window.setInterval(refresh, 2_000);
    window.addEventListener("kanvis:artifact-changed", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("kanvis:artifact-changed", refresh); };
  }, [project.revision]);

  async function handleStartRender() {
    if (activeRender || startingRender) return;
    setRenderError("");
    setStartingRender(true);
    try {
      const job = await startRender(exportQuality, exportFormat);
      setTrackedRenderId(job.id);
      await load(true);
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : "渲染操作失败");
    } finally {
      setStartingRender(false);
    }
  }

  async function handleCancelRender() {
    if (!activeRender) return;
    setRenderError("");
    try {
      await cancelRender(activeRender.id);
      await load(true);
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : "取消导出失败");
    }
  }

  async function handleOpenProject(event: FormEvent) {
    event.preventDefault();
    if (!projectPath.trim() || openingProject) return;
    setOpeningProject(true);
    setProjectOpenMessage("");
    try {
      const result = await openExistingProject(projectPath.trim());
      if (result.url) window.location.assign(result.url);
      else setProjectOpenMessage("已交给 Codex 打开该工程；当前项目不会被覆盖。");
    } catch (error) {
      setProjectOpenMessage(error instanceof Error ? error.message : "工程打开失败。");
    } finally {
      setOpeningProject(false);
    }
  }

  const embedded = isEmbedMode();
  const displayedRender = activeRender ?? trackedRender;
  const closeExport = () => {
    if (activeRender) return;
    setExportOpen(false);
    if (trackedRender && !["queued", "running"].includes(trackedRender.status)) setTrackedRenderId("");
  };

  return (
    <header className="topbar">
      <a className="brand-lockup" href={KANVIS_HOMEPAGE_URL} target="_blank" rel="noopener noreferrer" title="打开 Kanvis 官网"><div className="brand-mark"><FileVideo2 size={18} strokeWidth={2.4} /></div><span className="brand-name">KANVIS</span><span className="phase-chip">KANVIS STUDIO</span><ExternalLink size={12} /></a>
      {embedded ? null : <button aria-expanded={projectMenuOpen} className="project-switcher" onClick={() => setProjectMenuOpen((value) => !value)} type="button"><span>打开视频项目</span><ChevronDown size={14} /></button>}
      {embedded || !projectMenuOpen ? null : <form className="project-open-menu" onSubmit={handleOpenProject}>
        <div><FolderOpen size={16} /><span><strong>打开已有 Kanvis 工程</strong><small>完整工程目录可无损继续编辑</small></span></div>
        <label htmlFor="project-directory">工程文件夹路径</label>
        <input autoFocus id="project-directory" onChange={(event) => setProjectPath(event.target.value)} placeholder="例如 D:\\视频项目\\我的工程" value={projectPath} />
        <button disabled={!projectPath.trim() || openingProject} type="submit">{openingProject ? "正在打开…" : "打开工程"}</button>
        <p><b>完整工程目录</b>：保留字幕、特效、轨道与撤销历史。<br /><b>只有 MP4</b>：请作为视频素材导入，无法恢复原图层。</p>
        {projectOpenMessage ? <em>{projectOpenMessage}</em> : null}
      </form>}
      <div className="topbar-spacer" />
      <div className={`connection-pill ${renderError ? "error" : connection}`}><Cloud size={13} /><span>{renderError || (activeRender ? `${activeRender.message} · ${Math.round(activeRender.progress * 100)}%` : connectionMessage)}</span></div>
      {embedded ? null : <div className="segmented-control" aria-label="视图模式"><button className={mode === "editor" ? "active" : ""} onClick={() => setMode("editor")} type="button"><PanelLeft size={14} />视频工作台</button><button className={mode === "wizard" ? "active" : ""} onClick={() => setMode("wizard")} type="button"><Workflow size={14} />工作流与服务</button></div>}
      <div className="history-actions"><button aria-label={mode === "editor" ? "撤销特效修改" : "撤销"} disabled={mode === "editor" && !artifactHistory.undo} onClick={() => mode === "editor" ? window.dispatchEvent(new CustomEvent("kanvis:artifact-history", { detail: "undo" })) : void undo()} title="撤销（Ctrl+Z）" type="button"><Undo2 size={16} /></button><button aria-label={mode === "editor" ? "重做特效修改" : "重做"} disabled={mode === "editor" && !artifactHistory.redo} onClick={() => mode === "editor" ? window.dispatchEvent(new CustomEvent("kanvis:artifact-history", { detail: "redo" })) : void redo()} title="重做（Ctrl+Shift+Z / Ctrl+Y）" type="button"><Redo2 size={16} /></button></div>
      {mode === "editor" ? <button className={`export-button ${activeRender ? "rendering" : ""}`} disabled={!activeRender && !renderable} onClick={() => { if (activeRender) setTrackedRenderId(activeRender.id); setExportOpen(true); }} type="button">{activeRender ? <><LoaderCircle className="spin" size={13} /> 导出 {Math.round(activeRender.progress * 100)}%</> : <>导出视频 <span>{exportFormat.toUpperCase()}</span></>}</button> : null}
      <ExportDialog
        active={Boolean(activeRender)}
        artifact={resolvedArtifact}
        embedded={embedded}
        error={renderError}
        format={exportFormat}
        job={displayedRender}
        onCancel={() => void handleCancelRender()}
        onClose={closeExport}
        onStart={() => void handleStartRender()}
        open={exportOpen}
        quality={exportQuality}
        setFormat={setExportFormat}
        setQuality={setExportQuality}
        starting={startingRender}
      />
    </header>
  );
}

function ExportDialog({ active, artifact, embedded, error, format, job, onCancel, onClose, onStart, open, quality, setFormat, setQuality, starting }: {
  active: boolean;
  artifact: ResolvedArtifactClient | null;
  embedded: boolean;
  error: string;
  format: ExportFormat;
  job?: Job | undefined;
  onCancel: () => void;
  onClose: () => void;
  onStart: () => void;
  open: boolean;
  quality: "draft" | "standard" | "high";
  setFormat: (format: ExportFormat) => void;
  setQuality: (quality: "draft" | "standard" | "high") => void;
  starting: boolean;
}) {
  if (!open) return null;
  const canvas = artifact?.artifact.canvas;
  const videoOutputIndex = artifact?.artifact.outputs.findIndex((output) => output.kind === "video") ?? -1;
  const videoOutput = videoOutputIndex >= 0 ? artifact?.outputs[videoOutputIndex] : undefined;
  const fileName = videoOutput?.absolutePath.split(/[\\/]/).at(-1) ?? job?.outputFile?.split(/[\\/]/).at(-1) ?? `Kanvis-export.${format === "prores" ? "mov" : format}`;
  const staleOutput = artifact?.artifact.status === "preview-ready" && videoOutputIndex >= 0;
  const running = job?.status === "queued" || job?.status === "running";
  const succeeded = job?.status === "succeeded";
  const failed = job?.status === "failed" || job?.status === "canceled";
  const progress = Math.max(0, Math.min(100, Math.round((job?.progress ?? 0) * 100)));
  const duration = canvas ? `${Math.floor(canvas.durationFrames / canvas.fps / 60)}:${Math.floor(canvas.durationFrames / canvas.fps % 60).toString().padStart(2, "0")}` : "--:--";
  const qualityOptions = [
    { value: "draft" as const, title: "快速预览", detail: "较小文件 · 适合快速检查" },
    { value: "standard" as const, title: "标准成片", detail: "推荐 · 速度与画质平衡" },
    { value: "high" as const, title: "高质量", detail: "更高码率 · 导出时间更长" },
  ];
  const formatOptions: Array<{ value: ExportFormat; title: string; detail: string; codec: string }> = [
    { value: "mp4", title: "MP4", detail: "H.264 + AAC · 最大兼容", codec: "MP4 · H.264 + AAC" },
    { value: "webm", title: "WebM", detail: "VP9 + Opus · 开放格式", codec: "WebM · VP9 + Opus" },
    { value: "gif", title: "GIF", detail: "动画 · 无音频 · 社交分享", codec: "GIF · 动画" },
    { value: "prores", title: "ProRes", detail: "Apple ProRes 422 · 后期剪辑", codec: "ProRes 422 · MOV" },
  ];
  const currentFormat = formatOptions.find((option) => option.value === format) ?? formatOptions[0]!;

  return <div className="export-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !active) onClose(); }}>
    <section aria-label="导出视频" aria-modal="true" className="export-dialog" role="dialog">
      <header><div><strong>导出视频</strong><span>{running ? "正在生成成片" : succeeded ? "导出完成" : failed ? "导出未完成" : "确认参数后开始导出"}</span></div><button aria-label="关闭导出面板" disabled={active} onClick={onClose} type="button"><X size={16} /></button></header>
      {running ? <div className="export-progress-state">
        <LoaderCircle className="spin" size={34} />
        <strong>{job?.message || "正在准备导出"}</strong>
        <span>请保持工作台打开，完成前不会覆盖旧成片。</span>
        <div className="export-progress-track"><i style={{ width: `${progress}%` }} /></div>
        <output>{progress}%</output>
        <button className="danger" onClick={onCancel} type="button">取消导出</button>
      </div> : succeeded ? <div className="export-result-state success">
        <CheckCircle2 size={42} />
        <strong>视频已成功导出</strong>
        <span>{fileName}</span>
        <p>已完成视频、音频、时长和文件完整性检查。</p>
        <div>{!embedded && videoOutputIndex >= 0 ? <a download={fileName} href={`/api/artifact-output?index=${videoOutputIndex}`}><Download size={15} />下载成片</a> : null}<button onClick={onClose} type="button">继续编辑</button></div>
      </div> : failed ? <div className="export-result-state failed">
        <AlertTriangle size={42} />
        <strong>{job?.status === "canceled" ? "导出已取消" : "导出失败"}</strong>
        <p>{job?.error?.message || error || "导出没有完成，请检查项目后重试。"}</p>
        <div><button onClick={onClose} type="button">返回编辑</button><button className="primary" onClick={onStart} type="button">重新导出</button></div>
      </div> : <>
        {staleOutput ? <div className="export-stale-notice"><AlertTriangle size={15} /><span><strong>当前有修改尚未导出</strong>左侧文件是上一次成片，本次导出会生成新文件。</span></div> : null}
        {error ? <div className="export-error-notice"><AlertTriangle size={14} />{error}</div> : null}
        <div className="export-summary-grid">
          <div><span>格式</span><strong>{currentFormat.codec}</strong></div>
          <div><span>分辨率</span><strong>{canvas ? `${canvas.width} × ${canvas.height}` : "自动"}</strong></div>
          <div><span>帧率</span><strong>{canvas ? `${canvas.fps} fps` : "自动"}</strong></div>
          <div><span>时长</span><strong>{duration}</strong></div>
        </div>
        <fieldset className="export-format-options"><legend>导出格式</legend>{formatOptions.map((option) => <label className={format === option.value ? "active" : ""} key={option.value}><input checked={format === option.value} name="export-format" onChange={() => setFormat(option.value)} type="radio" value={option.value} /><span><strong>{option.title}</strong><small>{option.detail}</small></span></label>)}</fieldset>
        <fieldset className="export-quality-options"><legend>画质</legend>{qualityOptions.map((option) => <label className={quality === option.value ? "active" : ""} key={option.value}><input checked={quality === option.value} name="export-quality" onChange={() => setQuality(option.value)} type="radio" value={option.value} /><span><strong>{option.title}</strong><small>{option.detail}</small></span></label>)}</fieldset>
        <footer><span>每次导出生成独立文件，不覆盖历史成片。</span><button onClick={onClose} type="button">取消</button><button className="primary" disabled={starting} onClick={onStart} type="button">{starting ? "正在启动…" : "开始导出"}</button></footer>
      </>}
    </section>
  </div>;
}

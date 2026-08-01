import { Film, Image, Layers3, LoaderCircle, Music, Search, Type, Upload, Video } from "lucide-react";
import { useRef, useState } from "react";

import * as api from "../api";
import { useEditorStore } from "../store";

const tabItems = [
  { id: "scenes" as const, label: "场景", icon: Layers3 },
  { id: "assets" as const, label: "素材", icon: Image },
  { id: "text" as const, label: "文字", icon: Type },
];

function detectKind(file: File): "image" | "video" | "audio" {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "webp", "gif", "svg"].includes(ext)) return "image";
  if (["mp4", "mov", "webm", "avi", "mkv"].includes(ext)) return "video";
  if (["mp3", "wav", "aac", "ogg", "m4a", "flac"].includes(ext)) return "audio";
  return "image";
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AssetPanel() {
  const { project, leftTab, setLeftTab, selectedSceneId, setSelection } = useEditorStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError("");
    try {
      await api.uploadAsset({ file, kind: detectKind(file) });
      // 上传成功后，store.load() 会通过 SSE 触发刷新
      event.target.value = "";
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "素材上传失败");
    } finally {
      setUploading(false);
    }
  }

  return (
    <aside className="asset-panel panel-surface">
      <div className="panel-tabs">
        {tabItems.map((tab) => {
          const Icon = tab.icon;
          return (
            <button className={leftTab === tab.id ? "active" : ""} onClick={() => setLeftTab(tab.id)} type="button" key={tab.id}>
              <Icon size={15} />{tab.label}
            </button>
          );
        })}
      </div>
      <div className="asset-search"><Search size={14} /><span>搜索项目内容</span></div>
      {leftTab === "scenes" ? (
        <div className="scene-list">
          <div className="section-label"><span>场景</span><span>{project.scenes.length}</span></div>
          {project.scenes.map((scene, index) => (
            <button
              type="button"
              className={`scene-card ${scene.id === selectedSceneId ? "active" : ""}`}
              onClick={() => setSelection(scene.id)}
              key={scene.id}
            >
              <div className="scene-thumb" style={{ background: scene.color }}>
                <span>{String(index + 1).padStart(2, "0")}</span>
                <div style={{ background: scene.elements.find((element) => element.type === "shape")?.type === "shape" ? scene.elements.find((element) => element.type === "shape")?.fill : "#22d3b6" }} />
              </div>
              <div><strong>{scene.name}</strong><span>{(scene.durationMs / 1000).toFixed(1)}s</span></div>
            </button>
          ))}
        </div>
      ) : leftTab === "assets" ? (
        <div className="asset-bin">
          <div className="section-label">
            <span>项目素材</span>
            <span>{project.assets.length}</span>
          </div>
          <input ref={fileInputRef} type="file" style={{ display: "none" }} onChange={handleFileChange} accept="image/*,video/*,audio/*" />
          <button className="asset-upload-btn" disabled={uploading} onClick={() => fileInputRef.current?.click()} type="button">
            {uploading ? <LoaderCircle size={16} className="spin" /> : <Upload size={16} />}
            {uploading ? "上传中…" : "导入素材"}
          </button>
          {uploadError ? <div className="asset-upload-error">{uploadError}</div> : null}
          <div className="asset-list">
            {project.assets.length === 0 ? (
              <div className="empty-panel-state">
                <Image size={22} />
                <strong>还没有项目素材</strong>
                <span>支持图片、视频和音频。</span>
              </div>
            ) : project.assets.map((asset) => {
              const Icon = asset.kind === "image" ? Image : asset.kind === "video" ? Video : Music;
              return (
                <div className="asset-item" key={asset.id} title={`${asset.name} · ${asset.mimeType}`}>
                  <Icon size={14} />
                  <div className="asset-item-info">
                    <strong>{asset.name}</strong>
                    <small>{asset.kind}{asset.durationMs ? ` · ${(asset.durationMs / 1000).toFixed(1)}s` : ""}</small>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="text-presets">
          <div className="section-label"><span>文字预设</span><span>M3 预览</span></div>
          <button type="button" className="text-preset-item" title="大标题预设">
            <strong>大标题</strong>
            <span>Bold · 92px · 居中</span>
          </button>
          <button type="button" className="text-preset-item" title="正文说明预设">
            <strong>正文说明</strong>
            <span>Regular · 42px · 左对齐</span>
          </button>
          <button type="button" className="text-preset-item" title="字幕条预设">
            <strong>字幕条</strong>
            <span>Semibold · 36px · 居中带背景</span>
          </button>
          <button type="button" className="text-preset-item" title="强调引用预设">
            <strong>强调引用</strong>
            <span>Bold · 56px · 引号包裹</span>
          </button>
          <button type="button" className="text-preset-item" title="数据指标预设">
            <strong>数据指标</strong>
            <span>Black · 120px · 大数字</span>
          </button>
          <div className="text-preset-hint">
            <Type size={12} />
            <span>预设样式将在选中文字图层后应用到 Inspector。M3 阶段提供完整样式编辑器。</span>
          </div>
        </div>
      )}
      <div className="panel-footer-note"><Film size={13} /> HyperFrames project model</div>
    </aside>
  );
}
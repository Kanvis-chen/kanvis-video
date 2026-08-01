import { Maximize2, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Rnd } from "react-rnd";

import type { Caption, EditableLayer, EditableLayerPatch, VisualArtifact } from "@visualhyper/core";

import { hasTextDraftChanged, isTextEditCancelShortcut, isTextEditSaveShortcut } from "./text-editing";
import { resolveTrackControls, useEditorStore } from "../store";

export type LayerPreviewDraft = {
  sequence: number;
  layerId: string;
  patch: EditableLayerPatch;
};

export function ArtifactCanvas({
  artifact,
  videoSrc,
  previewUrl,
  selectedLayerId,
  onSelect,
  onCommit,
  currentFrame,
  playing,
  previewDraft,
  captions,
  onCaptionCommit,
  onTimeChange,
  onPlayingChange,
}: {
  artifact: VisualArtifact;
  videoSrc: string | null;
  previewUrl: string;
  selectedLayerId: string;
  onSelect: (layerId: string) => void;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
  currentFrame: number;
  playing: boolean;
  previewDraft: LayerPreviewDraft | null;
  captions: Caption[];
  onCaptionCommit: (captionId: string, text: string) => Promise<boolean>;
  onTimeChange: (frame: number) => void;
  onPlayingChange: (playing: boolean) => void;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLIFrameElement>(null);
  const previewAudioRef = useRef<HTMLVideoElement>(null);
  const previewAudioStarting = useRef(false);
  // 预览缩放模式：'fit'=适配窗口，'actual'=100% 实际尺寸，或具体数值
  const [scaleMode, setScaleMode] = useState<"fit" | "actual">("fit");
  const [userScale, setUserScale] = useState(1);
  const [scale, setScale] = useState(1);
  const [muted, setMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState("");
  // Preview bridge 版本协商：0=未知，3=支持 transition/effects
  // iframe 加载后通过 BRIDGE_READY/PONG 上报版本，UI 侧据此判断能力
  const [bridgeVersion, setBridgeVersion] = useState(0);
  const canvas = artifact.canvas;
  const activeCaption = canvas ? activeCaptionAtFrame(captions, currentFrame, canvas.fps) : undefined;
  const previewOrigin = previewUrl ? new URL(previewUrl).origin : "*";
  // 轨道控件状态（mute/hide/solo）：从全局 store 读取，影响预览显示与音频
  const trackControls = useEditorStore((store) => store.trackControls);
  // 若任一音频轨道被静音，预览音频也静音（粗粒度，单轨静音需要 preview iframe 支持）
  const anyAudioMuted = artifact.editableLayers.some((layer) => layer.kind === "audio" && resolveTrackControls(layer.id, layer.kind, trackControls).muted);

  // 滚轮缩放：Ctrl/Cmd + 滚轮 = 以鼠标位置为中心缩放
  // 标记用户主动缩放，避免 ResizeObserver 在用户缩放后被 fit 计算覆盖
  const userZoomed = useRef(false);
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || !canvas) return;
    // fit 模式：按窗口比例自动缩放，去掉旧版 Math.max(1, ...) 下限避免竖屏视频溢出
    // 但用户主动 Ctrl+滚轮缩放过的话，保留用户缩放值，不被 resize 覆盖
    const update = () => {
      if (scaleMode === "fit") {
        const fitScale = Math.min(
          (shell.clientWidth - 32) / canvas.width,
          (shell.clientHeight - 54) / canvas.height,
        );
        const safeFit = fitScale > 0 ? fitScale : 0.1;
        if (userZoomed.current) {
          // 用户已主动缩放：保留 scale，不被 fit 计算覆盖
          return;
        }
        setScale(safeFit);
        setUserScale(safeFit);
      } else {
        // actual 模式：100% 实际尺寸，由用户通过拖拽平移查看
        setScale(1);
        setUserScale(1);
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [canvas, scaleMode]);

  const onWheelZoom = (event: WheelEvent) => {
    if (!canvas || !shellRef.current) return;
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const delta = event.deltaY > 0 ? 0.9 : 1.1;
    setUserScale((prev) => {
      const next = Math.max(0.1, Math.min(4, prev * delta));
      setScale(next);
      return next;
    });
    userZoomed.current = true;
  };
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    shell.addEventListener("wheel", onWheelZoom, { passive: false });
    return () => shell.removeEventListener("wheel", onWheelZoom);
  }, [canvas]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !canvas) return;
    const time = currentFrame / canvas.fps;
    if (Math.abs(video.currentTime - time) > .08) video.currentTime = time;
  }, [canvas, currentFrame]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (playing) void video.play().catch(() => onPlayingChange(false));
    else video.pause();
  }, [onPlayingChange, playing]);
  useEffect(() => {
    setPreviewAudioSrc("");
    setBridgeVersion(0);
    if (!previewUrl) return;
    const receive = (event: MessageEvent) => {
      if (event.source !== previewRef.current?.contentWindow || event.origin !== previewOrigin) return;
      const message = event.data as { type?: unknown; audioSrc?: unknown; bridgeVersion?: unknown } | null;
      if (!message) return;
      // 版本协商：BRIDGE_READY（iframe 主动上报）和 PONG（响应 PING）
      if ((message.type === "KANVIS_PREVIEW_BRIDGE_READY" || message.type === "KANVIS_PREVIEW_PONG") && typeof message.bridgeVersion === "number") {
        setBridgeVersion(message.bridgeVersion);
      }
      if (message.type !== "KANVIS_PREVIEW_MEDIA" || typeof message.audioSrc !== "string") return;
      setAudioBlocked(false);
      setPreviewAudioSrc(resolvePreviewMediaUrl(previewUrl, message.audioSrc));
    };
    window.addEventListener("message", receive);
    // 主动探测 bridge 版本（iframe 可能已加载，PING 触发 PONG 响应）
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_PING" }, previewOrigin);
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_DISCOVER_MEDIA" }, previewOrigin);
    return () => window.removeEventListener("message", receive);
  }, [previewOrigin, previewUrl]);
  // 版本协商结果：bridgeVersion < 3 时不支持转场/特效预览，输出开发警告
  useEffect(() => {
    if (bridgeVersion > 0 && bridgeVersion < 3) {
      console.warn(`[Kanvis] Preview bridge v${bridgeVersion} 不支持转场/特效实时预览，请刷新预览或更新 HyperFrames 引擎。`);
    }
  }, [bridgeVersion]);
  useEffect(() => {
    const audio = previewAudioRef.current;
    if (!audio || !canvas) return;
    const time = currentFrame / canvas.fps;
    // 任一音频轨道被静音时，预览整体静音（单轨静音需 preview iframe 支持）
    const effectiveMuted = muted || anyAudioMuted;
    audio.muted = effectiveMuted;
    if (Math.abs(audio.currentTime - time) > (playing ? .22 : .04)) audio.currentTime = time;
    if (!playing) { previewAudioStarting.current = false; audio.pause(); return; }
    if (audio.paused && !previewAudioStarting.current && !audioBlocked) {
      previewAudioStarting.current = true;
      void audio.play().then(() => { previewAudioStarting.current = false; setAudioBlocked(false); }).catch((error: unknown) => {
        previewAudioStarting.current = false;
        console.warn("KANVIS_PREVIEW_AUDIO_PLAY_FAILED", error);
        setAudioBlocked(true);
      });
    }
  }, [anyAudioMuted, audioBlocked, canvas, currentFrame, muted, playing, previewAudioSrc]);
  useEffect(() => {
    if (!previewUrl || !canvas || !playing) return;
    const startedAt = performance.now();
    const startFrame = currentFrame;
    let animationFrame = 0;
    const tick = (now: number) => {
      const nextFrame = Math.min(canvas.durationFrames - 1, startFrame + Math.floor((now - startedAt) * canvas.fps / 1_000));
      onTimeChange(nextFrame);
      if (nextFrame >= canvas.durationFrames - 1) { onPlayingChange(false); return; }
      animationFrame = requestAnimationFrame(tick);
    };
    animationFrame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animationFrame);
  // currentFrame is intentionally captured only when playback starts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvas, onPlayingChange, onTimeChange, playing, previewUrl]);
  useEffect(() => {
    if (!previewUrl || !canvas) return;
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SEEK", time: currentFrame / canvas.fps, playing, muted: muted || anyAudioMuted }, previewOrigin);
  }, [anyAudioMuted, canvas, currentFrame, muted, playing, previewOrigin, previewUrl]);
  useEffect(() => {
    if (!previewUrl) return;
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SYNC_LAYERS", layers: artifact.editableLayers }, previewOrigin);
  }, [artifact.editRevision, artifact.editableLayers, previewOrigin, previewUrl]);
  // B3 修复:把 UI 层的 trackControls(hidden/muted)同步给 preview iframe，
  // 不然小眼睛在 UI 上变了但 engine 里的元素不会消失
  useEffect(() => {
    if (!previewUrl) return;
    const serialized: Record<string, { hidden: boolean; muted: boolean }> = {};
    artifact.editableLayers.forEach((layer) => {
      const resolved = resolveTrackControls(layer.id, layer.kind, trackControls);
      if (resolved.hidden || resolved.muted) serialized[layer.id] = resolved;
    });
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SYNC_TRACK_CONTROLS", trackControls: serialized }, previewOrigin);
  }, [artifact.editableLayers, previewOrigin, previewUrl, trackControls]);
  useEffect(() => {
    if (!previewUrl || !previewDraft) return;
    previewRef.current?.contentWindow?.postMessage({
      type: "KANVIS_PREVIEW_LAYER_DRAFT",
      layer: { id: previewDraft.layerId, ...previewDraft.patch },
    }, previewOrigin);
  }, [previewDraft, previewOrigin, previewUrl]);

  if (!canvas) return <div className="artifact-canvas-empty">该视频没有声明可编辑画布。</div>;
  const togglePlayback = () => {
    if (previewUrl) {
      const nextPlaying = !playing;
      const audio = previewAudioRef.current;
      if (audio) {
        audio.currentTime = currentFrame / canvas.fps;
        if (nextPlaying && audio.paused) {
          previewAudioStarting.current = true;
          audio.muted = muted;
          void audio.play().then(() => { previewAudioStarting.current = false; setAudioBlocked(false); }).catch((error: unknown) => {
            previewAudioStarting.current = false;
            console.warn("KANVIS_PREVIEW_AUDIO_PLAY_FAILED", error);
            setAudioBlocked(true);
          });
        } else if (!nextPlaying) { previewAudioStarting.current = false; audio.pause(); }
      }
      previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SEEK", time: currentFrame / canvas.fps, playing: nextPlaying, muted }, previewOrigin);
      onPlayingChange(nextPlaying);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().then(() => onPlayingChange(true)).catch(() => onPlayingChange(false));
    } else {
      video.pause();
      onPlayingChange(false);
    }
  };
  const toggleAudio = () => {
    const audio = previewAudioRef.current;
    if (audioBlocked && !muted && audio) {
      previewAudioStarting.current = true;
      audio.muted = false;
      void audio.play().then(() => { previewAudioStarting.current = false; setAudioBlocked(false); }).catch((error: unknown) => {
        previewAudioStarting.current = false;
        console.warn("KANVIS_PREVIEW_AUDIO_PLAY_FAILED", error);
        setAudioBlocked(true);
      });
      return;
    }
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (audio) audio.muted = nextMuted;
  };
  return (
    <div className="artifact-canvas-shell" ref={shellRef}>
      <div
        className="artifact-canvas-stage"
        style={{ width: canvas.width, height: canvas.height, transform: `translate(-50%, -50%) scale(${scale})` }}
      >
        {previewUrl ? <iframe allow="autoplay" className="artifact-canvas-video artifact-live-composition" onLoad={() => { previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_DISCOVER_MEDIA" }, previewOrigin); previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SYNC_LAYERS", layers: artifact.editableLayers }, previewOrigin); previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SEEK", time: currentFrame / canvas.fps, playing, muted }, previewOrigin); if (previewDraft) previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_LAYER_DRAFT", layer: { id: previewDraft.layerId, ...previewDraft.patch } }, previewOrigin); }} ref={previewRef} src={previewUrl} title="HyperFrames 实时特效画布" /> : videoSrc ? <video className="artifact-canvas-video" controls={false} muted={muted} onEnded={() => onPlayingChange(false)} onPause={() => onPlayingChange(false)} onPlay={() => onPlayingChange(true)} onTimeUpdate={(event) => onTimeChange(Math.round(event.currentTarget.currentTime * canvas.fps))} preload="metadata" ref={videoRef} src={videoSrc} /> : null}
        {previewAudioSrc ? <video aria-hidden="true" className="artifact-preview-audio-source" muted={muted} playsInline preload="auto" ref={previewAudioRef} src={previewAudioSrc} /> : null}
        <div className="artifact-canvas-dim" />
        {artifact.editableLayers.filter((layer) => !layer.deleted && layer.visible
          && !resolveTrackControls(layer.id, layer.kind, trackControls).hidden
          && layer.allowedEdits.some((property) => ["x", "y", "width", "height", "rotation", "opacity", "visible", "locked", "text"].includes(property))
          && currentFrame >= layer.startFrame
          && currentFrame < layer.startFrame + layer.durationFrames).map((layer) => (
          <LayerBox
            key={layer.id}
            layer={layer}
            scale={scale}
            selected={layer.id === selectedLayerId}
            activeCaption={layer.kind === "caption" ? activeCaption : undefined}
            onSelect={() => onSelect(layer.id)}
            onDraft={(patch) => previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_LAYER_DRAFT", layer: { id: layer.id, ...patch } }, previewOrigin)}
            onCommit={(patch) => onCommit(layer.id, patch)}
            onCaptionDraft={(caption) => previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_CAPTION_DRAFT", caption }, previewOrigin)}
            onCaptionCommit={onCaptionCommit}
            onBeginCaptionEdit={() => onPlayingChange(false)}
          />
        ))}
      </div>
      <div className="artifact-playback-controls">
        <button aria-label="后退五秒" onClick={() => { onPlayingChange(false); onTimeChange(Math.max(0, currentFrame - canvas.fps * 5)); }} type="button"><SkipBack size={14} /></button>
        <button aria-label={playing ? "暂停预览" : "播放预览"} className="primary" onClick={togglePlayback} type="button">{playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <button aria-label="前进五秒" onClick={() => { onPlayingChange(false); onTimeChange(Math.min(canvas.durationFrames - 1, currentFrame + canvas.fps * 5)); }} type="button"><SkipForward size={14} /></button>
        <span>{formatPlaybackTime(currentFrame / canvas.fps)} / {formatPlaybackTime(canvas.durationFrames / canvas.fps)}</span>
        <input aria-label="预览进度" max={canvas.durationFrames - 1} min={0} onChange={(event) => { onPlayingChange(false); onTimeChange(Number(event.target.value)); }} type="range" value={currentFrame} />
        <button aria-label={audioBlocked && !muted ? "启用声音" : muted ? "打开声音" : "静音"} onClick={toggleAudio} type="button">{muted || audioBlocked ? <VolumeX size={14} /> : <Volume2 size={14} />}</button>
        <button aria-label="全屏预览" onClick={() => void shellRef.current?.requestFullscreen()} type="button"><Maximize2 size={14} /></button>
        <span className="preview-zoom-divider" />
        <button aria-label={scaleMode === "fit" ? "当前适配窗口，点击切换到实际尺寸" : "当前实际尺寸，点击切换到适配窗口"} className={`preview-zoom-toggle ${scaleMode === "fit" ? "active" : ""}`} onClick={() => { setScaleMode((m) => { const next = m === "fit" ? "actual" : "fit"; if (next === "fit") userZoomed.current = false; return next; }); }} title="切换适配/实际尺寸（Ctrl+滚轮缩放）" type="button">{Math.round(scale * 100)}%</button>
      </div>
      {previewUrl ? <div className="artifact-live-badge">实时特效编辑 · {audioBlocked && !muted ? "点击启用声音" : muted ? "已静音" : "原声开启"}</div> : null}
    </div>
  );
}

export function resolvePreviewMediaUrl(previewUrl: string, candidate: string) {
  try {
    const base = new URL(previewUrl);
    const resolved = new URL(candidate, base);
    return resolved.origin === base.origin && ["http:", "https:"].includes(resolved.protocol) ? resolved.href : "";
  } catch { return ""; }
}

export function activeCaptionAtFrame(captions: Caption[], currentFrame: number, fps: number): Caption | undefined {
  if (!Number.isFinite(currentFrame) || !Number.isFinite(fps) || fps <= 0) return undefined;
  const timeMs = currentFrame / fps * 1_000;
  return captions.find((caption) => timeMs >= caption.startMs && timeMs < caption.endMs);
}

function formatPlaybackTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
}

function LayerBox({ layer, scale, selected, activeCaption, onSelect, onDraft, onCommit, onCaptionDraft, onCaptionCommit, onBeginCaptionEdit }: {
  layer: EditableLayer;
  scale: number;
  selected: boolean;
  activeCaption?: Caption | undefined;
  onSelect: () => void;
  onDraft: (patch: EditableLayerPatch) => void;
  onCommit: (patch: EditableLayerPatch) => Promise<boolean>;
  onCaptionDraft: (caption: Pick<Caption, "id" | "text">) => void;
  onCaptionCommit: (captionId: string, text: string) => Promise<boolean>;
  onBeginCaptionEdit: () => void;
}) {
  const [draft, setDraft] = useState({ x: layer.x, y: layer.y, width: layer.width, height: layer.height });
  const [editingText, setEditingText] = useState(false);
  const [textDraft, setTextDraft] = useState(layer.text ?? "");
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState("");
  const [savingText, setSavingText] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const savingTextRef = useRef(false);
  const textDraftRef = useRef(layer.text ?? "");
  const originalTextRef = useRef(layer.text ?? "");
  const editingTextRef = useRef(false);
  const editingCaptionIdRef = useRef<string | null>(null);
  const captionDraftRef = useRef("");
  const originalCaptionTextRef = useRef("");
  const onDraftRef = useRef(onDraft);
  const onCaptionDraftRef = useRef(onCaptionDraft);
  const interacting = useRef(false);
  onDraftRef.current = onDraft;
  onCaptionDraftRef.current = onCaptionDraft;
  useEffect(() => {
    if (!interacting.current) setDraft({ x: layer.x, y: layer.y, width: layer.width, height: layer.height });
  }, [layer.height, layer.width, layer.x, layer.y]);
  useEffect(() => {
    if (editingTextRef.current) return;
    const next = layer.text ?? "";
    originalTextRef.current = next;
    textDraftRef.current = next;
    setTextDraft(next);
  }, [layer.text]);
  useEffect(() => {
    if (!editingText && !editingCaptionId) return;
    const editor = textAreaRef.current;
    if (!editor) return;
    editor.focus();
    const end = editor.value.length;
    editor.setSelectionRange(end, end);
  }, [editingCaptionId, editingText]);
  useEffect(() => () => {
    if (editingTextRef.current) onDraftRef.current({ text: originalTextRef.current });
    if (editingCaptionIdRef.current) onCaptionDraftRef.current({ id: editingCaptionIdRef.current, text: originalCaptionTextRef.current });
  }, []);
  const canMove = !layer.locked && layer.allowedEdits.includes("x") && layer.allowedEdits.includes("y");
  const canResize = !layer.locked && layer.allowedEdits.includes("width") && layer.allowedEdits.includes("height");
  const canEditText = !layer.locked && typeof layer.text === "string" && layer.allowedEdits.includes("text");
  const canEditCaption = !layer.locked && layer.kind === "caption" && Boolean(activeCaption);
  const beginTextEdit = () => {
    if (!canEditText) return;
    onSelect();
    originalTextRef.current = layer.text ?? "";
    textDraftRef.current = layer.text ?? "";
    setTextDraft(layer.text ?? "");
    editingTextRef.current = true;
    setEditingText(true);
  };
  const beginCaptionEdit = () => {
    if (!canEditCaption || !activeCaption) return;
    onBeginCaptionEdit();
    onSelect();
    originalCaptionTextRef.current = activeCaption.text;
    captionDraftRef.current = activeCaption.text;
    setCaptionDraft(activeCaption.text);
    editingCaptionIdRef.current = activeCaption.id;
    setEditingCaptionId(activeCaption.id);
  };
  const cancelTextEdit = () => {
    if (savingTextRef.current) return;
    editingTextRef.current = false;
    setEditingText(false);
    setSavingText(false);
    textDraftRef.current = originalTextRef.current;
    setTextDraft(originalTextRef.current);
    onDraft({ text: originalTextRef.current });
  };
  const cancelCaptionEdit = () => {
    const id = editingCaptionIdRef.current;
    if (!id || savingTextRef.current) return;
    editingCaptionIdRef.current = null;
    setEditingCaptionId(null);
    setSavingText(false);
    captionDraftRef.current = originalCaptionTextRef.current;
    setCaptionDraft(originalCaptionTextRef.current);
    onCaptionDraft({ id, text: originalCaptionTextRef.current });
  };
  const saveTextEdit = async () => {
    if (savingTextRef.current) return;
    const next = textDraftRef.current;
    if (!hasTextDraftChanged(originalTextRef.current, next)) {
      cancelTextEdit();
      return;
    }
    savingTextRef.current = true;
    setSavingText(true);
    const saved = await onCommit({ text: next });
    savingTextRef.current = false;
    setSavingText(false);
    if (!saved) return;
    originalTextRef.current = next;
    editingTextRef.current = false;
    setEditingText(false);
  };
  const saveCaptionEdit = async () => {
    const id = editingCaptionIdRef.current;
    if (!id || savingTextRef.current) return;
    const next = captionDraftRef.current;
    if (!hasTextDraftChanged(originalCaptionTextRef.current, next)) {
      cancelCaptionEdit();
      return;
    }
    savingTextRef.current = true;
    setSavingText(true);
    const saved = await onCaptionCommit(id, next);
    savingTextRef.current = false;
    setSavingText(false);
    if (!saved) return;
    originalCaptionTextRef.current = next;
    editingCaptionIdRef.current = null;
    setEditingCaptionId(null);
  };
  const editing = editingText || Boolean(editingCaptionId);
  useEffect(() => {
    if (!editing) return;
    const saveWhenClickingOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && editorRef.current?.contains(target)) return;
      if (editingCaptionIdRef.current) void saveCaptionEdit();
      else if (editingTextRef.current) void saveTextEdit();
    };
    window.addEventListener("pointerdown", saveWhenClickingOutside, true);
    return () => window.removeEventListener("pointerdown", saveWhenClickingOutside, true);
  }, [captionDraft, editing, textDraft]);
  return (
    <Rnd
      bounds="parent"
      className={`artifact-layer-box ${selected ? "selected" : ""} ${layer.locked ? "locked" : ""} ${canEditText || canEditCaption ? "text-editable" : ""} ${editing ? "text-editing" : ""}`}
      disableDragging={!canMove || editing}
      enableResizing={canResize && selected && !editing}
      onClick={onSelect}
      onDoubleClick={(event: MouseEvent) => { event.stopPropagation(); if (canEditCaption) beginCaptionEdit(); else beginTextEdit(); }}
      onDrag={(_event, data) => { setDraft((value) => ({ ...value, x: data.x, y: data.y })); onDraft({ x: data.x, y: data.y }); }}
      onDragStart={() => { interacting.current = true; onSelect(); }}
      onDragStop={(_event, data) => { interacting.current = false; setDraft((value) => ({ ...value, x: data.x, y: data.y })); onCommit({ x: Math.round(data.x), y: Math.round(data.y) }); }}
      onResize={(_event, _direction, element, _delta, position) => { const next = { x: position.x, y: position.y, width: element.offsetWidth, height: element.offsetHeight }; setDraft(next); onDraft(next); }}
      onResizeStart={() => { interacting.current = true; onSelect(); }}
      onResizeStop={(_event, _direction, element, _delta, position) => { interacting.current = false; setDraft({ x: position.x, y: position.y, width: element.offsetWidth, height: element.offsetHeight }); onCommit({
        x: Math.round(position.x),
        y: Math.round(position.y),
        width: Math.round(element.offsetWidth),
        height: Math.round(element.offsetHeight),
      }); }}
      position={{ x: draft.x, y: draft.y }}
      scale={scale}
      size={{ width: draft.width, height: draft.height }}
    >
      {editing ? <div className="artifact-layer-inline-editor" onDoubleClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} ref={editorRef}>
        <div className="artifact-layer-inline-heading"><strong>{editingCaptionId ? "编辑当前字幕" : "编辑画面文字"}</strong><span>输入时实时预览</span></div>
        <textarea
          aria-label={editingCaptionId ? `修改当前字幕：${originalCaptionTextRef.current}` : `修改${layer.name ?? layer.id}文案`}
          disabled={savingText}
          onChange={(event) => {
            const next = event.target.value;
            if (editingCaptionId) {
              captionDraftRef.current = next;
              setCaptionDraft(next);
              onCaptionDraft({ id: editingCaptionId, text: next });
            } else {
              textDraftRef.current = next;
              setTextDraft(next);
              onDraft({ text: next });
            }
          }}
          onKeyDown={(event) => {
            const key = { key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing };
            if (isTextEditCancelShortcut(key)) { event.preventDefault(); if (editingCaptionId) cancelCaptionEdit(); else cancelTextEdit(); }
            else if (isTextEditSaveShortcut(key)) { event.preventDefault(); if (editingCaptionId) void saveCaptionEdit(); else void saveTextEdit(); }
          }}
          onBlur={() => requestAnimationFrame(() => {
            if (editorRef.current?.contains(document.activeElement)) return;
            if (editingCaptionIdRef.current) void saveCaptionEdit();
            else if (editingTextRef.current) void saveTextEdit();
          })}
          ref={textAreaRef}
          value={editingCaptionId ? captionDraft : textDraft}
        />
        <div className="artifact-layer-inline-actions"><span>Enter 或点击空白处完成 · Shift+Enter 换行 · Esc 取消</span><button disabled={savingText} onClick={editingCaptionId ? cancelCaptionEdit : cancelTextEdit} type="button">取消</button><button className="primary" disabled={savingText} onClick={() => editingCaptionId ? void saveCaptionEdit() : void saveTextEdit()} type="button">{savingText ? "保存中…" : "完成"}</button></div>
      </div> : <><span>{layer.name ?? layer.id}</span>{(canEditText || canEditCaption) && selected ? <small>{canEditCaption ? "双击修改当前字幕" : "双击修改文字"}</small> : null}</>}
    </Rnd>
  );
}

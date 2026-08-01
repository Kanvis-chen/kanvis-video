// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
/** Timeline interaction model adapted from OpenCut Classic (MIT).
 * Upstream: https://github.com/OpenCut-app/opencut-classic
 * Copyright 2025-2026 OpenCut.
 *
 * Inline caption editing and drag state machine refined following the
 * architecture patterns documented by OpenChatCut (patterns only, no code).
 */
import type { Caption, EditableLayer, EditableLayerPatch, VisualArtifact } from "@visualhyper/core";
import { Eye, EyeOff, Lock, LockOpen, Minus, Plus, Scissors, Trash2, Volume2, VolumeX, ZoomIn } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";

import { resolveTrackControls, useEditorStore } from "../store";

const BASE_PIXELS_PER_SECOND = 22;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 5;
const MIN_DURATION_FRAMES = 3;
const DRAG_THRESHOLD_PX = 4;

type DragMode = "move" | "trim-start" | "trim-end";
type Draft = { id: string; startFrame: number; durationFrames: number };
type CaptionDraft = { id: string; startMs: number; endMs: number };
type Interaction =
  | { kind: "layer"; mode: DragMode; layer: EditableLayer; originX: number; moved: boolean; pointerId: number; target: Element }
  | { kind: "caption"; mode: "trim-start" | "trim-end"; caption: Caption; originX: number; moved: boolean; pointerId: number; target: Element }
  | null;

function formatTime(seconds: number, showFrames = false, fps = 30) {
  const minutes = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (showFrames) {
    const frame = Math.floor((seconds % 1) * fps);
    return `${minutes}:${secs.toString().padStart(2, "0")}:${frame.toString().padStart(2, "0")}`;
  }
  const rest = seconds - minutes * 60;
  return `${minutes}:${rest.toFixed(rest < 10 ? 1 : 0).padStart(rest < 10 ? 4 : 2, "0")}`;
}

function snapFrame(frame: number, fps: number, disabled: boolean) {
  if (disabled) return Math.round(frame);
  const interval = Math.max(1, Math.round(fps / 2));
  return Math.round(frame / interval) * interval;
}

export function clipPreviewFrame(layer: Pick<EditableLayer, "startFrame" | "durationFrames">, fps: number) {
  const entranceOffset = Math.min(Math.max(0, layer.durationFrames - 1), Math.max(1, Math.round(fps * .5)));
  return layer.startFrame + entranceOffset;
}

export function timelineSeekFrame(pointerRatio: number, durationFrames: number) {
  return Math.round(Math.max(0, Math.min(1, pointerRatio)) * Math.max(0, durationFrames - 1));
}

export function captionStartFrame(caption: { startMs: number }, fps: number) {
  return Math.max(0, Math.round(caption.startMs * fps / 1_000));
}

export function canSplitCaptionAtMs(caption: Pick<Caption, "endMs" | "startMs">, timeMs: number) {
  return Number.isInteger(timeMs) && timeMs > caption.startMs && timeMs < caption.endMs;
}

export function canSplitLayerAtFrame(layer: Pick<EditableLayer, "allowedEdits" | "durationFrames" | "locked" | "startFrame">, frame: number) {
  return Number.isInteger(frame)
    && !layer.locked
    && layer.allowedEdits.includes("startFrame")
    && layer.allowedEdits.includes("durationFrames")
    && frame > layer.startFrame
    && frame < layer.startFrame + layer.durationFrames;
}

export function timelineShortcutAction(input: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
}, layer: Pick<EditableLayer, "allowedEdits" | "deleted" | "durationFrames" | "locked" | "startFrame">, currentFrame: number) {
  if (input.repeat || layer.deleted) return null;
  if ((input.ctrlKey || input.metaKey) && input.key.toLowerCase() === "b" && canSplitLayerAtFrame(layer, currentFrame)) return "split" as const;
  if ((input.key === "Delete" || input.key === "Backspace") && !layer.locked) return "delete" as const;
  if (input.key === "ArrowLeft") return "seek-left" as const;
  if (input.key === "ArrowRight") return "seek-right" as const;
  return null;
}

export function ArtifactTimeline({ artifact, selectedLayerId, currentFrame, onSelect, onSeek, onCommit, onSplit, onDelete }: {
  artifact: VisualArtifact;
  selectedLayerId: string;
  currentFrame: number;
  onSelect: (layerId: string) => void;
  onSeek: (frame: number) => void;
  onCommit: (layerId: string, patch: EditableLayerPatch) => void;
  onSplit: (layerId: string, splitFrame: number) => Promise<boolean>;
  onDelete: (layerId: string) => Promise<boolean>;
}) {
  const canvas = artifact.canvas;
  const [expanded, setExpanded] = useState(false);
  // 轨道高度档位：compact=28px, standard=36px, comfortable=48px
  const [trackHeightMode, setTrackHeightMode] = useState<"compact" | "standard" | "comfortable">("standard");
  const trackHeight = trackHeightMode === "compact" ? 28 : trackHeightMode === "comfortable" ? 48 : 36;
  const [zoom, setZoom] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const [captionTimingDraft, setCaptionTimingDraft] = useState<CaptionDraft | null>(null);
  const captionTimingDraftRef = useRef<CaptionDraft | null>(null);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const interaction = useRef<Interaction>(null);
  // 右键上下文菜单（与剪映一致：在时间轴上右键即出 分割 / 删除 / 锁定 / 编辑）
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; kind: "layer" | "caption"; id: string } | null>(null);
  useEffect(() => {
    if (!ctxMenu) return;
    const onDown = () => setCtxMenu(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setCtxMenu(null); };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); };
  }, [ctxMenu]);
  function openContextMenu(event: ReactMouseEvent, kind: "layer" | "caption", id: string) {
    event.preventDefault();
    event.stopPropagation();
    setCtxMenu({ x: event.clientX, y: event.clientY, kind, id });
  }
  const canEditTiming = (layer: EditableLayer) => !layer.locked && layer.allowedEdits.includes("startFrame") && layer.allowedEdits.includes("durationFrames");
  const fps = canvas?.fps ?? 30;
  const durationSeconds = canvas ? canvas.durationFrames / fps : 0;
  const width = Math.max(960, durationSeconds * BASE_PIXELS_PER_SECOND * zoom);
  const pxPerFrame = width / Math.max(1, canvas?.durationFrames ?? 1);
  const pxPerMs = pxPerFrame * fps / 1000;
  const tickSeconds = zoom < .65 ? 20 : zoom < 1.4 ? 10 : zoom < 2.8 ? 5 : 2;
  const visibleLayers = artifact.editableLayers.filter((layer) => !layer.deleted);
  const effectLayers = visibleLayers.filter((layer) => !["caption", "video", "audio", "image"].includes(layer.kind));
  const mediaLayers = visibleLayers.filter((layer) => layer.kind === "video" || layer.kind === "image");
  const audioLayers = visibleLayers.filter((layer) => layer.kind === "audio");

  const project = useEditorStore((store) => store.project);
  const commitProject = useEditorStore((store) => store.commit);
  const setPlayheadMs = useEditorStore((store) => store.setPlayhead);
  const setSelection = useEditorStore((store) => store.setSelection);
  const trackControls = useEditorStore((store) => store.trackControls);
  const setTrackControl = useEditorStore((store) => store.setTrackControl);
  const captions = project?.captions ?? [];
  const projectDurationMs = project?.settings.durationMs ?? Math.round((canvas?.durationFrames ?? 1) / fps * 1_000);

  useEffect(() => {
    if (selectedCaptionId && !captions.some((caption) => caption.id === selectedCaptionId)) setSelectedCaptionId(null);
  }, [captions, selectedCaptionId]);

  // Caption inline edit state. Rendered as a sibling textarea (not nested in button),
  // following the same pattern documented by OpenChatCut's CaptionPreviewEditor.
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState("");
  const [captionSaving, setCaptionSaving] = useState(false);
  const [captionSaveError, setCaptionSaveError] = useState("");
  const captionEditorRef = useRef<HTMLTextAreaElement>(null);

  const saveCaptionEdit = async (): Promise<boolean> => {
    if (!editingCaptionId || captionSaving) return false;
    const caption = captions.find((item) => item.id === editingCaptionId);
    if (!caption || caption.text === captionDraft) {
      setEditingCaptionId(null);
      setCaptionSaveError("");
      return true;
    }
    setCaptionSaving(true);
    setCaptionSaveError("");
    const saved = await commitProject([{ type: "caption.update", captionId: editingCaptionId, text: captionDraft }], "修改字幕");
    setCaptionSaving(false);
    if (!saved) {
      setCaptionSaveError("字幕保存失败，请保留当前文字并重试。");
      return false;
    }
    setEditingCaptionId(null);
    return true;
  };
  const startCaptionEdit = async (captionId: string, text: string) => {
    if (editingCaptionId && editingCaptionId !== captionId && !await saveCaptionEdit()) return;
    setEditingCaptionId(captionId);
    setCaptionDraft(text);
    setCaptionSaveError("");
  };
  const cancelCaptionEdit = () => { if (!captionSaving) { setEditingCaptionId(null); setCaptionSaveError(""); } };
  const onCaptionEditorKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void saveCaptionEdit(); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelCaptionEdit(); }
  };

  useEffect(() => {
    if (!editingCaptionId) return;
    const editor = captionEditorRef.current;
    if (!editor) return;
    editor.focus();
    const end = editor.value.length;
    editor.setSelectionRange(end, end);
  }, [editingCaptionId]);

  // Exit caption edit when clicking outside the textarea (capture phase, like OpenChatCut).
  useEffect(() => {
    if (!editingCaptionId) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (!target.closest(".timeline-caption-editor") && !target.closest(".caption-clip")) {
        void saveCaptionEdit();
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [editingCaptionId, captionDraft, captions]);

  const ticks = useMemo(() => Array.from({ length: Math.ceil(durationSeconds / tickSeconds) + 1 }, (_, index) => index * tickSeconds), [durationSeconds, tickSeconds]);
  const showFrameTicks = zoom >= 2.8;
  const frameTicks = useMemo(() => {
    if (!showFrameTicks) return [];
    const frames: number[] = [];
    for (let s = 0; s <= durationSeconds; s++) {
      for (let f = 1; f < fps; f++) {
        frames.push(s + f / fps);
      }
    }
    return frames;
  }, [showFrameTicks, durationSeconds, fps]);

  useEffect(() => {
    function move(event: PointerEvent) {
      const active = interaction.current;
      if (!active || !canvas) return;
      const dx = event.clientX - active.originX;
      if (!active.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      if (!active.moved) {
        active.moved = true;
        if (active.kind === "layer") onSelect(active.layer.id);
      }
      if (active.kind === "caption") {
        const frameMs = 1_000 / fps;
        const rawDeltaMs = dx / Math.max(pxPerMs, Number.EPSILON);
        const deltaMs = event.altKey ? Math.round(rawDeltaMs) : Math.round(Math.round(rawDeltaMs / frameMs) * frameMs);
        const minimumMs = Math.max(1, Math.round(frameMs));
        const { caption, mode } = active;
        const next = mode === "trim-start"
          ? { id: caption.id, startMs: Math.max(0, Math.min(caption.endMs - minimumMs, caption.startMs + deltaMs)), endMs: caption.endMs }
          : { id: caption.id, startMs: caption.startMs, endMs: Math.max(caption.startMs + minimumMs, Math.min(projectDurationMs, caption.endMs + deltaMs)) };
        captionTimingDraftRef.current = next;
        setCaptionTimingDraft(next);
      } else {
        const deltaFrames = snapFrame(dx / pxPerFrame, fps, event.altKey);
        const { layer, mode } = active;
        if (mode === "move") {
          const next = { id: layer.id, startFrame: Math.max(0, Math.min(canvas.durationFrames - layer.durationFrames, layer.startFrame + deltaFrames)), durationFrames: layer.durationFrames };
          draftRef.current = next; setDraft(next);
        } else if (mode === "trim-start") {
          const mediaMinimumStart = ["video", "audio"].includes(layer.kind) ? layer.startFrame - (layer.mediaStartFrame ?? 0) : 0;
          const nextStart = Math.max(0, mediaMinimumStart, Math.min(layer.startFrame + layer.durationFrames - MIN_DURATION_FRAMES, layer.startFrame + deltaFrames));
          const next = { id: layer.id, startFrame: nextStart, durationFrames: layer.durationFrames + layer.startFrame - nextStart };
          draftRef.current = next; setDraft(next);
        } else {
          const nextDuration = Math.max(MIN_DURATION_FRAMES, Math.min(canvas.durationFrames - layer.startFrame, layer.durationFrames + deltaFrames));
          const next = { id: layer.id, startFrame: layer.startFrame, durationFrames: nextDuration };
          draftRef.current = next; setDraft(next);
        }
      }
    }
    function end() {
      const active = interaction.current;
      if (!active) return;
      if (active.moved) {
        if (active.kind === "caption") {
          const latest = captionTimingDraftRef.current;
          if (latest) void commitProject([{ type: "caption.updateTiming", captionId: latest.id, startMs: latest.startMs, endMs: latest.endMs }], "裁剪字幕");
        } else {
          const latest = draftRef.current;
          if (latest) onCommit(latest.id, { startFrame: latest.startFrame, durationFrames: latest.durationFrames });
        }
      }
      try { active.target.releasePointerCapture(active.pointerId); } catch { /* already released */ }
      interaction.current = null;
      draftRef.current = null;
      setDraft(null);
      captionTimingDraftRef.current = null;
      setCaptionTimingDraft(null);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); };
  }, [canvas, commitProject, fps, onCommit, onSelect, projectDurationMs, pxPerFrame, pxPerMs]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (!canvas || document.activeElement?.matches("input,textarea,select,[contenteditable='true']")) return;
      const selectedCaption = captions.find((item) => item.id === selectedCaptionId);
      if (selectedCaption) {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
          const splitMs = Math.round(currentFrame / fps * 1_000);
          if (canSplitCaptionAtMs(selectedCaption, splitMs)) {
            event.preventDefault();
            void splitCaption(selectedCaption, splitMs);
          }
          return;
        }
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          void commitProject([{ type: "caption.delete", captionId: selectedCaption.id }], "删除字幕");
          setSelectedCaptionId(null);
          return;
        }
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          const step = event.shiftKey ? Math.round(fps) : 1;
          const direction = event.key === "ArrowLeft" ? -1 : 1;
          onSeek(Math.max(0, Math.min(canvas.durationFrames - 1, currentFrame + direction * step)));
        }
        return;
      }
      if (!selectedLayerId) return;
      const layer = artifact.editableLayers.find((item) => item.id === selectedLayerId);
      if (!layer) return;
      const action = timelineShortcutAction(event, layer, currentFrame);
      if (action === "split") {
        event.preventDefault();
        void onSplit(layer.id, currentFrame);
        return;
      }
      if (action === "delete") {
        event.preventDefault();
        void onDelete(layer.id);
        return;
      }
      if (action === "seek-left" || action === "seek-right") {
        event.preventDefault();
        const step = event.shiftKey ? Math.round(fps) : 1;
        const direction = action === "seek-left" ? -1 : 1;
        onSeek(Math.max(0, Math.min(canvas.durationFrames - 1, currentFrame + direction * step)));
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [artifact.editableLayers, canvas, captions, currentFrame, fps, onDelete, onSeek, onSplit, selectedCaptionId, selectedLayerId]);

  const selectedCaption = captions.find((caption) => caption.id === selectedCaptionId);
  const selectedLayer = selectedCaption ? undefined : visibleLayers.find((layer) => layer.id === selectedLayerId);

  async function rippleDelete(layerId: string): Promise<boolean> {
    // Delete the layer, then commit caption timing adjustments for subsequent captions
    const deleted = await onDelete(layerId);
    return deleted;
  }

  // 播放时自动跟随滚动，保持播放头在视口 40% 位置（JianYing jog 模式）
  useEffect(() => {
    if (!canvas) return;
    const scroll = scrollRef.current;
    if (!scroll) return;
    const playheadX = currentFrame * pxPerFrame;
    const viewport = scroll.clientWidth;
    const currentLeft = scroll.scrollLeft;
    // 仅在播放头接近视口边缘（左侧 10% 或右侧 90%）时才滚动，避免手动浏览时被打断
    if (playheadX < currentLeft + viewport * 0.1 || playheadX > currentLeft + viewport * 0.9) {
      const targetLeft = playheadX - viewport * 0.4;
      scroll.scrollTo({ left: Math.max(0, targetLeft), behavior: "auto" });
    }
  }, [canvas, currentFrame, pxPerFrame]);

  useEffect(() => {
    const onShortcut = (event: Event) => {
      const action = (event as CustomEvent<string>).detail;
      if (action === "zoom-in") setZoom((value) => Math.min(MAX_ZOOM, value * 1.35));
      else if (action === "zoom-out") setZoom((value) => Math.max(MIN_ZOOM, value / 1.35));
      else if (action === "zoom-fit") { setZoom(MIN_ZOOM); scrollRef.current?.scrollTo({ left: 0 }); }
      else if (action === "ripple-delete" && selectedLayer && !selectedLayer.locked) void rippleDelete(selectedLayer.id);
    };
    window.addEventListener("kanvis:shortcut", onShortcut);
    return () => window.removeEventListener("kanvis:shortcut", onShortcut);
  }, [selectedLayer]);

  if (!canvas) return null;
  const editingCaption = captions.find((caption) => caption.id === editingCaptionId);
  const splitTimeMs = Math.round(currentFrame / fps * 1_000);
  const canSplitSelected = selectedCaption
    ? canSplitCaptionAtMs(selectedCaption, splitTimeMs)
    : Boolean(selectedLayer && canSplitLayerAtFrame(selectedLayer, currentFrame));
  function seek(event: ReactPointerEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const frame = timelineSeekFrame((event.clientX - rect.left) / rect.width, canvas!.durationFrames);
    onSeek(frame);
  }
  function startDrag(event: ReactPointerEvent, layer: EditableLayer, mode: DragMode) {
    if (!canEditTiming(layer)) return;
    event.stopPropagation();
    // Do not preventDefault — setPointerCapture + touchAction:'none' on the clip handles the rest.
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    setSelectedCaptionId(null);
    onSelect(layer.id);
    draftRef.current = null;
    interaction.current = { kind: "layer", mode, layer, originX: event.clientX, moved: false, pointerId: event.pointerId, target: event.currentTarget as Element };
  }

  function startCaptionDrag(event: ReactPointerEvent, caption: Caption, mode: "trim-start" | "trim-end") {
    event.preventDefault();
    event.stopPropagation();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    setSelectedCaptionId(caption.id);
    setSelection(caption.sceneId);
    captionTimingDraftRef.current = null;
    interaction.current = { kind: "caption", mode, caption, originX: event.clientX, moved: false, pointerId: event.pointerId, target: event.currentTarget as Element };
  }

  async function splitCaption(caption: Caption, atMs: number): Promise<boolean> {
    if (!canSplitCaptionAtMs(caption, atMs)) return false;
    const rightCaptionId = `caption-split-${crypto.randomUUID()}`;
    const saved = await commitProject([{ type: "caption.split", captionId: caption.id, rightCaptionId, splitMs: atMs }], "分割字幕");
    if (saved) setSelectedCaptionId(rightCaptionId);
    return saved;
  }

  function renderClip(layer: EditableLayer) {
    const value = draft?.id === layer.id ? draft : layer;
    const isSelected = layer.id === selectedLayerId;
    const canEdit = canEditTiming(layer);
    const left = value.startFrame * pxPerFrame;
    const clipWidth = Math.max(12, value.durationFrames * pxPerFrame);
    // 计算轨道控件状态（合并 solo 语义）
    const resolved = resolveTrackControls(layer.id, layer.kind, trackControls);
    const isHidden = resolved.hidden;
    const isMuted = resolved.muted;
    return (
      <div
        className={`artifact-track-clip ${isSelected ? "active" : ""} ${layer.locked ? "locked" : ""} ${isHidden ? "is-hidden" : ""} ${isMuted ? "is-muted" : ""}`}
        key={layer.id}
        onClick={() => { setSelectedCaptionId(null); onSelect(layer.id); onSeek(clipPreviewFrame(layer, fps)); }}
        onPointerDown={(event) => startDrag(event, layer, "move")}
        onContextMenu={(event) => openContextMenu(event, "layer", layer.id)}
        role="button"
        tabIndex={0}
        style={{ left, width: clipWidth, touchAction: "none", userSelect: "none" }}
        title={`${layer.name ?? layer.id} · ${formatTime(value.startFrame / fps)}${isHidden ? " · 已隐藏" : ""}${isMuted ? " · 已静音" : ""}`}
      >
        {canEdit ? <div className="timeline-trim-handle start" onPointerDown={(event) => startDrag(event, layer, "trim-start")} role="button" aria-label="裁切起点" /> : null}
        <span className="clip-label">{layer.name ?? layer.text ?? layer.id}</span>
        <small>{(value.durationFrames / fps).toFixed(1)}s</small>
        {canEdit ? <div className="timeline-trim-handle end" onPointerDown={(event) => startDrag(event, layer, "trim-end")} role="button" aria-label="裁切终点" /> : null}
      </div>
    );
  }

  /**
   * 渲染轨道头控件（mute/hide/solo/lock）。
   * - 音频轨道显示 mute 按钮
   * - 视频类轨道显示 hide 按钮
   * - 所有轨道显示 solo 和 lock 按钮
   * Shift+点击 mute/hide 实现快速 solo（其他同类型轨道全部静音/隐藏）
   */
  function renderTrackControls(layer: EditableLayer) {
    const isAudio = layer.kind === "audio";
    const own = trackControls[layer.id] ?? { muted: false, hidden: false, solo: false, kind: isAudio ? "audio" as const : "visual" as const };
    const resolved = resolveTrackControls(layer.id, layer.kind, trackControls);
    const isLocked = layer.locked;

    const toggleMute = (event: ReactMouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      // Shift+点击：solo 该轨道（其他音频轨道静音）
      if (event.shiftKey) {
        // 先清除所有音频 solo，再设当前
        Object.entries(trackControls).forEach(([id, state]) => {
          if (id !== layer.id && state.solo) setTrackControl(id, "solo", false, layer.kind);
        });
        setTrackControl(layer.id, "solo", !own.solo, layer.kind);
      } else {
        setTrackControl(layer.id, "muted", !own.muted, layer.kind);
      }
    };

    const toggleHide = (event: ReactMouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      // Shift+点击：solo 该轨道（其他视频轨道隐藏）
      if (event.shiftKey) {
        Object.entries(trackControls).forEach(([id, state]) => {
          if (id !== layer.id && state.solo) setTrackControl(id, "solo", false, layer.kind);
        });
        setTrackControl(layer.id, "solo", !own.solo, layer.kind);
      } else {
        // B4 修复:用 own.hidden（用户显式意图）而不是 resolved.hidden（合并值），避免眼睛卡死
        setTrackControl(layer.id, "hidden", !own.hidden, layer.kind);
      }
    };

    const toggleSolo = (event: ReactMouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      setTrackControl(layer.id, "solo", !own.solo, layer.kind);
    };

    const toggleLock = (event: ReactMouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      // lock 直接走 artifact patch，持久化到 artifact
      onCommit(layer.id, { locked: !isLocked });
    };

    return (
      <div className="track-controls" role="group" aria-label={`轨道控件：${layer.name ?? layer.id}`}>
        {isAudio ? (
          <button
            aria-label={resolved.muted ? "取消静音" : "静音轨道"}
            className={`track-control-btn ${resolved.muted ? "active" : ""}`}
            onClick={toggleMute}
            onPointerDown={(e) => e.stopPropagation()}
            title={own.solo ? "独奏中（Shift+点击切换其他轨道）" : "静音（Shift+点击独奏）"}
            type="button"
          >
            {resolved.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
          </button>
        ) : (
          <button
            aria-label={resolved.hidden ? "显示轨道" : "隐藏轨道"}
            className={`track-control-btn ${resolved.hidden ? "active" : ""}`}
            onClick={toggleHide}
            onPointerDown={(e) => e.stopPropagation()}
            title={own.solo ? "独奏中（Shift+点击切换其他轨道）" : "隐藏（Shift+点击独奏）"}
            type="button"
          >
            {resolved.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
          </button>
        )}
        <button
          aria-label={own.solo ? "取消独奏" : "独奏轨道"}
          className={`track-control-btn solo ${own.solo ? "active" : ""}`}
          onClick={toggleSolo}
          onPointerDown={(e) => e.stopPropagation()}
          title="独奏（只播放此轨道，其他同类型轨道静音/隐藏）"
          type="button"
        >
          <span className="solo-dot" />
        </button>
        <button
          aria-label={isLocked ? "解锁轨道" : "锁定轨道"}
          className={`track-control-btn ${isLocked ? "active" : ""}`}
          onClick={toggleLock}
          onPointerDown={(e) => e.stopPropagation()}
          title={isLocked ? "解锁" : "锁定（禁止编辑）"}
          type="button"
        >
          {isLocked ? <Lock size={11} /> : <LockOpen size={11} />}
        </button>
      </div>
    );
  }

  function renderCaptionClips() {
    return captions.map((caption) => {
      const value = captionTimingDraft?.id === caption.id ? captionTimingDraft : caption;
      const isEditing = editingCaptionId === caption.id;
      const isSelected = selectedCaptionId === caption.id;
      const captionLeft = value.startMs * pxPerMs;
      const captionWidth = Math.max(20, (value.endMs - value.startMs) * pxPerMs);
      return (
        <div
          className={`artifact-track-clip caption-clip ${isEditing ? "is-editing" : ""} ${isSelected ? "active" : ""}`}
          key={caption.id}
          onClick={() => {
            setSelectedCaptionId(caption.id);
            setSelection(caption.sceneId);
            setPlayheadMs(caption.startMs);
            onSeek(captionStartFrame(caption, fps));
          }}
          onContextMenu={(event) => openContextMenu(event, "caption", caption.id)}
          onDoubleClick={(event) => { event.preventDefault(); event.stopPropagation(); void startCaptionEdit(caption.id, caption.text); }}
          role="button"
          tabIndex={0}
          style={{ left: captionLeft, width: captionWidth, touchAction: "none", userSelect: isEditing ? "auto" : "none" }}
          title={`${caption.text} · ${formatTime(value.startMs / 1000)} – ${formatTime(value.endMs / 1000)}`}
        >
          <div className="timeline-trim-handle start" onPointerDown={(event) => startCaptionDrag(event, caption, "trim-start")} role="button" aria-label="裁切字幕起点" />
          <span className="caption-text">{caption.text}</span>
          <div className="timeline-trim-handle end" onPointerDown={(event) => startCaptionDrag(event, caption, "trim-end")} role="button" aria-label="裁切字幕终点" />
        </div>
      );
    });
  }

  return <section className={`artifact-layer-timeline panel-surface ${expanded ? "is-expanded" : "is-compact"}`}>
    <header><div><strong>画面轨道</strong><span>{expanded ? `${visibleLayers.length} 个专业图层 · ${captions.length} 段逐句字幕` : `${effectLayers.length} 个特效 · ${captions.length} 段字幕`} · {formatTime(durationSeconds)}</span></div>
      <div className="timeline-toolbar"><span className="timeline-time-readout">{formatTime(currentFrame / fps)}</span>
        <button aria-label="在播放头处分割选中片段" className="timeline-split-button" disabled={!canSplitSelected} onClick={() => { if (selectedCaption) void splitCaption(selectedCaption, splitTimeMs); else if (selectedLayer) void onSplit(selectedLayer.id, currentFrame); }} title={canSplitSelected ? `${selectedCaption ? "分割字幕" : "分割片段"}（Ctrl+B）` : "把播放头放到选中片段内部"} type="button"><Scissors size={12} />分割</button>
        <button aria-label="删除选中片段" className="timeline-delete-button" disabled={(selectedCaption ? false : (!selectedLayer || selectedLayer.locked))} onClick={() => { if (selectedCaption) { void commitProject([{ type: "caption.delete", captionId: selectedCaption.id }], "删除字幕"); setSelectedCaptionId(null); } else if (selectedLayer) { void onDelete(selectedLayer.id); } }} title={selectedCaption ? "删除该段字幕（Delete）" : selectedLayer?.locked ? "锁定片段不能删除" : "删除片段（Delete）"} type="button"><Trash2 size={12} /></button>
        <button aria-label="波纹删除选中片段" className="timeline-ripple-delete-button" disabled={Boolean(selectedCaption) || !selectedLayer || selectedLayer.locked} onClick={() => { if (selectedLayer) void rippleDelete(selectedLayer.id); }} title={selectedCaption ? "字幕暂不支持波纹删除，请用普通删除" : selectedLayer?.locked ? "锁定片段不能波纹删除" : "波纹删除片段（Shift+Delete）"} type="button"><Trash2 size={12} /></button>
        <button aria-label="缩小时间轴" className="timeline-zoom-btn" onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value / 1.35))} type="button"><Minus size={12} /></button>
        <input aria-label="时间轴缩放" className="timeline-zoom-slider" max={MAX_ZOOM} min={MIN_ZOOM} step={0.01} type="range" value={zoom} onChange={(event) => setZoom(Number(event.target.value))} />
        <button aria-label="放大时间轴" className="timeline-zoom-btn" onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value * 1.35))} type="button"><Plus size={12} /></button>
        <button aria-label="适配整个时间轴" className="timeline-zoom-btn" onClick={() => { setZoom(MIN_ZOOM); scrollRef.current?.scrollTo({ left: 0 }); }} type="button"><ZoomIn size={12} /></button>
        <button aria-label="切换轨道高度" className={`track-height-toggle ${trackHeightMode}`} onClick={() => setTrackHeightMode((m) => m === "compact" ? "standard" : m === "standard" ? "comfortable" : "compact")} title={`轨道高度：${trackHeightMode === "compact" ? "紧凑" : trackHeightMode === "standard" ? "标准" : "宽松"}（点击切换）`} type="button"><span className="track-height-icon" data-mode={trackHeightMode} /></button>
        <button className="timeline-density-toggle" onClick={() => setExpanded((value) => !value)} type="button">{expanded ? "收起图层" : "展开专业轨道"}</button>
      </div></header>
    {editingCaption ? <div className="timeline-caption-editor" role="group" aria-label="字幕编辑器">
      <div className="timeline-caption-editor-heading"><span><strong>编辑字幕</strong><small>{formatTime(editingCaption.startMs / 1_000)} – {formatTime(editingCaption.endMs / 1_000)}</small></span><em>输入内容会实时显示在预览画面</em></div>
      <textarea
        aria-label={`编辑字幕：${editingCaption.text}`}
        disabled={captionSaving}
        onChange={(event) => setCaptionDraft(event.target.value)}
        onKeyDown={onCaptionEditorKeyDown}
        ref={captionEditorRef}
        rows={2}
        value={captionDraft}
      />
      <div className="timeline-caption-editor-actions"><span>{captionSaveError || "Enter 完成 · Shift+Enter 换行 · 点击空白处自动保存 · Esc 取消"}</span><button disabled={captionSaving} onClick={cancelCaptionEdit} type="button">取消</button><button className="primary" disabled={captionSaving} onClick={() => void saveCaptionEdit()} type="button">{captionSaving ? "保存中…" : "完成"}</button></div>
    </div> : null}
    <div className="artifact-layer-timeline-body">
      {expanded ? <div className="artifact-track-labels" style={{ "--track-height": `${trackHeight}px` } as React.CSSProperties}><div className="timeline-ruler-spacer" /><div className="track-label-row caption-track-label" style={{ height: trackHeight }}><button className={selectedCaption ? "active" : ""} onClick={() => { const first = captions[0]; if (first) { setSelectedCaptionId(first.id); onSeek(captionStartFrame(first, fps)); } }} type="button">逐句字幕</button></div>{visibleLayers.map((layer) => <div className={`track-label-row ${!selectedCaption && layer.id === selectedLayerId ? "active" : ""}`} key={layer.id} onClick={() => { setSelectedCaptionId(null); onSelect(layer.id); }} role="button" style={{ height: trackHeight }} tabIndex={0}><span className="track-label-name">{layer.name ?? layer.id}</span>{renderTrackControls(layer)}</div>)}</div> : <div className="artifact-track-labels artifact-track-labels-compact" style={{ "--track-height": `${trackHeight + 8}px` } as React.CSSProperties}><div className="timeline-ruler-spacer" /><span>特效</span><span>字幕</span><span>视频素材</span><span>声音</span></div>}
      <div className="artifact-track-scroll" ref={scrollRef}>
        <div className={`artifact-track-content ${expanded ? "" : "artifact-track-content-compact"}`} style={{ width }}>
          <div className="timeline-ruler" onPointerDown={seek}>{frameTicks.map((time) => <i key={`frame-${time}`} aria-hidden="true" className="timeline-frame-tick" style={{ left: time * fps * pxPerFrame }} />)}{ticks.map((time) => <span key={time} style={{ left: time * fps * pxPerFrame }}><i />{formatTime(time, showFrameTicks, fps)}</span>)}</div>
          <div className="timeline-playhead" style={{ left: currentFrame * pxPerFrame }}><i /></div>
          {expanded ? <><div className="artifact-track-row caption-lane" style={{ height: trackHeight }}>{renderCaptionClips()}</div>{visibleLayers.map((layer) => <div className="artifact-track-row" key={layer.id} style={{ height: trackHeight }}>{renderClip(layer)}</div>)}</> : <>
            <div className="artifact-track-row artifact-track-row-compact effect-lane" style={{ height: trackHeight + 8 }}>{effectLayers.map(renderClip)}</div>
            <div className="artifact-track-row artifact-track-row-compact caption-lane" style={{ height: trackHeight + 8 }}>{renderCaptionClips()}</div>
            <div className="artifact-track-row artifact-track-row-compact media-lane" style={{ height: trackHeight + 8 }}>{mediaLayers.map(renderClip)}</div>
            <div className="artifact-track-row artifact-track-row-compact audio-lane" style={{ height: trackHeight + 8 }}>{audioLayers.map(renderClip)}</div>
          </>}
        </div>
      </div>
    </div>
    <footer className="timeline-help">空格 播放 · ←/→ 逐帧 · Shift+←/→ 逐秒 · Ctrl+B 分割 · Delete 删除 · Shift+Delete 波纹删除 · 双击字幕编辑 · 右键片段出菜单 · Alt 拖动关闭吸附</footer>
    {ctxMenu ? (() => {
      const isCaption = ctxMenu.kind === "caption";
      const layerItem = isCaption ? undefined : visibleLayers.find((l) => l.id === ctxMenu.id);
      const capItem = isCaption ? captions.find((c) => c.id === ctxMenu.id) : undefined;
      const canSplit = isCaption ? (capItem ? canSplitCaptionAtMs(capItem, splitTimeMs) : false) : (layerItem ? canSplitLayerAtFrame(layerItem, currentFrame) : false);
      return (
        <div className="timeline-context-menu" role="menu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
          <button type="button" disabled={!canSplit} onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); if (isCaption && capItem) void splitCaption(capItem, splitTimeMs); else if (layerItem) void onSplit(layerItem.id, currentFrame); }}>{isCaption ? "分割字幕" : "分割片段"}</button>
          <button type="button" disabled={isCaption ? false : (layerItem?.locked ?? true)} onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); if (isCaption && capItem) { void commitProject([{ type: "caption.delete", captionId: capItem.id }], "删除字幕"); setSelectedCaptionId(null); } else if (layerItem) void onDelete(layerItem.id); }}>{isCaption ? "删除字幕" : "删除片段"}</button>
          {!isCaption && layerItem ? <button type="button" onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); void onCommit(layerItem.id, { locked: !layerItem.locked }); }}>{layerItem.locked ? "解锁片段" : "锁定片段"}</button> : null}
          {isCaption && capItem ? <button type="button" onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); void startCaptionEdit(capItem.id, capItem.text); }}>编辑字幕</button> : null}
        </div>
      );
    })() : null}
  </section>;
}

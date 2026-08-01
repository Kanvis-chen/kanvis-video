// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

import {
  Captions,
  Check,
  ChevronLeft,
  CircleAlert,
  FileVideo,
  Folder,
  History,
  Layers,
  Library,
  LoaderCircle,
  type LucideIcon,
  Redo2,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { EditableLayerPatch, EditableParameter, EditableParameterValue, VisualArtifact } from "@visualhyper/core";

import {
  deleteArtifactLayer,
  getArtifact,
  isMcpSession,
  redoArtifactEdit,
  splitArtifactLayer,
  startPreview,
  undoArtifactEdit,
  updateArtifactParameter,
  updateArtifactLayer,
  type ResolvedArtifactClient,
} from "../api";
import { resolveTrackControls, useEditorStore } from "../store";
import { ArtifactCanvas, type LayerPreviewDraft } from "./ArtifactCanvas";
import { ArtifactInspector } from "./ArtifactInspector";
import { ArtifactTimeline, canSplitLayerAtFrame } from "./ArtifactTimeline";
import { editorShortcutAction, SHORTCUT_HELP_GROUPS, SHORTCUT_LABELS } from "./keyboard-shortcuts";
import { parseAIIntent } from "./ai-commands";
import { ChatPanel } from "./ChatPanel";
import { OperationToast } from "./OperationToast";

const MIN_DURATION_FRAMES = 3;

function formatTimeFromFrame(frame: number, fps: number): string {
  const seconds = frame / fps;
  const minutes = Math.floor(seconds / 60);
  const secs = (seconds % 60).toFixed(1);
  return `${minutes}:${secs.padStart(4, "0")}`;
}

const modeLabels = { animation: "纯动画视频", avatar: "动画 + 数字人", footage: "动画 + 真人素材" } as const;
const statusLabels = { "building": "正在制作", "preview-ready": "可以预览", "rendering": "正在渲染", "rendered": "已完成", "failed": "制作失败" } as const;

export function artifactStatusText(artifact: Pick<VisualArtifact, "outputs" | "status">): string {
  if (artifact.status === "preview-ready" && artifact.outputs.some((output) => output.kind === "video")) return "有修改待导出";
  return statusLabels[artifact.status];
}

// ── Resource Panel Tabs ──────────────────────────────────────────────

type ResourceTabDef = { id: "media" | "effects" | "templates" | "layers" | "ai"; label: string; icon: LucideIcon };
const RESOURCE_TABS: ResourceTabDef[] = [
  { id: "media", label: "素材", icon: Library },
  { id: "effects", label: "特效", icon: Sparkles },
  { id: "templates", label: "模板", icon: Wand2 },
  { id: "layers", label: "图层", icon: Layers },
  { id: "ai", label: "AI", icon: Send },
];

export function EditorShell() {
  const setMode = useEditorStore((state) => state.setMode);
  const project = useEditorStore((state) => state.project);
  const commitProject = useEditorStore((state) => state.commit);
  const resourceTab = useEditorStore((state) => state.resourceTab);
  const setResourceTab = useEditorStore((state) => state.setResourceTab);
  const inspectorMode = useEditorStore((state) => state.inspectorMode);
  const setInspectorMode = useEditorStore((state) => state.setInspectorMode);
  const leftPanelVisible = useEditorStore((state) => state.leftPanelVisible);
  const rightPanelVisible = useEditorStore((state) => state.rightPanelVisible);
  const toggleLeftPanel = useEditorStore((state) => state.toggleLeftPanel);
  const toggleRightPanel = useEditorStore((state) => state.toggleRightPanel);
  const toggleAIPanel = useEditorStore((state) => state.toggleAIPanel);

  const [resolved, setResolved] = useState<ResolvedArtifactClient | null>(null);
  const resolvedRef = useRef<ResolvedArtifactClient | null>(null);
  const commitQueue = useRef<Promise<void>>(Promise.resolve());
  // B12 修复:追踪尚未落盘的"待合并 commit"，避免用户在 commit 飞行途中点撤销被禁用，
  // 也避免 commit 真正落盘前 canUndo 短暂为 false 引发按钮闪烁
  const [pendingCommits, setPendingCommits] = useState(0);
  const previewAttempted = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [selectedLayerId, setSelectedLayerId] = useState("");
  const [currentFrame, setCurrentFrame] = useState(0);
  const currentFrameRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [previewDraft, setPreviewDraft] = useState<LayerPreviewDraft | null>(null);
  const [muted, setMuted] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [aiInput, setAiInput] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const aiMessages = useEditorStore((state) => state.aiMessages);
  const addAIMessage = useEditorStore((state) => state.addAIMessage);
  const clearAIMessages = useEditorStore((state) => state.clearAIMessages);
  const aiPanelOpen = useEditorStore((state) => state.aiPanelOpen);
  const pushToast = useEditorStore((state) => state.pushToast);
  const previewDraftSequence = useRef(0);
  currentFrameRef.current = currentFrame;

  async function refresh() {
    try {
      const next = await getArtifact();
      resolvedRef.current = next;
      setResolved(next);
      setSelectedLayerId((current) => next?.artifact.editableLayers.some((layer) => layer.id === current && !layer.deleted)
        ? current
        : next?.artifact.editableLayers.find((layer) => !layer.deleted)?.id ?? "");
      setError("");
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : "视频项目加载失败"); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    void refresh();
    let eventSource: EventSource | null = null;
    let fallbackTimer: number | null = null;
    let reconnectTimer: number | null = null;
    // B14 修复:SSE 错误重连改为指数退避（2s/4s/8s/16s/30s/30s…），避免服务不可用时持续打满日志与带宽
    let consecutiveFailures = 0;
    const backoffMs = () => {
      const base = Math.min(30_000, 2_000 * 2 ** consecutiveFailures);
      // 抖动 ±20%，避免多客户端在同一时刻重连风暴
      return Math.round(base * (0.8 + Math.random() * 0.4));
    };
    const scheduleReconnect = () => {
      if (reconnectTimer !== null) return;
      const delay = backoffMs();
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (!eventSource) startSse();
      }, delay);
    };
    const startSse = () => {
      try {
        eventSource = new EventSource("/api/events");
        const onOpen = () => {
          // 重连成功，重置失败计数
          consecutiveFailures = 0;
        };
        eventSource.addEventListener("open", onOpen);
        eventSource.addEventListener("artifact", () => {
          const active = document.activeElement;
          if (active instanceof HTMLElement && active.closest(".artifact-parameter-panel,.artifact-layer-inline-editor,.timeline-caption-editor,.ai-chat-input")) return;
          void refresh();
        });
        eventSource.addEventListener("artifact-error", () => { void refresh(); });
        eventSource.onerror = () => {
          eventSource?.close();
          eventSource = null;
          consecutiveFailures += 1;
          if (fallbackTimer === null) {
            // 兜底轮询：只有当 SSE 长时间（>5 次重连）失败才启动，避免和服务端争抢
            fallbackTimer = window.setInterval(() => {
              const active = document.activeElement;
              if (active instanceof HTMLElement && active.closest(".artifact-parameter-panel,.artifact-layer-inline-editor,.timeline-caption-editor,.ai-chat-input")) return;
              void refresh();
            }, 30_000);
          }
          scheduleReconnect();
        };
      } catch {
        consecutiveFailures += 1;
        fallbackTimer = window.setInterval(() => {
          const active = document.activeElement;
          if (active instanceof HTMLElement && active.closest(".artifact-parameter-panel,.artifact-layer-inline-editor,.timeline-caption-editor,.ai-chat-input")) return;
          void refresh();
        }, 5_000);
        scheduleReconnect();
      }
    };
    startSse();
    return () => {
      eventSource?.close();
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    };
  }, []);

  // ── Unified History (merged project + artifact undo/redo) ──────────
  async function history(direction: "undo" | "redo") {
    // Try artifact-level history first (layer edits, parameter changes)
    try {
      const next = direction === "undo" ? await undoArtifactEdit() : await redoArtifactEdit();
      resolvedRef.current = next;
      setResolved(next);
      setSelectedLayerId((current) => next.artifact.editableLayers.some((layer) => layer.id === current && !layer.deleted)
        ? current
        : next.artifact.editableLayers.find((layer) => !layer.deleted && currentFrameRef.current >= layer.startFrame && currentFrameRef.current < layer.startFrame + layer.durationFrames)?.id
          ?? next.artifact.editableLayers.find((layer) => !layer.deleted)?.id
          ?? "");
      setError("");
      if (next.engineHtmlPatched) reloadPreviewIframe();
      window.dispatchEvent(new Event("kanvis:artifact-changed"));
      return;
    }
    catch (cause) {
      // If artifact history fails, fall back to project-level history
      if (direction === "undo") await useEditorStore.getState().undo();
      else await useEditorStore.getState().redo();
      if (cause instanceof Error && !cause.message.includes("no")) setError(cause.message);
    }
  }

  useEffect(() => {
    const onHistory = (event: Event) => {
      const direction = (event as CustomEvent<"undo" | "redo">).detail;
      if (direction === "undo" || direction === "redo") void history(direction);
    };
    window.addEventListener("kanvis:artifact-history", onHistory);
    return () => window.removeEventListener("kanvis:artifact-history", onHistory);
  }, []);

  // ── Keyboard Shortcuts (JianYing style) ────────────────────────────
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (document.activeElement?.matches("input,textarea,select,[contenteditable='true']")) return;
      const action = editorShortcutAction(event);
      if (!action) return;

      switch (action) {
        case "undo":
          event.preventDefault();
          void history("undo");
          break;
        case "redo":
          event.preventDefault();
          void history("redo");
          break;
        case "toggle-playback":
          event.preventDefault();
          setPlaying((value) => !value);
          break;
        case "seek-prev-frame":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => Math.max(0, f - 1));
          break;
        case "seek-next-frame":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => {
            const max = resolvedRef.current?.artifact.canvas?.durationFrames ?? 1;
            return Math.min(max - 1, f + 1);
          });
          break;
        case "seek-prev-second":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => {
            const fps = resolvedRef.current?.artifact.canvas?.fps ?? 30;
            return Math.max(0, f - Math.round(fps));
          });
          break;
        case "seek-next-second":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => {
            const fps = resolvedRef.current?.artifact.canvas?.fps ?? 30;
            const max = resolvedRef.current?.artifact.canvas?.durationFrames ?? 1;
            return Math.min(max - 1, f + Math.round(fps));
          });
          break;
        case "seek-to-start":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame(0);
          break;
        case "seek-to-end":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => {
            const max = resolvedRef.current?.artifact.canvas?.durationFrames ?? 1;
            return Math.max(0, max - 1);
          });
          break;
        case "toggle-left-panel":
          event.preventDefault();
          toggleLeftPanel();
          break;
        case "toggle-right-panel":
          event.preventDefault();
          toggleRightPanel();
          break;
        case "toggle-mute":
          event.preventDefault();
          setMuted((m) => !m);
          break;
        case "toggle-fullscreen":
          event.preventDefault();
          void document.querySelector(".artifact-canvas-shell")?.requestFullscreen();
          break;
        case "split-at-playhead":
          if (selectedLayerId) {
            event.preventDefault();
            void splitLayer(selectedLayerId, currentFrameRef.current);
          }
          break;
        case "delete-selected":
          if (selectedLayerId) {
            event.preventDefault();
            void deleteLayer(selectedLayerId);
          }
          break;
        case "zoom-in":
        case "zoom-out":
        case "zoom-fit":
        case "duplicate-clip":
        case "select-all":
        case "ripple-delete":
          // These are handled by the timeline component via custom events
          window.dispatchEvent(new CustomEvent("kanvis:shortcut", { detail: action }));
          event.preventDefault();
          break;
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [selectedLayerId, toggleLeftPanel, toggleRightPanel]);

  const videoOutputIndex = useMemo(() => resolved?.artifact.outputs.findIndex((output) => output.kind === "video") ?? -1, [resolved]);

  function commit(parameter: EditableParameter, value: EditableParameterValue) {
    setPendingCommits((count) => count + 1);
    commitQueue.current = commitQueue.current.then(async () => {
      const current = resolvedRef.current;
      const latestParameter = current?.artifact.capabilities.editableParameters.find((item) => item.id === parameter.id);
      if (!current || !latestParameter || Object.is(latestParameter.value, value)) {
        setPendingCommits((count) => Math.max(0, count - 1));
        return;
      }
      try {
        const next = await updateArtifactParameter(current.artifact.editRevision, parameter.id, value);
        resolvedRef.current = next;
        setResolved(next);
        setError("");
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "参数保存失败");
        await refresh();
      } finally {
        setPendingCommits((count) => Math.max(0, count - 1));
      }
    });
  }

  function commitLayer(layerId: string, patch: EditableLayerPatch): Promise<boolean> {
    let saved = false;
    setPendingCommits((count) => count + 1);
    const queued = commitQueue.current.then(async () => {
      const current = resolvedRef.current;
      if (!current) { setPendingCommits((count) => Math.max(0, count - 1)); return; }
      const prevLayer = current.artifact.editableLayers.find((l) => l.id === layerId);
      try {
        const next = await updateArtifactLayer(current.artifact.editRevision, layerId, patch);
        resolvedRef.current = next;
        setResolved(next);
        setError("");
        saved = true;
        if (next.engineHtmlPatched) {
          if (prevLayer && typeof patch.startFrame === "number" && patch.startFrame !== prevLayer.startFrame) {
            const fps = next.artifact.canvas?.fps ?? 30;
            const updated = next.artifact.editableLayers.find((l) => l.id === layerId) ?? prevLayer;
            const entranceOffset = Math.min(Math.max(0, updated.durationFrames - 1), Math.max(1, Math.round(fps * 0.5)));
            setPlaying(false);
            setCurrentFrame(updated.startFrame + entranceOffset);
          }
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "图层保存失败");
        await refresh();
      } finally {
        setPendingCommits((count) => Math.max(0, count - 1));
      }
    });
    commitQueue.current = queued;
    return queued.then(() => saved);
  }

  function reloadPreviewIframe() {
    const iframe = document.querySelector<HTMLIFrameElement>(".artifact-preview-well iframe");
    if (iframe) {
      const src = iframe.src;
      iframe.src = "about:blank";
      requestAnimationFrame(() => {
        iframe.src = src;
      });
    }
  }
  useEffect(() => {
    const onProjectSaved = () => reloadPreviewIframe();
    window.addEventListener("kanvis:project-saved", onProjectSaved);
    return () => window.removeEventListener("kanvis:project-saved", onProjectSaved);
  }, []);

  function commitCaption(captionId: string, text: string): Promise<boolean> {
    return commitProject([{ type: "caption.update", captionId, text }], "修改字幕");
  }

  function previewLayerDraft(layerId: string, patch: EditableLayerPatch) {
    previewDraftSequence.current += 1;
    setPreviewDraft({ sequence: previewDraftSequence.current, layerId, patch });
  }

  function splitLayer(layerId: string, splitFrame: number): Promise<boolean> {
    let saved = false;
    setPendingCommits((count) => count + 1);
    const queued = commitQueue.current.then(async () => {
      const current = resolvedRef.current;
      if (!current) { setPendingCommits((count) => Math.max(0, count - 1)); return; }
      try {
        const previousIds = new Set(current.artifact.editableLayers.map((layer) => layer.id));
        const next = await splitArtifactLayer(current.artifact.editRevision, layerId, splitFrame);
        // B11 修复:选中所含播放头的那一半。playhead 落在右半段是常见情况；
        // 若 playhead 紧贴左半段的尾边界，也归到左半段，避免"我刚切的片突然就跑了"的错觉。
        const candidates = next.artifact.editableLayers.filter((layer) => !previousIds.has(layer.id) || layer.id === layerId);
        const containing = candidates.find((layer) => !layer.deleted && currentFrameRef.current >= layer.startFrame && currentFrameRef.current < layer.startFrame + layer.durationFrames);
        const left = candidates.find((layer) => !previousIds.has(layer.id) === false && layer.id === layerId);
        const right = candidates.find((layer) => !previousIds.has(layer.id) && layer.startFrame === splitFrame);
        const newSelectionId = containing?.id
          ?? (currentFrameRef.current < splitFrame ? left?.id : undefined)
          ?? right?.id
          ?? layerId;
        resolvedRef.current = next;
        setResolved(next);
        setSelectedLayerId(newSelectionId);
        setError("");
        saved = true;
        if (next.engineHtmlPatched) reloadPreviewIframe();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "片段分割失败");
        await refresh();
      } finally {
        setPendingCommits((count) => Math.max(0, count - 1));
      }
    });
    commitQueue.current = queued;
    return queued.then(() => saved);
  }

  function deleteLayer(layerId: string): Promise<boolean> {
    let saved = false;
    setPendingCommits((count) => count + 1);
    const queued = commitQueue.current.then(async () => {
      const current = resolvedRef.current;
      if (!current) { setPendingCommits((count) => Math.max(0, count - 1)); return; }
      try {
        const next = await deleteArtifactLayer(current.artifact.editRevision, layerId);
        const candidates = next.artifact.editableLayers.filter((layer) => !layer.deleted);
        const nextSelection = candidates.find((layer) => currentFrameRef.current >= layer.startFrame && currentFrameRef.current < layer.startFrame + layer.durationFrames)
          ?? candidates.find((layer) => layer.startFrame >= currentFrameRef.current)
          ?? candidates.at(-1);
        resolvedRef.current = next;
        setResolved(next);
        setSelectedLayerId(nextSelection?.id ?? "");
        setError("");
        saved = true;
        if (next.engineHtmlPatched) reloadPreviewIframe();
        window.dispatchEvent(new Event("kanvis:artifact-changed"));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "片段删除失败");
        await refresh();
      } finally {
        setPendingCommits((count) => Math.max(0, count - 1));
      }
    });
    commitQueue.current = queued;
    return queued.then(() => saved);
  }

  async function openPreview() {
    // B6 修复:防止重复点击导致并发启动多个 preview session
    if (previewing || previewUrl) return;
    setPreviewing(true);
    try { setPreviewUrl((await startPreview()).url); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "实时预览启动失败"); }
    finally { setPreviewing(false); }
  }
  useEffect(() => {
    if (previewAttempted.current || !resolved?.artifact.editableLayers.length || !resolved.artifact.capabilities.preview || isMcpSession()) return;
    previewAttempted.current = true;
    void openPreview();
  }, [resolved]);

  // ── AI Assistant: command execution ────────────────────────────────
  // Parses natural language commands and maps them to existing editor actions.
  // In MCP session, complex commands are forwarded to Codex via sendMessageToCodex.
  async function executeAICommand(input: string): Promise<{ reply: string; status: "success" | "error" | "info" }> {
    const text = input.trim();
    if (!text) return { reply: "请输入指令。", status: "error" };
    const artifact = resolvedRef.current?.artifact;
    if (!artifact) return { reply: "视频项目尚未加载完成。", status: "error" };
    const fps = artifact.canvas?.fps ?? 30;
    const intent = parseAIIntent(text);

    const ok = (reply: string) => {
      pushToast(reply, "success");
      return { reply, status: "success" as const };
    };
    const fail = (reply: string) => {
      pushToast(reply, "error");
      return { reply, status: "error" as const };
    };
    const info = (reply: string) => {
      pushToast(reply, "info");
      return { reply, status: "info" as const };
    };

    // ── 原有指令 ────────────────────────────────────────────────────
    if (intent.kind === "split" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer) return fail("请先选中一个图层。");
      if (!canSplitLayerAtFrame(layer, currentFrameRef.current)) return fail("播放头不在选中片段内部，无法分割。");
      const success = await splitLayer(layer.id, currentFrameRef.current);
      return success ? ok(`已在 ${formatTimeFromFrame(currentFrameRef.current, fps)} 分割 ${layer.name ?? layer.id}。`) : fail("分割失败，请重试。");
    }
    if (intent.kind === "delete-selected" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer) return fail("请先选中一个图层。");
      if (layer.locked) return fail("该图层已锁定，无法删除。");
      const success = await deleteLayer(layer.id);
      return success ? ok(`已删除 ${layer.name ?? layer.id}。`) : fail("删除失败，请重试。");
    }
    if (intent.kind === "set-text" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("text")) return fail("选中的图层不支持文字编辑。");
      const newText = intent.text;
      const success = await commitLayer(layer.id, { text: newText });
      return success ? ok(`已将 ${layer.name ?? layer.id} 的文案改为"${newText}"。`) : fail("文字修改失败。");
    }
    if (intent.kind === "set-duration" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("durationFrames")) return fail("选中的图层不支持时长调整。");
      const newDuration = Math.max(MIN_DURATION_FRAMES, Math.round(intent.seconds * fps));
      const success = await commitLayer(layer.id, { durationFrames: newDuration });
      return success ? ok(`已将 ${layer.name ?? layer.id} 时长改为 ${intent.seconds}秒。`) : fail("时长修改失败。");
    }
    if (intent.kind === "set-position" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("x")) return fail("选中的图层不支持位置调整。");
      const success = await commitLayer(layer.id, { x: intent.x, y: intent.y });
      return success ? ok(`已将 ${layer.name ?? layer.id} 位置移至 (${intent.x}, ${intent.y})。`) : fail("位置修改失败。");
    }

    // ── 播放控制 ────────────────────────────────────────────────────
    if (intent.kind === "play") {
      setPlaying(true);
      return ok("开始播放。");
    }
    if (intent.kind === "pause") {
      setPlaying(false);
      return ok("已暂停。");
    }

    // ── 跳转指令 ────────────────────────────────────────────────────
    if (intent.kind === "seek-start") {
      setPlaying(false);
      setCurrentFrame(0);
      return ok("已跳转到开头。");
    }
    if (intent.kind === "seek-end") {
      const max = artifact.canvas?.durationFrames ?? 1;
      setPlaying(false);
      setCurrentFrame(Math.max(0, max - 1));
      return ok(`已跳转到结尾。`);
    }
    if (intent.kind === "seek-to") {
      const frame = Math.round(intent.seconds * fps);
      const max = artifact.canvas?.durationFrames ?? 1;
      const target = Math.max(0, Math.min(max - 1, frame));
      setPlaying(false);
      setCurrentFrame(target);
      return ok(`已跳转到 ${intent.seconds}秒。`);
    }

    // ── 缩放控制 ────────────────────────────────────────────────────
    if (intent.kind === "zoom-in" || intent.kind === "zoom-out" || intent.kind === "zoom-fit") {
      window.dispatchEvent(new CustomEvent("kanvis:shortcut", { detail: intent.kind }));
      return ok(intent.kind === "zoom-in" ? "已放大画面。" : intent.kind === "zoom-out" ? "已缩小画面。" : "已适应窗口。");
    }

    // ── 历史控制 ────────────────────────────────────────────────────
    if (intent.kind === "undo") {
      await history("undo");
      return info("已撤销。");
    }
    if (intent.kind === "redo") {
      await history("redo");
      return info("已重做。");
    }

    // ── 变换类指令（透明度/缩放/旋转） ──────────────────────────────
    if (intent.kind === "set-opacity" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("opacity")) return fail("选中的图层不支持透明度调整。");
      const opacity = intent.value / 100;
      const success = await commitLayer(layer.id, { opacity });
      return success ? ok(`已将 ${layer.name ?? layer.id} 透明度设为 ${intent.value}%。`) : fail("透明度修改失败。");
    }
    if (intent.kind === "set-scale" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("scale")) return fail("选中的图层不支持缩放调整。");
      const scale = intent.value / 100;
      const success = await commitLayer(layer.id, { scale });
      return success ? ok(`已将 ${layer.name ?? layer.id} 缩放设为 ${intent.value}%。`) : fail("缩放修改失败。");
    }
    if (intent.kind === "set-rotation" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("rotation")) return fail("选中的图层不支持旋转调整。");
      const success = await commitLayer(layer.id, { rotation: intent.degrees });
      return success ? ok(`已将 ${layer.name ?? layer.id} 旋转 ${intent.degrees}度。`) : fail("旋转修改失败。");
    }

    // ── 样式类指令（颜色/字号） ────────────────────────────────────
    if (intent.kind === "set-color" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("color")) return fail("选中的图层不支持颜色调整。");
      const success = await commitLayer(layer.id, { color: intent.color });
      return success ? ok(`已将 ${layer.name ?? layer.id} 颜色改为 ${intent.color}。`) : fail("颜色修改失败。");
    }
    if (intent.kind === "set-font-size" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("fontSize")) return fail("选中的图层不支持字号调整。");
      const success = await commitLayer(layer.id, { fontSize: intent.size });
      return success ? ok(`已将 ${layer.name ?? layer.id} 字号设为 ${intent.size}px。`) : fail("字号修改失败。");
    }

    // ── 音量控制 ────────────────────────────────────────────────────
    if (intent.kind === "set-volume" && selectedLayerId) {
      const volume = intent.value / 100;
      const success = await commitLayer(selectedLayerId, { volume });
      return success ? ok(`已将音量设为 ${intent.value}%。`) : fail("音量修改失败。");
    }
    if (intent.kind === "mute") {
      if (selectedLayerId) {
        setTrackControl(selectedLayerId, "muted", true, "audio");
        return ok("已静音选中轨道。");
      }
      return fail("请先选中一个音频轨道。");
    }
    if (intent.kind === "unmute") {
      if (selectedLayerId) {
        setTrackControl(selectedLayerId, "muted", false, "audio");
        return ok("已取消静音。");
      }
      return fail("请先选中一个音频轨道。");
    }

    // ── 场景导航 ────────────────────────────────────────────────────
    if (intent.kind === "next-scene" || intent.kind === "prev-scene") {
      const scenes = artifact.scenes ?? [];
      if (!scenes.length) return fail("当前项目没有场景。");
      const currentIdx = scenes.findIndex((s) => s.id === useEditorStore.getState().selectedSceneId);
      const nextIdx = intent.kind === "next-scene"
        ? Math.min(scenes.length - 1, currentIdx + 1)
        : Math.max(0, currentIdx - 1);
      if (nextIdx === currentIdx) return info(intent.kind === "next-scene" ? "已经是最后一个场景。" : "已经是第一个场景。");
      const nextScene = scenes[nextIdx];
      if (nextScene) {
        useEditorStore.getState().setSelection(nextScene.id);
        return ok(`已切换到场景 ${nextIdx + 1}：${nextScene.name ?? nextScene.id}。`);
      }
    }
    if (intent.kind === "select-scene") {
      const scenes = artifact.scenes ?? [];
      const idx = intent.index - 1;
      if (idx < 0 || idx >= scenes.length) return fail(`场景 ${intent.index} 不存在，共 ${scenes.length} 个场景。`);
      const scene = scenes[idx];
      if (scene) {
        useEditorStore.getState().setSelection(scene.id);
        return ok(`已切换到场景 ${intent.index}：${scene.name ?? scene.id}。`);
      }
    }

    // ── 字幕操作 ────────────────────────────────────────────────────
    if (intent.kind === "set-caption-text") {
      // Forward to Codex for caption text changes (requires knowing which caption)
      if (isMcpSession()) {
        try {
          const { sendMessageToCodex } = await import("../api");
          await sendMessageToCodex(text);
          return info("已将字幕修改指令发送给 Codex。");
        } catch { /* fall through */ }
      }
      return info("请先选中一条字幕，再使用「字幕改为：XXX」");
    }
    if (intent.kind === "set-caption-preset") {
      if (isMcpSession()) {
        try {
          const { sendMessageToCodex } = await import("../api");
          await sendMessageToCodex(text);
          return info(`已请求将字幕样式设为 ${intent.preset}。`);
        } catch { /* fall through */ }
      }
      return info(`字幕预设 ${intent.preset} 需要通过 Codex 执行。`);
    }

    // ── 导出/渲染 ──────────────────────────────────────────────────
    if (intent.kind === "export" || intent.kind === "render") {
      if (isMcpSession()) {
        try {
          const { sendMessageToCodex } = await import("../api");
          await sendMessageToCodex(text);
          return info(intent.kind === "export" ? "已向 Codex 发送导出请求。" : "已向 Codex 发送渲染请求。");
        } catch { /* fall through */ }
      }
      return info("导出/渲染需要连接 Codex 会话。");
    }

    // ── Fallback: forward to Codex MCP session if available ───────────
    if (isMcpSession()) {
      try {
        const { sendMessageToCodex } = await import("../api");
        await sendMessageToCodex(text);
        return info("已将指令发送给 Codex，请等待执行结果。");
      } catch (cause) {
        return fail(`Codex 执行失败：${cause instanceof Error ? cause.message : "未知错误"}`);
      }
    }
    return fail("无法解析该指令。试试：分割 / 播放 / 颜色红色 / 时长3秒 / 撤销 / 导出");
  }

  async function sendAIMessage() {
    if (!aiInput.trim() || aiBusy) return;
    const userText = aiInput.trim();
    addAIMessage("user", userText);
    setAiInput("");
    setAiBusy(true);
    try {
      const { reply, status } = await executeAICommand(userText);
      addAIMessage("assistant", reply, status);
    } catch (cause) {
      addAIMessage("assistant", `执行出错：${cause instanceof Error ? cause.message : "未知错误"}`, "error");
    } finally {
      setAiBusy(false);
    }
  }

  async function runQuickCommand(command: string) {
    if (aiBusy) return;
    addAIMessage("user", command);
    setAiBusy(true);
    try {
      const { reply, status } = await executeAICommand(command);
      addAIMessage("assistant", reply, status);
    } catch (cause) {
      addAIMessage("assistant", `执行出错：${cause instanceof Error ? cause.message : "未知错误"}`, "error");
    } finally {
      setAiBusy(false);
    }
  }

  // ChatPanel handles its own auto-scroll and input focus internally.

  if (loading) return <main className="artifact-workbench-state"><LoaderCircle className="spin" size={24} />正在打开视频工作台…</main>;
  if (!resolved) return <main className="artifact-workbench-state"><FileVideo size={28} /><strong>还没有可以编辑的视频项目</strong><span>请先打开一个已有 Kanvis 工程；也可以访问官网了解课程和服务。</span><button onClick={() => setMode("wizard")} type="button"><ChevronLeft size={14} />访问官网与课程</button>{error ? <em>{error}</em> : null}</main>;

  const artifact = resolved.artifact;
  const displayStatus = artifactStatusText(artifact);
  const hasStaleOutput = artifact.status === "preview-ready" && artifact.outputs.some((output) => output.kind === "video");
  const visibleLayers = artifact.editableLayers.filter((layer) => !layer.deleted);
  const selectedLayer = visibleLayers.find((layer) => layer.id === selectedLayerId);
  const videoSrc = videoOutputIndex >= 0 && !isMcpSession() ? `/api/artifact-output?index=${videoOutputIndex}` : null;
  // B12 修复:撤销/重做按钮要根据"待落盘 commit"动态判断。
  // 飞行中的 commit 落盘后会成为 history 的一条，所以飞行时按钮应当可点；
  // redo 在有 pending 时反而应该被禁用（redo 会把 pending 的状态搞乱）。
  const canUndo = Boolean(artifact.history.length) || pendingCommits > 0;
  const canRedo = Boolean(artifact.redoStack.length) && pendingCommits === 0;

  // ── Build grid template based on panel visibility ──────────────────
  const gridCols = !leftPanelVisible && !rightPanelVisible
    ? "0 minmax(0,1fr) 0"
    : !leftPanelVisible
      ? "0 minmax(0,1fr) 300px"
      : !rightPanelVisible
        ? "240px minmax(0,1fr) 0"
        : "240px minmax(440px,1fr) 300px";

  return (
    <main className={`artifact-workbench ${visibleLayers.length ? "has-layer-editor" : ""} ${leftPanelVisible ? "" : "left-collapsed"} ${rightPanelVisible ? "" : "right-collapsed"}`} style={{ gridTemplateColumns: gridCols }}>
      {/* ── Left: Resource Panel (JianYing style) ──────────────────── */}
      {leftPanelVisible ? (
        <aside className="resource-panel panel-surface">
          <nav className="resource-tabs" aria-label="资源面板">
            {RESOURCE_TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  className={resourceTab === tab.id && (tab.id !== "ai" || aiPanelOpen) ? "active" : ""}
                  // B7 修复:tab 与 AI 面板的开关统一为"互斥单状态"——
                  // 切到任何非 AI tab 时自动关闭 AI 浮窗，避免两个面板同时显示
                  onClick={() => {
                    if (tab.id === "ai") {
                      setResourceTab("ai");
                      if (!aiPanelOpen) toggleAIPanel();
                    } else {
                      if (aiPanelOpen) toggleAIPanel();
                      setResourceTab(tab.id);
                    }
                  }}
                  type="button"
                >
                  <Icon size={15} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
          <div className="resource-content">
            {resourceTab === "media" ? <MediaPanel artifact={artifact} /> : null}
            {resourceTab === "effects" ? <EffectsPanel /> : null}
            {resourceTab === "templates" ? <TemplatesPanel /> : null}
            {resourceTab === "layers" ? (
              <LayersPanel
                artifact={artifact}
                selectedLayerId={selectedLayerId}
                onSelect={setSelectedLayerId}
                onCommit={commitLayer}
              />
            ) : null}
          </div>
          {/* Project info at bottom of resource panel */}
          <div className="resource-footer">
            <div className="resource-project-info">
              <FileVideo size={13} />
              <span>{artifact.artifactId}</span>
              <em className={`artifact-status status-${artifact.status}`}>{artifact.status === "failed" || hasStaleOutput ? <CircleAlert size={9} /> : <Check size={9} />}{displayStatus}</em>
            </div>
            <button aria-label="刷新视频项目" className="resource-refresh" onClick={() => void refresh()} type="button"><RefreshCw size={12} /></button>
          </div>
        </aside>
      ) : null}

      {/* ── Center: Preview + Playback ──────────────────────────────── */}
      <section className="artifact-preview-column">
        <div className="artifact-preview-toolbar">
          <div>
            <strong>视频预览</strong>
            <small>{artifact.engine} · {artifact.compositionId ?? "等待 composition"}</small>
          </div>
          <div className="preview-toolbar-actions">
            {/* Merged undo/redo — unified history */}
            <button aria-label="撤销" disabled={!canUndo} onClick={() => void history("undo")} title="撤销 (Ctrl+Z)" type="button"><Undo2 size={14} /></button>
            <button aria-label="重做" disabled={!canRedo} onClick={() => void history("redo")} title="重做 (Ctrl+Shift+Z)" type="button"><Redo2 size={14} /></button>
            <span className="toolbar-divider" />
            <button aria-label="键盘快捷键" className="shortcut-help-btn" onClick={() => setShowShortcuts((v) => !v)} title="快捷键" type="button"><SlidersHorizontal size={13} /></button>
          </div>
          <span className="preview-status-badge">{displayStatus}</span>
        </div>
        <div className="artifact-preview-well">
          {visibleLayers.length ? <ArtifactCanvas artifact={artifact} videoSrc={videoSrc} previewUrl={previewUrl} selectedLayerId={selectedLayerId} onSelect={setSelectedLayerId} onCommit={commitLayer} currentFrame={currentFrame} playing={playing} previewDraft={previewDraft} captions={project.captions} onCaptionCommit={commitCaption} onTimeChange={setCurrentFrame} onPlayingChange={setPlaying} /> : videoSrc ? <video controls preload="metadata" src={videoSrc} /> : (
            <div className="artifact-preview-placeholder"><span><FileVideo size={28} /></span><strong>{artifact.status === "rendered" ? "视频已经生成" : hasStaleOutput ? "当前修改尚未导出" : artifact.status === "preview-ready" ? "项目已准备好预览" : statusLabels[artifact.status]}</strong><p>{isMcpSession() ? "Codex 内嵌播放器资源桥将在视频输出验证后显示；当前可继续调整声明参数和导出。" : hasStaleOutput ? "实时预览是当前版本；左侧输出文件仍是上一次成片。" : "完成导出后将在这里播放 MP4。"}</p>{artifact.error ? <em>{artifact.error.message}<br />{artifact.error.recovery}</em> : null}</div>
          )}
        </div>
        <div className="artifact-preview-footer">
          <span>项目源保持 HyperFrames 原生格式</span>
          {!isMcpSession() && artifact.capabilities.preview ? <button disabled={previewing} onClick={() => previewUrl ? setPreviewUrl("") : void openPreview()} type="button">{previewing ? "启动中…" : previewUrl ? "切换成片播放" : "启动实时特效预览"}</button> : <span>参数修改不消耗 AI 额度</span>}
        </div>
      </section>

      {/* ── Right: Inspector Panel (context-sensitive) ──────────────── */}
      {rightPanelVisible ? (
        <aside className="artifact-parameter-panel panel-surface">
          <div className="workbench-panel-heading">
            <div className="inspector-tabs">
              <button className={inspectorMode === "layer" ? "active" : ""} disabled={!visibleLayers.length} onClick={() => setInspectorMode("layer")} type="button">属性</button>
              <button className={inspectorMode === "project" ? "active" : ""} onClick={() => setInspectorMode("project")} type="button">项目</button>
              <button className={inspectorMode === "history" ? "active" : ""} onClick={() => setInspectorMode("history")} type="button"><History size={12} /></button>
            </div>
          </div>
          <div className="artifact-parameter-scroll">
            {inspectorMode === "layer" && visibleLayers.length ? (
              <ArtifactInspector artifact={artifact} layer={selectedLayer} onDraft={previewLayerDraft} onCommit={commitLayer} />
            ) : inspectorMode === "project" ? (
              <ProjectInspector artifact={artifact} hasStaleOutput={hasStaleOutput} />
            ) : inspectorMode === "history" ? (
              <HistoryPanel artifact={artifact} />
            ) : visibleLayers.length ? (
              <ArtifactInspector artifact={artifact} layer={selectedLayer} onDraft={previewLayerDraft} onCommit={commitLayer} />
            ) : artifact.capabilities.editableParameters.length ? (
              artifact.capabilities.editableParameters.map((parameter) => <ParameterControl key={parameter.id} parameter={parameter} onCommit={(value) => commit(parameter, value)} />)
            ) : (
              <div className="artifact-no-parameters"><SlidersHorizontal size={24} /><strong>这个项目没有声明可编辑参数</strong><span>Kanvis 不会猜测或反向解析引擎源码。</span></div>
            )}
            {error ? <div className="artifact-edit-error"><CircleAlert size={13} />{error}</div> : null}
          </div>
          <div className="artifact-parameter-note"><RotateCcw size={12} />所有修改都有独立 revision，可撤销和重做。</div>
        </aside>
      ) : null}

      {/* ── Bottom: Timeline ────────────────────────────────────────── */}
      {visibleLayers.length ? (
        <ArtifactTimeline
          artifact={artifact}
          selectedLayerId={selectedLayerId}
          currentFrame={currentFrame}
          onSelect={setSelectedLayerId}
          onSeek={(frame) => { setPlaying(false); setCurrentFrame(frame); }}
          onCommit={commitLayer}
          onSplit={splitLayer}
          onDelete={deleteLayer}
        />
      ) : null}

      {/* ── AI Assistant Panel (ChatPanel component) ────────────────── */}
      {aiPanelOpen ? (
        <ChatPanel
          messages={aiMessages}
          busy={aiBusy}
          input={aiInput}
          onInputChange={setAiInput}
          onSend={() => void sendAIMessage()}
          onQuickCommand={(cmd) => void runQuickCommand(cmd)}
          onClear={() => clearAIMessages()}
          onClose={() => toggleAIPanel()}
          selectedLayerName={selectedLayer?.name}
          sessionLabel={isMcpSession() ? "Codex 联动" : "本地指令"}
          hasSelection={Boolean(selectedLayerId)}
        />
      ) : null}

      {/* ── Operation Toast Notifications ──────────────────────────── */}
      <OperationToast />

      {/* ── Shortcut Help Overlay ───────────────────────────────────── */}
      {showShortcuts ? (
        <div className="shortcut-overlay" onClick={() => setShowShortcuts(false)}>
          <div className="shortcut-panel" onClick={(e) => e.stopPropagation()}>
            <header><strong>键盘快捷键</strong><button onClick={() => setShowShortcuts(false)} type="button">✕</button></header>
            <div className="shortcut-grid">
              {SHORTCUT_HELP_GROUPS.map((group) => (
                <div key={group.title} className="shortcut-group">
                  <span className="shortcut-group-title">{group.title}</span>
                  {group.items.map((item) => {
                    const key = SHORTCUT_LABELS[item.action] ?? item.action;
                    return (
                      <div key={item.action} className="shortcut-item">
                        <span className="shortcut-label">{item.label}</span>
                        <kbd>{key}</kbd>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

// ── Resource Panel Sub-components ────────────────────────────────────

function MediaPanel({ artifact }: { artifact: VisualArtifact }) {
  const outputs = artifact.outputs;
  return (
    <div className="resource-section">
      <div className="resource-section-header"><span>项目素材</span><small>{outputs.length} 个文件</small></div>
      {outputs.length ? outputs.map((output, index) => (
        <div className="resource-media-item" key={`${output.kind}-${index}`}>
          <span className="resource-media-icon">{output.kind === "captions" ? <Captions size={15} /> : output.kind === "video" ? <FileVideo size={15} /> : <Folder size={15} />}</span>
          <div className="resource-media-info">
            <strong>{output.relativePath.split(/[\\/]/).at(-1)}</strong>
            <small>{output.kind}</small>
          </div>
        </div>
      )) : <div className="resource-empty"><span>还没有素材文件</span><small>导出后素材会显示在这里</small></div>}
    </div>
  );
}

function EffectsPanel() {
  const effects = [
    { name: "淡入淡出", type: "fade", icon: "🔄" },
    { name: "溶解", type: "dissolve", icon: "✨" },
    { name: "推入", type: "push", icon: "➡️" },
    { name: "擦除", type: "wipe", icon: "🧹" },
    { name: "模糊", type: "blur", icon: "🌫️" },
    { name: "亮度", type: "brightness", icon: "☀️" },
    { name: "对比度", type: "contrast", icon: "◐" },
    { name: "饱和度", type: "saturation", icon: "🎨" },
    { name: "色相", type: "hue", icon: "🌈" },
    { name: "灰度", type: "grayscale", icon: "⚫" },
  ];
  return (
    <div className="resource-section">
      <div className="resource-section-header"><span>视觉特效</span><small className="coming-soon-tag">即将上线</small></div>
      <div className="resource-effects-grid coming-soon-grid">
        {effects.map((effect) => (
          <div className="resource-effect-card coming-soon-card" key={effect.type} aria-disabled="true" title={`${effect.name} · 即将上线`}>
            <span className="effect-icon">{effect.icon}</span>
            <span className="effect-name">{effect.name}</span>
            <span className="coming-soon-badge">即将上线</span>
          </div>
        ))}
      </div>
      <div className="resource-hint"><small>特效库正在准备中，后续支持拖拽到片段上应用</small></div>
    </div>
  );
}

function TemplatesPanel() {
  return (
    <div className="resource-section">
      <div className="resource-section-header"><span>风格模板</span><small className="coming-soon-tag">即将上线</small></div>
      <div className="resource-empty">
        <Wand2 size={24} />
        <span>模板库即将上线</span>
        <small>Style Skill 模板正在准备中，上线后会显示在这里</small>
      </div>
    </div>
  );
}

function LayersPanel({ artifact, selectedLayerId, onSelect, onCommit }: {
  artifact: VisualArtifact;
  selectedLayerId: string;
  onSelect: (id: string) => void;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
}) {
  const trackControls = useEditorStore((store) => store.trackControls);
  const setTrackControl = useEditorStore((store) => store.setTrackControl);
  const visibleLayers = artifact.editableLayers.filter((layer) => !layer.deleted);

  return (
    <div className="resource-section resource-layers">
      <div className="resource-section-header"><span>图层列表</span><small>{visibleLayers.length} 个图层</small></div>
      {visibleLayers.map((layer) => {
        const resolved = resolveTrackControls(layer.id, layer.kind, trackControls);
        const own = trackControls[layer.id] ?? { muted: false, hidden: false, solo: false, kind: layer.kind === "audio" ? "audio" as const : "visual" as const };
        const isHidden = resolved.hidden;
        return (
          <div
            className={`resource-layer-item ${layer.id === selectedLayerId ? "active" : ""}`}
            key={layer.id}
            onClick={() => onSelect(layer.id)}
            role="button"
            tabIndex={0}
          >
            <span className="layer-kind-badge" data-kind={layer.kind}>{layer.kind}</span>
            <span className="layer-name">{layer.name ?? layer.id}</span>
            <div className="layer-quick-controls">
              <button
                aria-label={isHidden ? "显示" : "隐藏"}
                className={`layer-ctrl-btn ${isHidden ? "active" : ""}`}
                // B4 修复:用 own.hidden（用户显式意图）而不是 isHidden（合并值），避免眼睛卡死
                onClick={(e) => { e.stopPropagation(); setTrackControl(layer.id, "hidden", !own.hidden, layer.kind); }}
                type="button"
              >{isHidden ? "🚫" : "👁"}</button>
              <button
                aria-label={layer.locked ? "解锁" : "锁定"}
                className={`layer-ctrl-btn ${layer.locked ? "active" : ""}`}
                onClick={(e) => { e.stopPropagation(); void onCommit(layer.id, { locked: !layer.locked }); }}
                type="button"
              >{layer.locked ? "🔒" : "🔓"}</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ProjectInspector({ artifact, hasStaleOutput }: { artifact: VisualArtifact; hasStaleOutput: boolean }) {
  return (
    <div className="inspector-project">
      <div className="inspector-section">
        <div className="inspector-section-title">项目信息</div>
        <div className="inspector-row"><span>制作流程</span><strong>{artifact.workflowId}</strong></div>
        <div className="inspector-row"><span>制作模式</span><strong>{modeLabels[artifact.mode]}</strong></div>
        <div className="inspector-row"><span>源 revision</span><strong>{artifact.sourceRevision}</strong></div>
        <div className="inspector-row"><span>编辑 revision</span><strong>{artifact.editRevision}</strong></div>
        <div className="inspector-row"><span>Composition</span><strong>{artifact.compositionId ?? "未声明"}</strong></div>
        <div className="inspector-row"><span>引擎</span><strong>{artifact.engine}</strong></div>
      </div>
      <div className="inspector-section">
        <div className="inspector-section-title">{hasStaleOutput ? "上次导出（当前修改尚未导出）" : "输出文件"}</div>
        {artifact.outputs.length ? artifact.outputs.map((output, index) => (
          <div className="inspector-row" key={`${output.kind}-${index}`}>
            <span>{output.kind === "captions" ? <Captions size={12} /> : output.kind === "video" ? <FileVideo size={12} /> : <Folder size={12} />}{output.kind}</span>
            <strong>{output.relativePath.split(/[\\/]/).at(-1)}</strong>
          </div>
        )) : <p className="inspector-empty-text">还没有输出文件</p>}
      </div>
    </div>
  );
}

function HistoryPanel({ artifact }: { artifact: VisualArtifact }) {
  return (
    <div className="inspector-history">
      <div className="inspector-section">
        <div className="inspector-section-title">历史记录<small>{artifact.history.length + artifact.redoStack.length} 步</small></div>
        <ol className="artifact-history-list">
          {artifact.history.slice().reverse().map((entry, index) => (
            <li key={entry.id} className="artifact-history-item">
              <span className="history-revision">r{artifact.editRevision - index}</span>
              <span className="history-label">{entry.kind === "parameter" ? `参数修改 · ${entry.parameterId}` : entry.kind === "layer" ? `图层修改 · ${entry.layerId}` : entry.kind === "split-layer" ? `分割图层 · ${entry.layerId}` : `删除图层 · ${entry.layerId}`}</span>
              <small>{new Date(entry.createdAt).toLocaleTimeString()}</small>
            </li>
          ))}
          {artifact.redoStack.map((entry) => (
            <li key={entry.id} className="artifact-history-item redo">
              <span className="history-label">{entry.kind === "parameter" ? `参数修改 · ${entry.parameterId}` : entry.kind === "layer" ? `图层修改 · ${entry.layerId}` : entry.kind === "split-layer" ? `分割图层 · ${entry.layerId}` : `删除图层 · ${entry.layerId}`}（已撤销）</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function ParameterControl({ parameter, onCommit }: { parameter: EditableParameter; onCommit: (value: EditableParameterValue) => void }) {
  const [value, setValue] = useState<EditableParameterValue>(parameter.value);
  const latestValue = useRef<EditableParameterValue>(parameter.value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { setValue(parameter.value); latestValue.current = parameter.value; }, [parameter.value]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const setDraft = (next: EditableParameterValue) => { latestValue.current = next; setValue(next); };
  const scheduleTextCommit = (next: string) => { setDraft(next); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { timer.current = null; onCommit(next); }, 400); };
  const flushTextCommit = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; onCommit(latestValue.current); };
  return <div className="artifact-parameter-control"><label htmlFor={`parameter-${parameter.id}`}><span>{parameter.label}</span><small>{parameter.type}</small></label>{parameter.description ? <p>{parameter.description}</p> : null}{parameter.type === "text" ? <textarea id={`parameter-${parameter.id}`} maxLength={parameter.maxLength} onBlur={flushTextCommit} onChange={(event) => scheduleTextCommit(event.target.value)} value={String(value)} /> : parameter.type === "number" ? <div className="artifact-range"><input id={`parameter-${parameter.id}`} max={parameter.max} min={parameter.min} onChange={(event) => setDraft(Number(event.target.value))} onPointerUp={() => onCommit(latestValue.current)} step={parameter.step} type="range" value={Number(value)} /><output>{Number(value)}</output></div> : parameter.type === "boolean" ? <label className="artifact-switch"><input checked={Boolean(value)} id={`parameter-${parameter.id}`} onChange={(event) => { setDraft(event.target.checked); onCommit(event.target.checked); }} type="checkbox" /><span />{Boolean(value) ? "开启" : "关闭"}</label> : parameter.type === "select" ? <select id={`parameter-${parameter.id}`} onChange={(event) => { setDraft(event.target.value); onCommit(event.target.value); }} value={String(value)}>{parameter.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <div className="path-input"><Folder size={14} /><input id={`parameter-${parameter.id}`} onBlur={() => onCommit(value)} onChange={(event) => setDraft(event.target.value || null)} placeholder="选择项目内素材" value={typeof value === "string" ? value : ""} /></div>}</div>;
}

// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

/**
 * Keyboard shortcut system adapted from JianYing (剪映) and professional NLE conventions.
 * Reference: OpenCut Classic keyboard model (MIT), enhanced with JianYing-style mappings.
 *
 * Design principles:
 * - Single-key shortcuts (V/C/M) only fire when no input/textarea is focused
 * - Ctrl/Cmd combos work globally except when typing in inputs
 * - All shortcuts are seek-safe: they check current frame bounds before acting
 */

export type EditorShortcutAction =
  | "undo"
  | "redo"
  | "toggle-playback"
  | "seek-prev-frame"
  | "seek-next-frame"
  | "seek-prev-second"
  | "seek-next-second"
  | "split-at-playhead"
  | "delete-selected"
  | "duplicate-clip"
  | "select-all"
  | "zoom-in"
  | "zoom-out"
  | "zoom-fit"
  | "toggle-left-panel"
  | "toggle-right-panel"
  | "toggle-fullscreen"
  | "toggle-mute"
  | "seek-to-start"
  | "seek-to-end"
  | "ripple-delete";

export function editorShortcutAction(input: {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
}): EditorShortcutAction | null {
  const command = input.ctrlKey || input.metaKey;

  // Ctrl/Cmd combos (work even with simple focus, but not in inputs — caller handles that)
  if (command && input.key.toLowerCase() === "z") return input.shiftKey ? "redo" : "undo";
  if (command && input.key.toLowerCase() === "y") return "redo";
  if (command && input.key.toLowerCase() === "b") return "split-at-playhead";
  if (command && input.key.toLowerCase() === "d") return "duplicate-clip";
  if (command && input.key.toLowerCase() === "a") return "select-all";
  if (command && input.key === "=" || (command && input.key === "+")) return "zoom-in";
  if (command && input.key === "-") return "zoom-out";
  if (command && input.key === "0") return "zoom-fit";

  // Single-key shortcuts (JianYing style — only when not typing)
  if (input.code === "Space") return "toggle-playback";
  if (input.key === "ArrowLeft") return input.shiftKey ? "seek-prev-second" : "seek-prev-frame";
  if (input.key === "ArrowRight") return input.shiftKey ? "seek-next-second" : "seek-next-frame";
  if (input.key === "ArrowUp") return "seek-to-start";
  if (input.key === "ArrowDown") return "seek-to-end";
  if (input.key === "Delete" || input.key === "Backspace") {
    return input.shiftKey ? "ripple-delete" : "delete-selected";
  }
  if (input.key.toLowerCase() === "v") return "toggle-left-panel";
  if (input.key.toLowerCase() === "c") return "split-at-playhead";
  if (input.key.toLowerCase() === "m") return "toggle-mute";
  if (input.key === "Tab") return "toggle-right-panel";
  if (input.key.toLowerCase() === "f") return "toggle-fullscreen";

  return null;
}

/**
 * Human-readable shortcut labels for UI display.
 * Format follows JianYing conventions for familiarity.
 */
export const SHORTCUT_LABELS: Record<string, string> = {
  "toggle-playback": "空格",
  "seek-prev-frame": "←",
  "seek-next-frame": "→",
  "seek-prev-second": "Shift+←",
  "seek-next-second": "Shift+→",
  "seek-to-start": "↑",
  "seek-to-end": "↓",
  "undo": "Ctrl+Z",
  "redo": "Ctrl+Shift+Z",
  "split-at-playhead": "Ctrl+B / C",
  "delete-selected": "Delete",
  "ripple-delete": "Shift+Delete",
  "duplicate-clip": "Ctrl+D",
  "select-all": "Ctrl+A",
  "zoom-in": "Ctrl++",
  "zoom-out": "Ctrl+-",
  "zoom-fit": "Ctrl+0",
  "toggle-left-panel": "V",
  "toggle-right-panel": "Tab",
  "toggle-fullscreen": "F",
  "toggle-mute": "M",
};

/**
 * Quick reference help text for the keyboard shortcuts panel.
 * Displayed in a compact grid format.
 */
export const SHORTCUT_HELP_GROUPS: Array<{ title: string; items: Array<{ action: string; label: string }> }> = [
  {
    title: "播放",
    items: [
      { action: "toggle-playback", label: "播放/暂停" },
      { action: "seek-prev-frame", label: "上一帧" },
      { action: "seek-next-frame", label: "下一帧" },
      { action: "seek-prev-second", label: "上一秒" },
      { action: "seek-next-second", label: "下一秒" },
      { action: "seek-to-start", label: "跳到开头" },
      { action: "seek-to-end", label: "跳到结尾" },
    ],
  },
  {
    title: "编辑",
    items: [
      { action: "undo", label: "撤销" },
      { action: "redo", label: "重做" },
      { action: "split-at-playhead", label: "分割片段" },
      { action: "delete-selected", label: "删除片段" },
      { action: "ripple-delete", label: "波纹删除" },
      { action: "duplicate-clip", label: "复制片段" },
      { action: "select-all", label: "全选" },
    ],
  },
  {
    title: "视图",
    items: [
      { action: "zoom-in", label: "放大时间轴" },
      { action: "zoom-out", label: "缩小时间轴" },
      { action: "zoom-fit", label: "适配时间轴" },
      { action: "toggle-left-panel", label: "切换素材面板" },
      { action: "toggle-right-panel", label: "切换属性面板" },
      { action: "toggle-fullscreen", label: "全屏预览" },
      { action: "toggle-mute", label: "静音切换" },
    ],
  },
];

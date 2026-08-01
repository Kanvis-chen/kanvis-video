// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

/**
 * AI 自然语言指令的纯函数解析器。
 * 不依赖任何 React/编辑器状态，可被 vitest 单测覆盖。
 * 返回结构化的 Intent，由 EditorShell.executeAICommand 调度到具体 API。
 *
 * 关键设计：
 * - 用 ^…$ 整行匹配，避免"切分内容"被误命为"分割"
 * - 删除类用 ^(删除选中|删除片段|…)$ 整行匹配，避免"删除线"被误命
 * - 位置/时长/文字修改类用 capture group 提取数字和文本
 * - 颜色支持中英文颜色名和 hex 格式
 * - 播放控制用整行匹配避免歧义
 */

// ── Helpers ──────────────────────────────────────────────────────────

/** 将中文颜色名映射为 hex，未匹配则原样返回（可能是 hex 或 CSS 颜色）。 */
const COLOR_MAP: Record<string, string> = {
  "红色": "#FF0000", "红": "#FF0000", "red": "#FF0000",
  "绿色": "#00FF00", "绿": "#00FF00", "green": "#00FF00",
  "蓝色": "#0000FF", "蓝": "#0000FF", "blue": "#0000FF",
  "白色": "#FFFFFF", "白": "#FFFFFF", "white": "#FFFFFF",
  "黑色": "#000000", "黑": "#000000", "black": "#000000",
  "黄色": "#FFD700", "黄": "#FFD700", "yellow": "#FFD700",
  "橙色": "#FF8C00", "橙": "#FF8C00", "orange": "#FF8C00",
  "紫色": "#8B00FF", "紫": "#8B00FF", "purple": "#8B00FF",
  "粉色": "#FF69B4", "粉": "#FF69B4", "pink": "#FF69B4",
  "灰色": "#808080", "灰": "#808080", "gray": "#808080", "grey": "#808080",
  "青色": "#00FFFF", "青": "#00FFFF", "cyan": "#00FFFF",
};

function resolveColor(raw: string): string {
  const lower = raw.toLowerCase().trim();
  if (COLOR_MAP[lower]) return COLOR_MAP[lower];
  if (/^#[0-9a-f]{3,8}$/i.test(lower)) return lower;
  return raw.trim();
}

// ── Intent Types ─────────────────────────────────────────────────────

export type AIIntent =
  // 原有指令
  | { kind: "split" }
  | { kind: "delete-selected" }
  | { kind: "set-text"; text: string }
  | { kind: "set-duration"; seconds: number }
  | { kind: "set-position"; x: number; y: number }
  | { kind: "seek-start" }
  | { kind: "seek-end" }
  | { kind: "seek-to"; seconds: number }
  // 新增：变换类
  | { kind: "set-opacity"; value: number }
  | { kind: "set-scale"; value: number }
  | { kind: "set-rotation"; degrees: number }
  // 新增：样式类
  | { kind: "set-color"; color: string }
  | { kind: "set-font-size"; size: number }
  // 新增：播放控制
  | { kind: "play" }
  | { kind: "pause" }
  // 新增：历史控制
  | { kind: "undo" }
  | { kind: "redo" }
  // 新增：缩放控制
  | { kind: "zoom-in" }
  | { kind: "zoom-out" }
  | { kind: "zoom-fit" }
  // 新增：场景导航
  | { kind: "next-scene" }
  | { kind: "prev-scene" }
  | { kind: "select-scene"; index: number }
  // 新增：字幕操作
  | { kind: "set-caption-text"; text: string }
  | { kind: "set-caption-preset"; preset: string }
  // 新增：音量控制
  | { kind: "set-volume"; value: number }
  | { kind: "mute" }
  | { kind: "unmute" }
  // 新增：导出
  | { kind: "export" }
  | { kind: "render" }
  // 兜底
  | { kind: "unknown"; reason: string };

// ── Patterns ─────────────────────────────────────────────────────────

// 原有 Patterns
const SPLIT_PATTERN = /^(分割|分割片段|切分|切分片段|切开|切开片段|split|split clip)$/i;
const DELETE_PATTERN = /^(删除选中|删除片段|删掉选中|移除选中|delete selected|remove selected)$/i;
const SEEK_START_PATTERN = /^(跳到开头|回到开头|跳转开头|go to start)$/i;
const SEEK_END_PATTERN = /^(跳到结尾|跳转结尾|go to end|跳到最后)$/i;
const SET_TEXT_PATTERN = /(?:改文字|文案改为|改文案|文字改为|set text)\s*[：:为]?\s*(.+)/i;
const SET_DURATION_PATTERN = /(?:时长|持续时间|duration)\s*(?:改为|设为|=)?\s*(\d+(?:\.\d+)?)\s*秒?/i;
const SET_POSITION_PATTERN = /(?:位置|坐标|position)\s*(?:改为|设为|=)?\s*(-?\d+)\s*[,，]\s*(-?\d+)/i;
const SEEK_TO_PATTERN = /(?:跳到|跳转|go to|seek)\s*(\d+(?:\.\d+)?)\s*秒?/i;

// 新增：变换类 Patterns
const SET_OPACITY_PATTERN = /(?:透明度|不透明度|opacity)\s*(?:改为|设为|=)?\s*(\d+(?:\.\d+)?)\s*%?/i;
const SET_SCALE_PATTERN = /(?:缩放|比例|scale)\s*(?:改为|设为|=)?\s*(\d+(?:\.\d+)?)\s*%?/i;
const SET_ROTATION_PATTERN = /(?:旋转|角度|rotation|rotate)\s*(?:改为|设为|=)?\s*(-?\d+(?:\.\d+)?)\s*(?:度|°|deg)?/i;

// 新增：样式类 Patterns
const SET_COLOR_PATTERN = /(?:颜色|文字颜色|色彩|color)\s*(?:改为|设为|=|换成|改成)?\s*(#[0-9a-fA-F]{3,8}|红色?|绿色?|蓝色?|白色?|黑色?|黄色?|橙色?|紫色?|粉色?|灰色?|grey|gray|青色?|cyan|red|green|blue|white|black|yellow|orange|purple|pink)/i;
const SET_FONT_SIZE_PATTERN = /(?:字号|字体大小|font\s*size|fontsize)\s*(?:改为|设为|=)?\s*(\d+(?:\.\d+)?)\s*(?:px|pt)?/i;

// 新增：播放控制 Patterns（整行匹配）
const PLAY_PATTERN = /^(播放|开始播放|play|start playing)$/i;
const PAUSE_PATTERN = /^(暂停|停止播放|pause|stop playing)$/i;

// 新增：历史控制 Patterns
const UNDO_PATTERN = /^(撤销|后退|undo|step back)$/i;
const REDO_PATTERN = /^(重做|恢复|redo|step forward)$/i;

// 新增：缩放控制 Patterns
const ZOOM_IN_PATTERN = /^(放大|放大画面|zoom in|zoomin)$/i;
const ZOOM_OUT_PATTERN = /^(缩小|缩小画面|zoom out|zoomout)$/i;
const ZOOM_FIT_PATTERN = /^(适应画面|适应窗口|zoom to fit|fit)$/i;

// 新增：场景导航 Patterns
const NEXT_SCENE_PATTERN = /^(下一个场景|下一场景|next scene|next)$/i;
const PREV_SCENE_PATTERN = /^(上一个场景|上一场景|previous scene|prev|previous)$/i;
const SELECT_SCENE_PATTERN = /(?:选择场景|跳转场景|select scene|go to scene)\s*(\d+)/i;

// 新增：字幕操作 Patterns
const SET_CAPTION_TEXT_PATTERN = /(?:字幕改为|字幕文案|改字幕|caption text)\s*[：:为]?\s*(.+)/i;
const SET_CAPTION_PRESET_PATTERN = /(?:字幕样式|字幕预设|caption preset|caption style)\s*[：:为]?\s*(default|plain|stroke-white|stroke-black|neon|shadow|banner|gradient|minimal|bold-yellow|tv-style|默认|纯色|白色描边|黑色描边|霓虹|阴影|横幅|渐变|极简|粗体黄色|电视风格)/i;

// 新增：音量控制 Patterns
const SET_VOLUME_PATTERN = /(?:音量|volume)\s*(?:改为|设为|=)?\s*(\d+(?:\.\d+)?)\s*%?/i;
const MUTE_PATTERN = /^(静音|mute)$/i;
const UNMUTE_PATTERN = /^(取消静音|解除静音|unmute)$/i;

// 新增：导出 Patterns
const EXPORT_PATTERN = /^(导出|导出项目|export|export project)$/i;
const RENDER_PATTERN = /^(渲染|渲染视频|render|render video)$/i;

// ── Parser ───────────────────────────────────────────────────────────

export function parseAIIntent(input: string): AIIntent {
  const text = input.trim();
  if (!text) return { kind: "unknown", reason: "empty" };

  // 整行匹配优先
  if (SPLIT_PATTERN.test(text)) return { kind: "split" };
  if (DELETE_PATTERN.test(text)) return { kind: "delete-selected" };
  if (SEEK_START_PATTERN.test(text)) return { kind: "seek-start" };
  if (SEEK_END_PATTERN.test(text)) return { kind: "seek-end" };
  if (PLAY_PATTERN.test(text)) return { kind: "play" };
  if (PAUSE_PATTERN.test(text)) return { kind: "pause" };
  if (UNDO_PATTERN.test(text)) return { kind: "undo" };
  if (REDO_PATTERN.test(text)) return { kind: "redo" };
  if (ZOOM_IN_PATTERN.test(text)) return { kind: "zoom-in" };
  if (ZOOM_OUT_PATTERN.test(text)) return { kind: "zoom-out" };
  if (ZOOM_FIT_PATTERN.test(text)) return { kind: "zoom-fit" };
  if (NEXT_SCENE_PATTERN.test(text)) return { kind: "next-scene" };
  if (PREV_SCENE_PATTERN.test(text)) return { kind: "prev-scene" };
  if (MUTE_PATTERN.test(text)) return { kind: "mute" };
  if (UNMUTE_PATTERN.test(text)) return { kind: "unmute" };
  if (EXPORT_PATTERN.test(text)) return { kind: "export" };
  if (RENDER_PATTERN.test(text)) return { kind: "render" };

  // 带参数的匹配
  const textMatch = text.match(SET_TEXT_PATTERN);
  if (textMatch) return { kind: "set-text", text: (textMatch[1] ?? "").trim() };

  const captionTextMatch = text.match(SET_CAPTION_TEXT_PATTERN);
  if (captionTextMatch) return { kind: "set-caption-text", text: (captionTextMatch[1] ?? "").trim() };

  const captionPresetMatch = text.match(SET_CAPTION_PRESET_PATTERN);
  if (captionPresetMatch) {
    const raw = (captionPresetMatch[1] ?? "").trim().toLowerCase();
    const presetMap: Record<string, string> = {
      "默认": "default", "纯色": "plain",
      "白色描边": "stroke-white", "黑色描边": "stroke-black",
      "霓虹": "neon", "阴影": "shadow", "横幅": "banner",
      "渐变": "gradient", "极简": "minimal",
      "粗体黄色": "bold-yellow", "电视风格": "tv-style",
    };
    return { kind: "set-caption-preset", preset: presetMap[raw] ?? raw };
  }

  const colorMatch = text.match(SET_COLOR_PATTERN);
  if (colorMatch) return { kind: "set-color", color: resolveColor(colorMatch[1] ?? "") };

  const durMatch = text.match(SET_DURATION_PATTERN);
  if (durMatch) {
    const seconds = Number(durMatch[1] ?? "0");
    if (Number.isFinite(seconds) && seconds > 0) return { kind: "set-duration", seconds };
  }

  const posMatch = text.match(SET_POSITION_PATTERN);
  if (posMatch) {
    const x = Number(posMatch[1] ?? "0");
    const y = Number(posMatch[2] ?? "0");
    if (Number.isFinite(x) && Number.isFinite(y)) return { kind: "set-position", x, y };
  }

  const seekMatch = text.match(SEEK_TO_PATTERN);
  if (seekMatch) {
    const seconds = Number(seekMatch[1] ?? "0");
    if (Number.isFinite(seconds) && seconds >= 0) return { kind: "seek-to", seconds };
  }

  const opacityMatch = text.match(SET_OPACITY_PATTERN);
  if (opacityMatch) {
    const value = Number(opacityMatch[1] ?? "0");
    if (Number.isFinite(value) && value >= 0 && value <= 100) return { kind: "set-opacity", value };
  }

  const scaleMatch = text.match(SET_SCALE_PATTERN);
  if (scaleMatch) {
    const value = Number(scaleMatch[1] ?? "0");
    if (Number.isFinite(value) && value > 0) return { kind: "set-scale", value };
  }

  const rotationMatch = text.match(SET_ROTATION_PATTERN);
  if (rotationMatch) {
    const degrees = Number(rotationMatch[1] ?? "0");
    if (Number.isFinite(degrees)) return { kind: "set-rotation", degrees };
  }

  const fontSizeMatch = text.match(SET_FONT_SIZE_PATTERN);
  if (fontSizeMatch) {
    const size = Number(fontSizeMatch[1] ?? "0");
    if (Number.isFinite(size) && size > 0) return { kind: "set-font-size", size };
  }

  const volumeMatch = text.match(SET_VOLUME_PATTERN);
  if (volumeMatch) {
    const value = Number(volumeMatch[1] ?? "0");
    if (Number.isFinite(value) && value >= 0 && value <= 100) return { kind: "set-volume", value };
  }

  const selectSceneMatch = text.match(SELECT_SCENE_PATTERN);
  if (selectSceneMatch) {
    const index = Number(selectSceneMatch[1] ?? "0");
    if (Number.isFinite(index) && index > 0) return { kind: "select-scene", index };
  }

  return { kind: "unknown", reason: "no pattern matched" };
}

// ── Help text for UI ─────────────────────────────────────────────────

/** 返回可用指令的分组帮助文本，用于 UI 展示。 */
export function getAICommandHelp(): { group: string; commands: string[] }[] {
  return [
    {
      group: "编辑操作",
      commands: ["分割", "删除选中", "改文字：你好", "时长改为3秒", "位置100,200"],
    },
    {
      group: "变换控制",
      commands: ["透明度50%", "缩放150%", "旋转45度", "字号24"],
    },
    {
      group: "样式设置",
      commands: ["颜色红色", "颜色#FF0000", "字幕样式霓虹", "字幕改为新文案"],
    },
    {
      group: "播放与导航",
      commands: ["播放", "暂停", "跳到5秒", "下一个场景", "选择场景2", "放大", "缩小"],
    },
    {
      group: "历史与导出",
      commands: ["撤销", "重做", "导出", "渲染"],
    },
  ];
}

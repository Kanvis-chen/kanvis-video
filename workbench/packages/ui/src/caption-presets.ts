// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
// 字幕样式预设库 — 参考剪映常用字幕样式

import type { CaptionPresetName, CaptionStyle } from "@visualhyper/core";

export type CaptionPresetDef = {
  id: CaptionPresetName;
  name: string;
  description: string;
  preview: { background: string; text: string };
  style: CaptionStyle;
};

/** 默认字幕样式（项目缺省） */
export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontSize: 2.1,
  fontWeight: 650,
  color: "#ffffff",
  backgroundType: "blur",
  backgroundColor: "rgba(4,6,8,0.74)",
  backgroundRadius: 8,
  backgroundOpacity: 0.74,
  textAlign: "center",
  position: "bottom",
  positionOffset: 10,
  animationIn: "fade",
  animationOut: "fade",
};

/** 字幕样式预设列表 — 参考剪映的字幕样式选择 */
export const CAPTION_PRESETS: CaptionPresetDef[] = [
  {
    id: "default",
    name: "默认",
    description: "毛玻璃半透明底条，白色粗体居中",
    preview: { background: "#1a1a1a", text: "#ffffff" },
    style: DEFAULT_CAPTION_STYLE,
  },
  {
    id: "plain",
    name: "纯文字",
    description: "无背景无描边，纯白文字",
    preview: { background: "#000000", text: "#ffffff" },
    style: {
      fontSize: 2.1,
      fontWeight: 600,
      color: "#ffffff",
      backgroundType: "none",
      textAlign: "center",
      position: "bottom",
      positionOffset: 10,
      animationIn: "fade",
      animationOut: "fade",
    },
  },
  {
    id: "stroke-white",
    name: "白描边",
    description: "白色文字 + 黑色描边，无背景",
    preview: { background: "#000000", text: "#ffffff" },
    style: {
      fontSize: 2.2,
      fontWeight: 700,
      color: "#ffffff",
      strokeColor: "#000000",
      strokeWidth: 2,
      backgroundType: "none",
      textAlign: "center",
      position: "bottom",
      positionOffset: 10,
      animationIn: "slide-up",
      animationOut: "fade",
    },
  },
  {
    id: "stroke-black",
    name: "黑描边",
    description: "黄色文字 + 黑色描边，醒目大胆",
    preview: { background: "#000000", text: "#ffd633" },
    style: {
      fontSize: 2.2,
      fontWeight: 800,
      color: "#ffd633",
      strokeColor: "#000000",
      strokeWidth: 2.5,
      backgroundType: "none",
      textAlign: "center",
      position: "bottom",
      positionOffset: 10,
      animationIn: "slide-up",
      animationOut: "slide-down",
    },
  },
  {
    id: "neon",
    name: "霓虹",
    description: "青色霓虹发光效果",
    preview: { background: "#0a0a1a", text: "#00ffff" },
    style: {
      fontSize: 2.2,
      fontWeight: 700,
      color: "#00ffff",
      shadowColor: "#00ffff",
      shadowBlur: 12,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      backgroundType: "none",
      textAlign: "center",
      position: "bottom",
      positionOffset: 10,
      animationIn: "zoom-in",
      animationOut: "zoom-out",
    },
  },
  {
    id: "shadow",
    name: "投影",
    description: "白色文字 + 柔和投影，无背景",
    preview: { background: "#000000", text: "#ffffff" },
    style: {
      fontSize: 2.1,
      fontWeight: 650,
      color: "#ffffff",
      shadowColor: "rgba(0,0,0,0.85)",
      shadowBlur: 6,
      shadowOffsetX: 2,
      shadowOffsetY: 2,
      backgroundType: "none",
      textAlign: "center",
      position: "bottom",
      positionOffset: 10,
      animationIn: "fade",
      animationOut: "fade",
    },
  },
  {
    id: "banner",
    name: "字幕条",
    description: "实色背景条，全宽白色文字",
    preview: { background: "#000000", text: "#ffffff" },
    style: {
      fontSize: 2.1,
      fontWeight: 700,
      color: "#ffffff",
      backgroundType: "solid",
      backgroundColor: "rgba(0,0,0,0.9)",
      backgroundRadius: 0,
      backgroundOpacity: 0.9,
      textAlign: "center",
      position: "bottom",
      positionOffset: 0,
      animationIn: "slide-up",
      animationOut: "slide-down",
    },
  },
  {
    id: "gradient",
    name: "渐变背景",
    description: "紫黑渐变背景条",
    preview: { background: "linear-gradient(90deg,#4a148c,#1a1a1a)", text: "#ffffff" },
    style: {
      fontSize: 2.1,
      fontWeight: 700,
      color: "#ffffff",
      backgroundType: "gradient",
      backgroundColor: "rgba(74,20,140,0.85)",
      backgroundColorEnd: "rgba(26,26,26,0.85)",
      backgroundRadius: 6,
      backgroundOpacity: 0.85,
      textAlign: "center",
      position: "bottom",
      positionOffset: 8,
      animationIn: "slide-up",
      animationOut: "fade",
    },
  },
  {
    id: "minimal",
    name: "极简",
    description: "细体白字，无装饰",
    preview: { background: "#000000", text: "#ffffff" },
    style: {
      fontSize: 1.9,
      fontWeight: 400,
      color: "#ffffff",
      backgroundType: "none",
      textAlign: "center",
      position: "bottom",
      positionOffset: 12,
      animationIn: "fade",
      animationOut: "fade",
    },
  },
  {
    id: "bold-yellow",
    name: "黄底黑字",
    description: "黄色背景条 + 黑色粗体文字",
    preview: { background: "#ffd633", text: "#000000" },
    style: {
      fontSize: 2.1,
      fontWeight: 800,
      color: "#000000",
      backgroundType: "solid",
      backgroundColor: "rgba(255,214,51,0.95)",
      backgroundRadius: 4,
      backgroundOpacity: 0.95,
      textAlign: "center",
      position: "bottom",
      positionOffset: 8,
      animationIn: "slide-up",
      animationOut: "slide-down",
    },
  },
  {
    id: "tv-style",
    name: "电视字幕",
    description: "黑底白字，专业电视风格",
    preview: { background: "#000000", text: "#ffffff" },
    style: {
      fontSize: 2.0,
      fontWeight: 500,
      color: "#ffffff",
      backgroundType: "solid",
      backgroundColor: "rgba(0,0,0,0.92)",
      backgroundRadius: 2,
      backgroundOpacity: 0.92,
      textAlign: "center",
      position: "bottom",
      positionOffset: 5,
      animationIn: "fade",
      animationOut: "fade",
    },
  },
];

/** 根据 preset 名获取预设样式 */
export function getPresetStyle(preset: CaptionPresetName): CaptionStyle {
  return CAPTION_PRESETS.find((item) => item.id === preset)?.style ?? DEFAULT_CAPTION_STYLE;
}

/** 将 CaptionStyle 转为 CSS 样式对象，用于预览渲染 */
export function captionStyleToCss(style: CaptionStyle | undefined): Record<string, string | number> {
  const resolved = style?.preset ? getPresetStyle(style.preset) : (style ?? DEFAULT_CAPTION_STYLE);
  // 合并 preset 基础 + 用户覆盖
  const s = style?.preset ? { ...getPresetStyle(style.preset), ...style } : (resolved as CaptionStyle);
  const css: Record<string, string | number> = {
    fontSize: `${s.fontSize ?? 2.1}cqh`,
    fontWeight: s.fontWeight ?? 650,
    color: s.color ?? "#ffffff",
    textAlign: s.textAlign ?? "center",
  };

  // 描边（用 -webkit-text-stroke 模拟）
  if (s.strokeWidth && s.strokeWidth > 0) {
    css["WebkitTextStroke"] = `${s.strokeWidth}px ${s.strokeColor ?? "#000000"}`;
  }

  // 阴影
  if (s.shadowBlur && s.shadowBlur > 0) {
    css.textShadow = `${s.shadowOffsetX ?? 0}px ${s.shadowOffsetY ?? 0}px ${s.shadowBlur}px ${s.shadowColor ?? "rgba(0,0,0,0.8)"}`;
  }

  // 背景
  const bgType = s.backgroundType ?? "blur";
  if (bgType === "none") {
    css.background = "transparent";
    css.backdropFilter = "none";
  } else if (bgType === "blur") {
    css.background = s.backgroundColor ?? "rgba(4,6,8,0.74)";
    css.backdropFilter = "blur(8px)";
  } else if (bgType === "solid") {
    css.background = s.backgroundColor ?? "rgba(0,0,0,0.85)";
  } else if (bgType === "gradient") {
    css.background = `linear-gradient(90deg, ${s.backgroundColor ?? "rgba(74,20,140,0.85)"}, ${s.backgroundColorEnd ?? "rgba(26,26,26,0.85)"})`;
  }

  // 圆角（用 padding 配合）
  if (s.backgroundRadius !== undefined) {
    css.borderRadius = `${s.backgroundRadius}px`;
  }

  // 位置
  const pos = s.position ?? "bottom";
  const offset = s.positionOffset ?? 10;
  if (pos === "top") {
    css.top = `${offset}%`;
    css.bottom = "auto";
  } else if (pos === "center") {
    css.top = `${50 + (offset - 10) / 2}%`;
    css.transform = "translateY(-50%)";
    css.bottom = "auto";
  } else {
    css.bottom = `${offset}%`;
    css.top = "auto";
  }

  return css;
}

/** 动画类名 */
export function captionAnimationClass(
  style: CaptionStyle | undefined,
  phase: "in" | "out",
): string {
  const anim = phase === "in" ? style?.animationIn : style?.animationOut;
  if (!anim || anim === "none") return "";
  return `caption-anim-${phase}-${anim}`;
}

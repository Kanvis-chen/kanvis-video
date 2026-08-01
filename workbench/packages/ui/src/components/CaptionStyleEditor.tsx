// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
// 字幕样式编辑器 — 参考剪映字幕样式面板

import { Palette, Type, Move, Sparkles, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";

import type { CaptionStyle, CaptionPresetName } from "@visualhyper/core";
import { CAPTION_PRESETS, DEFAULT_CAPTION_STYLE, getPresetStyle } from "../caption-presets";

type CaptionStyleEditorProps = {
  captionId: string;
  currentStyle: CaptionStyle | undefined;
  onApply: (captionId: string, style: CaptionStyle | null) => Promise<boolean> | void;
};

export function CaptionStyleEditor({ captionId, currentStyle, onApply }: CaptionStyleEditorProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const activePreset = currentStyle?.preset ?? "default";
  // 合并后的样式（preset 基础 + 用户覆盖）
  const merged = useMemo<CaptionStyle>(() => {
    if (currentStyle?.preset) return { ...getPresetStyle(currentStyle.preset), ...currentStyle };
    return currentStyle ?? DEFAULT_CAPTION_STYLE;
  }, [currentStyle]);

  function applyPreset(preset: CaptionPresetName) {
    void onApply(captionId, preset === "default" ? null : { preset });
  }

  function patchStyle(patch: Partial<CaptionStyle>) {
    // 保留 preset 标记，但覆盖具体字段
    const next: CaptionStyle = { ...currentStyle, ...patch };
    void onApply(captionId, next);
  }

  function resetStyle() {
    void onApply(captionId, null);
  }

  return (
    <div className="caption-style-editor">
      {/* 预设样式选择网格 */}
      <div className="caption-preset-section">
        <div className="caption-preset-header">
          <Sparkles size={12} />
          <span>样式预设</span>
          <small>{CAPTION_PRESETS.length} 款</small>
        </div>
        <div className="caption-preset-grid">
          {CAPTION_PRESETS.map((preset) => (
            <button
              className={`caption-preset-card ${activePreset === preset.id ? "active" : ""}`}
              key={preset.id}
              onClick={() => applyPreset(preset.id)}
              title={preset.description}
              type="button"
            >
              <div
                className="caption-preset-preview"
                style={{ background: preset.preview.background }}
              >
                <span style={{ color: preset.preview.text }}>字幕</span>
              </div>
              <span className="caption-preset-name">{preset.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* 高级参数 */}
      <details className="caption-advanced-panel" open={advancedOpen} onToggle={(e) => setAdvancedOpen((e.target as HTMLDetailsElement).open)}>
        <summary><Palette size={14} />高级参数</summary>

        {/* 字体组 */}
        <div className="caption-style-group">
          <div className="caption-style-group-title"><Type size={11} />字体</div>
          <div className="caption-style-row">
            <label>字号</label>
            <input
              max="5"
              min="0.5"
              onChange={(e) => patchStyle({ fontSize: parseFloat(e.target.value) })}
              step="0.1"
              type="range"
              value={merged.fontSize ?? 2.1}
            />
            <output>{(merged.fontSize ?? 2.1).toFixed(1)}</output>
          </div>
          <div className="caption-style-row">
            <label>字重</label>
            <select
              onChange={(e) => patchStyle({ fontWeight: parseInt(e.target.value, 10) })}
              value={merged.fontWeight ?? 650}
            >
              <option value={300}>细体 300</option>
              <option value={400}>常规 400</option>
              <option value={500}>中等 500</option>
              <option value={600}>半粗 600</option>
              <option value={650}>粗体 650</option>
              <option value={700}>加粗 700</option>
              <option value={800}>特粗 800</option>
              <option value={900}>超粗 900</option>
            </select>
          </div>
          <div className="caption-style-row">
            <label>颜色</label>
            <input
              onChange={(e) => patchStyle({ color: e.target.value })}
              type="color"
              value={normalizeColor(merged.color ?? "#ffffff")}
            />
            <output>{merged.color ?? "#ffffff"}</output>
          </div>
        </div>

        {/* 描边组 */}
        <div className="caption-style-group">
          <div className="caption-style-group-title">描边</div>
          <div className="caption-style-row">
            <label>宽度</label>
            <input
              max="10"
              min="0"
              onChange={(e) => patchStyle({ strokeWidth: parseFloat(e.target.value) })}
              step="0.5"
              type="range"
              value={merged.strokeWidth ?? 0}
            />
            <output>{(merged.strokeWidth ?? 0).toFixed(1)}</output>
          </div>
          {merged.strokeWidth && merged.strokeWidth > 0 ? (
            <div className="caption-style-row">
              <label>描边色</label>
              <input
                onChange={(e) => patchStyle({ strokeColor: e.target.value })}
                type="color"
                value={normalizeColor(merged.strokeColor ?? "#000000")}
              />
              <output>{merged.strokeColor ?? "#000000"}</output>
            </div>
          ) : null}
        </div>

        {/* 阴影组 */}
        <div className="caption-style-group">
          <div className="caption-style-group-title">投影</div>
          <div className="caption-style-row">
            <label>模糊</label>
            <input
              max="30"
              min="0"
              onChange={(e) => patchStyle({ shadowBlur: parseFloat(e.target.value) })}
              step="1"
              type="range"
              value={merged.shadowBlur ?? 0}
            />
            <output>{merged.shadowBlur ?? 0}</output>
          </div>
          {merged.shadowBlur && merged.shadowBlur > 0 ? (
            <>
              <div className="caption-style-row">
                <label>投影色</label>
                <input
                  onChange={(e) => patchStyle({ shadowColor: e.target.value })}
                  type="color"
                  value={normalizeColor(merged.shadowColor ?? "#000000")}
                />
              </div>
              <div className="caption-style-row">
                <label>X 偏移</label>
                <input
                  max="20"
                  min="-20"
                  onChange={(e) => patchStyle({ shadowOffsetX: parseFloat(e.target.value) })}
                  step="1"
                  type="range"
                  value={merged.shadowOffsetX ?? 0}
                />
                <output>{merged.shadowOffsetX ?? 0}</output>
              </div>
              <div className="caption-style-row">
                <label>Y 偏移</label>
                <input
                  max="20"
                  min="-20"
                  onChange={(e) => patchStyle({ shadowOffsetY: parseFloat(e.target.value) })}
                  step="1"
                  type="range"
                  value={merged.shadowOffsetY ?? 0}
                />
                <output>{merged.shadowOffsetY ?? 0}</output>
              </div>
            </>
          ) : null}
        </div>

        {/* 背景组 */}
        <div className="caption-style-group">
          <div className="caption-style-group-title">背景</div>
          <div className="caption-style-row">
            <label>类型</label>
            <select
              onChange={(e) => patchStyle({ backgroundType: e.target.value as CaptionStyle["backgroundType"] })}
              value={merged.backgroundType ?? "blur"}
            >
              <option value="none">无背景</option>
              <option value="blur">毛玻璃</option>
              <option value="solid">纯色</option>
              <option value="gradient">渐变</option>
            </select>
          </div>
          {merged.backgroundType && merged.backgroundType !== "none" ? (
            <>
              <div className="caption-style-row">
                <label>背景色</label>
                <input
                  onChange={(e) => patchStyle({ backgroundColor: e.target.value })}
                  type="color"
                  value={normalizeColor(merged.backgroundColor ?? "#000000")}
                />
              </div>
              <div className="caption-style-row">
                <label>圆角</label>
                <input
                  max="30"
                  min="0"
                  onChange={(e) => patchStyle({ backgroundRadius: parseFloat(e.target.value) })}
                  step="1"
                  type="range"
                  value={merged.backgroundRadius ?? 8}
                />
                <output>{merged.backgroundRadius ?? 8}</output>
              </div>
              <div className="caption-style-row">
                <label>透明度</label>
                <input
                  max="1"
                  min="0"
                  onChange={(e) => patchStyle({ backgroundOpacity: parseFloat(e.target.value) })}
                  step="0.05"
                  type="range"
                  value={merged.backgroundOpacity ?? 0.85}
                />
                <output>{((merged.backgroundOpacity ?? 0.85) * 100).toFixed(0)}%</output>
              </div>
            </>
          ) : null}
        </div>

        {/* 位置组 */}
        <div className="caption-style-group">
          <div className="caption-style-group-title"><Move size={11} />位置</div>
          <div className="caption-style-row">
            <label>对齐</label>
            <select
              onChange={(e) => patchStyle({ textAlign: e.target.value as CaptionStyle["textAlign"] })}
              value={merged.textAlign ?? "center"}
            >
              <option value="left">左对齐</option>
              <option value="center">居中</option>
              <option value="right">右对齐</option>
            </select>
          </div>
          <div className="caption-style-row">
            <label>位置</label>
            <select
              onChange={(e) => patchStyle({ position: e.target.value as CaptionStyle["position"] })}
              value={merged.position ?? "bottom"}
            >
              <option value="top">顶部</option>
              <option value="center">居中</option>
              <option value="bottom">底部</option>
            </select>
          </div>
          <div className="caption-style-row">
            <label>偏移</label>
            <input
              max="40"
              min="0"
              onChange={(e) => patchStyle({ positionOffset: parseFloat(e.target.value) })}
              step="1"
              type="range"
              value={merged.positionOffset ?? 10}
            />
            <output>{merged.positionOffset ?? 10}%</output>
          </div>
        </div>

        {/* 动画组 */}
        <div className="caption-style-group">
          <div className="caption-style-group-title"><Sparkles size={11} />动画</div>
          <div className="caption-style-row">
            <label>入场</label>
            <select
              onChange={(e) => patchStyle({ animationIn: e.target.value as CaptionStyle["animationIn"] })}
              value={merged.animationIn ?? "fade"}
            >
              <option value="none">无</option>
              <option value="fade">淡入</option>
              <option value="slide-up">上滑入</option>
              <option value="slide-down">下滑入</option>
              <option value="zoom-in">放大入</option>
              <option value="zoom-out">缩小入</option>
              <option value="typewriter">打字机</option>
            </select>
          </div>
          <div className="caption-style-row">
            <label>出场</label>
            <select
              onChange={(e) => patchStyle({ animationOut: e.target.value as CaptionStyle["animationOut"] })}
              value={merged.animationOut ?? "fade"}
            >
              <option value="none">无</option>
              <option value="fade">淡出</option>
              <option value="slide-up">上滑出</option>
              <option value="slide-down">下滑出</option>
              <option value="zoom-in">放大出</option>
              <option value="zoom-out">缩小出</option>
            </select>
          </div>
        </div>

        <button className="caption-style-reset" onClick={resetStyle} type="button">
          <RotateCcw size={11} />恢复默认样式
        </button>
      </details>
    </div>
  );
}

/** 把 rgba/hex 都规整成 #rrggbb 给 color input */
function normalizeColor(color: string): string {
  if (color.startsWith("#")) return color.slice(0, 7);
  // rgba → hex
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (match) {
    const r = parseInt(match[1] ?? "0", 10);
    const g = parseInt(match[2] ?? "0", 10);
    const b = parseInt(match[3] ?? "0", 10);
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  }
  return "#ffffff";
}

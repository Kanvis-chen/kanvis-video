// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

import { useEffect, useMemo, useRef, useState } from "react";

import type { AudioItem, EditableLayer, EditableLayerPatch, LayerEffects, LayerTransition, VisualArtifact } from "@visualhyper/core";

import { ArrowRightLeft, Layers, Move, Sparkles, Type, Volume2 } from "lucide-react";

import { hasTextDraftChanged, isTextEditCancelShortcut, isTextEditSaveShortcut } from "./text-editing";
import { CaptionStyleEditor } from "./CaptionStyleEditor";
import { useEditorStore } from "../store";

/** Inspector 可折叠分组 ID。 */
type SectionId = "transform" | "caption-style" | "text" | "transition" | "effects" | "audio" | "keyframes" | "layer";

/** 默认全部展开 —— 与剪映「属性直接可见」对齐。 */
const DEFAULT_OPEN: Record<SectionId, boolean> = {
  transform: true,
  "caption-style": true,
  text: true,
  transition: true,
  effects: true,
  audio: true,
  keyframes: true,
  layer: true,
};

const SECTION_STORAGE_KEY = "kanvis-inspector-sections";

function loadOpenSections(): Record<SectionId, boolean> {
  try {
    const raw = localStorage.getItem(SECTION_STORAGE_KEY);
    if (!raw) return DEFAULT_OPEN;
    return { ...DEFAULT_OPEN, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_OPEN;
  }
}

function saveOpenSections(state: Record<SectionId, boolean>) {
  try { localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
}

const TRANSITION_OPTIONS: Array<{ value: LayerTransition["type"]; label: string }> = [
  { value: "none", label: "无" },
  { value: "fade", label: "淡入淡出" },
  { value: "dissolve", label: "溶解" },
  { value: "push", label: "推入" },
  { value: "wipe", label: "擦除" },
];

/**
 * 把 artifact layer 解析到 project.audio 中的对应 AudioItem。
 * 关联顺序：layer.id === audio.id → layer.sourceLayerId === audio.id → layer.id 后缀匹配。
 */
function resolveAudioItem(layer: EditableLayer, audioItems: AudioItem[]): AudioItem | undefined {
  return audioItems.find((item) => item.id === layer.id)
    ?? audioItems.find((item) => item.id === layer.sourceLayerId)
    ?? audioItems.find((item) => layer.id.endsWith(`-${item.id}`));
}

export function ArtifactInspector({ artifact, layer, onDraft, onCommit }: {
  artifact: VisualArtifact;
  layer: EditableLayer | undefined;
  onDraft: (layerId: string, patch: EditableLayerPatch) => void;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<EditableLayer | undefined>(layer);
  const [textDraft, setTextDraft] = useState(layer?.text ?? "");
  const [textDirty, setTextDirty] = useState(false);
  const [savingText, setSavingText] = useState(false);
  const draftRef = useRef<EditableLayer | undefined>(layer);
  const textDraftRef = useRef(layer?.text ?? "");
  const originalTextRef = useRef(layer?.text ?? "");
  const textDirtyRef = useRef(false);
  const editingNumber = useRef(false);
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  // 音频控件：从 project store 读取 audio items 和 commit
  const project = useEditorStore((store) => store.project);
  const commitProject = useEditorStore((store) => store.commit);
  const audioItem = layer?.kind === "audio" ? resolveAudioItem(layer, project.audio) : undefined;

  // 折叠状态持久化：切换图层时不重置，与剪映一致。
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>(loadOpenSections);
  const toggleSection = (id: SectionId) => {
    setOpenSections((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveOpenSections(next);
      return next;
    });
  };
  const section = (id: SectionId, className: string, icon: React.ReactNode | undefined, title: string, hint: string | undefined, children: React.ReactNode) => {
    const isOpen = openSections[id];
    return (
      <div key={id} className={`artifact-inspector-section ${className} ${isOpen ? "open" : ""}`}>
        <button type="button" className="artifact-inspector-section-header" onClick={() => toggleSection(id)}>
          <span className="artifact-inspector-section-caret">▸</span>
          {icon}
          <span className="artifact-inspector-section-title">{title}</span>
          {hint ? <small>{hint}</small> : null}
        </button>
        {isOpen ? <div className="artifact-inspector-section-body">{children}</div> : null}
      </div>
    );
  };

  useEffect(() => {
    if (!editingNumber.current) {
      draftRef.current = layer;
      setDraft(layer);
    }
    if (!textDirtyRef.current) {
      const next = layer?.text ?? "";
      originalTextRef.current = next;
      textDraftRef.current = next;
      setTextDraft(next);
      setTextDirty(false);
    }
  }, [layer]);
  useEffect(() => () => {
    if (layer && textDirtyRef.current) onDraftRef.current(layer.id, { text: originalTextRef.current });
  }, [layer?.id]);

  if (!layer || !draft) return <div className="artifact-no-parameters"><strong>选择一个画面图层</strong><span>然后调整大小、位置和文案。</span></div>;
  const can = (property: EditableLayer["allowedEdits"][number]) => layer.allowedEdits.includes(property);
  const updateDraft = (next: EditableLayer) => { draftRef.current = next; setDraft(next); };
  const numberField = (label: string, property: "x" | "y" | "width" | "height" | "rotation" | "opacity", step = 1) => (
    <label className="artifact-layer-field"><span>{label}</span><input disabled={!can(property)} step={step} type="number" value={Number.isFinite(draft[property]) ? draft[property] : 0} onFocus={() => { editingNumber.current = true; }} onChange={(event) => { const v = Number(event.target.value); if (!Number.isFinite(v)) return; updateDraft({ ...draftRef.current!, [property]: v }); }} onBlur={() => { editingNumber.current = false; void onCommit(layer.id, { [property]: draftRef.current![property] }); }} /></label>
  );
  const parseBorderRadius = (value: string | undefined): number => {
    if (!value) return 0;
    const match = value.match(/^([\d.]+)/);
    return match ? Number(match[1]) : 0;
  };
  const borderRadiusValue = parseBorderRadius(draft.borderRadius);
  const cancelText = () => {
    const original = layer.text ?? originalTextRef.current;
    originalTextRef.current = original;
    textDraftRef.current = original;
    textDirtyRef.current = false;
    setTextDraft(original);
    setTextDirty(false);
    onDraft(layer.id, { text: original });
  };
  const saveText = async () => {
    if (!textDirty || savingText) return;
    const next = textDraftRef.current;
    setSavingText(true);
    const saved = await onCommit(layer.id, { text: next });
    setSavingText(false);
    if (!saved) return;
    originalTextRef.current = next;
    textDirtyRef.current = false;
    setTextDirty(false);
  };

  const supportsVisualControls = layer.kind === "text" || layer.kind === "shape" || layer.kind === "image" || layer.kind === "video" || layer.kind === "motion-graphic";
  const isCaptionLayer = layer.kind === "caption";
  // 找到当前播放头对应的字幕（字幕样式的编辑对象）
  const activeCaption = useMemo(() => {
    if (!isCaptionLayer) return undefined;
    const fps = artifact.canvas?.fps ?? 30;
    const timeMs = (layer.startFrame / fps) * 1000;
    return project.captions.find((c) => timeMs >= c.startMs && timeMs < c.endMs)
      ?? project.captions.find((c) => c.startMs >= timeMs)
      ?? project.captions[0];
  }, [isCaptionLayer, layer.startFrame, artifact.canvas?.fps, project.captions]);

  return <div className="artifact-layer-inspector">
    <div className="artifact-layer-title"><strong>{layer.name ?? layer.id}</strong><small>{layer.kind}</small></div>

    {/* 变换 (Transform) — 默认展开 */}
    {section("transform", "artifact-transform-panel", <Move size={14} />, "变换", "位置 / 尺寸 / 透明度",
      <>
        <div className="artifact-layer-grid">{numberField("X", "x")}{numberField("Y", "y")}{numberField("宽", "width")}{numberField("高", "height")}{numberField("旋转", "rotation", .1)}{numberField("透明度", "opacity", .05)}</div>
        {can("borderRadius") ? (
          <label className="artifact-layer-field"><span>圆角</span><input disabled={!can("borderRadius")} max={9999} min={0} step={1} type="number" value={borderRadiusValue} onFocus={() => { editingNumber.current = true; }} onChange={(event) => { const raw = Number(event.target.value); if (!Number.isFinite(raw)) return; const v = Math.max(0, Math.min(9999, Math.round(raw))); updateDraft({ ...draftRef.current!, borderRadius: v > 0 ? v + "px" : undefined }); }} onBlur={() => { editingNumber.current = false; void onCommit(layer.id, { borderRadius: draftRef.current!.borderRadius ?? null }); }} /></label>
        ) : null}
        {can("objectFit") && (layer.kind === "video" || layer.kind === "image") ? (
          <label className="artifact-layer-field"><span>填充方式</span><select disabled={!can("objectFit")} value={draft.objectFit ?? "cover"} onChange={(event) => { const v = event.target.value as "contain" | "cover" | "fill" | "none" | "scale-down"; updateDraft({ ...draftRef.current!, objectFit: v }); void onCommit(layer.id, { objectFit: v }); }}><option value="cover">覆盖</option><option value="contain">包含</option><option value="fill">拉伸</option><option value="none">原始</option><option value="scale-down">缩小</option></select></label>
        ) : null}
        <div className="artifact-layer-time"><span>开始 {(layer.startFrame / (artifact.canvas?.fps ?? 30)).toFixed(2)}s</span><span>持续 {(layer.durationFrames / (artifact.canvas?.fps ?? 30)).toFixed(2)}s</span></div>
      </>
    )}

    {/* 字幕样式 (Caption Style) — 仅字幕图层显示 */}
    {isCaptionLayer && activeCaption ? section("caption-style", "artifact-caption-style-panel", <Sparkles size={14} />, "字幕样式", activeCaption.style?.preset ?? "默认",
      <CaptionStyleEditor
        captionId={activeCaption.id}
        currentStyle={activeCaption.style}
        onApply={(captionId, style) => void commitProject(
          [{ type: "caption.updateStyle", captionId, style }],
          style ? "更新字幕样式" : "重置字幕样式",
        )}
      />
    ) : null}

    {/* 文字 (Text) — 始终展开，与剪映一致 */}
    {can("text") ? section("text", "artifact-text-panel", <Type size={14} />, "文字", textDirty ? "未保存" : "已保存",
      <div className={`artifact-layer-text ${textDirty ? "dirty" : ""}`}>
        <textarea
          aria-label={`${layer.name ?? layer.id}文案`}
          disabled={savingText}
          value={textDraft}
          onChange={(event) => { const next = event.target.value; const dirty = hasTextDraftChanged(layer.text, next); textDraftRef.current = next; setTextDraft(next); textDirtyRef.current = dirty; setTextDirty(dirty); onDraft(layer.id, { text: next }); }}
          onKeyDown={(event) => {
            const key = { key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, isComposing: event.nativeEvent.isComposing };
            if (isTextEditCancelShortcut(key)) { event.preventDefault(); cancelText(); }
            else if (isTextEditSaveShortcut(key)) { event.preventDefault(); void saveText(); }
          }}
        />
        <small>输入时画面会立即预览；也可在画布上双击文字图层修改。</small>
        <div className="artifact-layer-text-actions"><button disabled={!textDirty || savingText} onClick={cancelText} type="button">取消</button><button className="primary" disabled={!textDirty || savingText} onClick={() => void saveText()} type="button">{savingText ? "保存中…" : "保存文案"}</button></div>
      </div>
    ) : null}

    {/* 转场 (Transition) */}
    {supportsVisualControls ? (
      <TransitionControls layer={layer} onCommit={onCommit} section={section} />
    ) : null}

    {/* 视觉特效 (Effects) */}
    {supportsVisualControls ? (
      <EffectsControls layer={layer} onCommit={onCommit} section={section} />
    ) : null}

    {/* 音频 (Audio) */}
    {layer.kind === "audio" && audioItem ? section("audio", "artifact-audio-panel", <Volume2 size={14} />, "音频", "音量 / 淡入淡出",
      <AudioControls audioItem={audioItem} onCommit={(patch) => { void commitProject([{ type: "audio.update", audioId: audioItem.id, ...patch }], "调整音频"); }} />
    ) : null}

    {(layer.kind === "text" || layer.kind === "shape" || layer.kind === "image") ? section("keyframes", "artifact-keyframe-panel", undefined, "关键帧动画", "HyperFrames KF",
      <div className="artifact-keyframe-placeholder">
        <p>该图层支持 HyperFrames 关键帧动画。当前图层的关键帧由引擎时间轴自动管理。</p>
        <p className="artifact-keyframe-hint">在 HyperFrames composition 中可通过 GSAP timeline 定义入场、出场和循环动画。Kanvis 工作台会在后续版本提供可视化关键帧编辑器。</p>
      </div>
    ) : null}

    {/* 图层 (Layer) — 始终显示在底部 */}
    {section("layer", "artifact-layer-panel", <Layers size={14} />, "图层", "显示 / 锁定",
      <>
        <label className="artifact-layer-toggle"><input checked={draft.visible} disabled={!can("visible")} type="checkbox" onChange={(event) => { const visible = event.target.checked; updateDraft({ ...draftRef.current!, visible }); void onCommit(layer.id, { visible }); }} /><span>显示图层</span></label>
        <label className="artifact-layer-toggle"><input checked={draft.locked} disabled={!can("locked")} type="checkbox" onChange={(event) => { const locked = event.target.checked; updateDraft({ ...draftRef.current!, locked }); void onCommit(layer.id, { locked }); }} /><span>锁定图层</span></label>
      </>
    )}
  </div>;
}

function TransitionControls({ layer, onCommit, section }: {
  layer: EditableLayer;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
  section: (id: SectionId, className: string, icon: React.ReactNode | undefined, title: string, hint: string | undefined, children: React.ReactNode) => React.ReactNode;
}) {
  const [inType, setInType] = useState<LayerTransition["type"]>(layer.transitionIn?.type ?? "none");
  const [inDuration, setInDuration] = useState(layer.transitionIn?.durationMs ?? 400);
  const [outType, setOutType] = useState<LayerTransition["type"]>(layer.transitionOut?.type ?? "none");
  const [outDuration, setOutDuration] = useState(layer.transitionOut?.durationMs ?? 400);
  useEffect(() => {
    setInType(layer.transitionIn?.type ?? "none");
    setInDuration(layer.transitionIn?.durationMs ?? 400);
    setOutType(layer.transitionOut?.type ?? "none");
    setOutDuration(layer.transitionOut?.durationMs ?? 400);
  }, [layer]);
  const commitIn = (type: LayerTransition["type"], durationMs: number) => {
    setInType(type); setInDuration(durationMs);
    void onCommit(layer.id, { transitionIn: type === "none" ? null : { type, durationMs } });
  };
  const commitOut = (type: LayerTransition["type"], durationMs: number) => {
    setOutType(type); setOutDuration(durationMs);
    void onCommit(layer.id, { transitionOut: type === "none" ? null : { type, durationMs } });
  };
  return section("transition", "artifact-transition-panel", <ArrowRightLeft size={14} />, "转场", "入场 / 出场",
    <div className="artifact-transition-controls">
      <div className="artifact-transition-row">
        <span>入场</span>
        <select value={inType} onChange={(event) => commitIn(event.target.value as LayerTransition["type"], inDuration)}>
          {TRANSITION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        {inType !== "none" ? (
          <>
            <input type="number" min={0} max={10000} step={50} value={inDuration} onChange={(event) => setInDuration(Number(event.target.value))} onBlur={() => commitIn(inType, inDuration)} />
            <small>ms</small>
          </>
        ) : null}
      </div>
      <div className="artifact-transition-row">
        <span>出场</span>
        <select value={outType} onChange={(event) => commitOut(event.target.value as LayerTransition["type"], outDuration)}>
          {TRANSITION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        {outType !== "none" ? (
          <>
            <input type="number" min={0} max={10000} step={50} value={outDuration} onChange={(event) => setOutDuration(Number(event.target.value))} onBlur={() => commitOut(outType, outDuration)} />
            <small>ms</small>
          </>
        ) : null}
      </div>
      <small className="artifact-transition-hint">fade/dissolve 在预览中实时生效；push/wipe 需渲染时由 HyperFrames 时间轴实现。</small>
    </div>
  );
}

function EffectsControls({ layer, onCommit, section }: {
  layer: EditableLayer;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
  section: (id: SectionId, className: string, icon: React.ReactNode | undefined, title: string, hint: string | undefined, children: React.ReactNode) => React.ReactNode;
}) {
  const initial: LayerEffects = layer.effects ?? {};
  const [blur, setBlur] = useState(initial.blur ?? 0);
  const [brightness, setBrightness] = useState(initial.brightness ?? 1);
  const [contrast, setContrast] = useState(initial.contrast ?? 1);
  const [saturation, setSaturation] = useState(initial.saturation ?? 1);
  const [hue, setHue] = useState(initial.hue ?? 0);
  const [sepia, setSepia] = useState(initial.sepia ?? 0);
  const [grayscale, setGrayscale] = useState(initial.grayscale ?? 0);
  const blurRef = useRef(blur);
  const brightnessRef = useRef(brightness);
  const contrastRef = useRef(contrast);
  const saturationRef = useRef(saturation);
  const hueRef = useRef(hue);
  const sepiaRef = useRef(sepia);
  const grayscaleRef = useRef(grayscale);
  blurRef.current = blur;
  brightnessRef.current = brightness;
  contrastRef.current = contrast;
  saturationRef.current = saturation;
  hueRef.current = hue;
  sepiaRef.current = sepia;
  grayscaleRef.current = grayscale;
  useEffect(() => {
    const e = layer.effects ?? {};
    setBlur(e.blur ?? 0);
    setBrightness(e.brightness ?? 1);
    setContrast(e.contrast ?? 1);
    setSaturation(e.saturation ?? 1);
    setHue(e.hue ?? 0);
    setSepia(e.sepia ?? 0);
    setGrayscale(e.grayscale ?? 0);
  }, [layer]);
  const hasAnyEffect = layer.effects !== undefined;
  const commitEffects = () => {
    const effects: LayerEffects = {};
    if (blurRef.current > 0) effects.blur = blurRef.current;
    if (brightnessRef.current !== 1) effects.brightness = brightnessRef.current;
    if (contrastRef.current !== 1) effects.contrast = contrastRef.current;
    if (saturationRef.current !== 1) effects.saturation = saturationRef.current;
    if (hueRef.current > 0) effects.hue = hueRef.current;
    if (sepiaRef.current > 0) effects.sepia = sepiaRef.current;
    if (grayscaleRef.current > 0) effects.grayscale = grayscaleRef.current;
    void onCommit(layer.id, Object.keys(effects).length === 0 ? { effects: null } : { effects });
  };
  const resetAll = () => {
    setBlur(0); setBrightness(1); setContrast(1); setSaturation(1); setHue(0); setSepia(0); setGrayscale(0);
    void onCommit(layer.id, { effects: null });
  };
  return section("effects", "artifact-effects-panel", <Sparkles size={14} />, "视觉特效", "CSS filter",
    <div className="artifact-effects-controls">
      <div className="artifact-effect-row">
        <span>模糊</span>
        <input type="range" min={0} max={20} step={0.5} value={blur} onChange={(event) => setBlur(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{blur.toFixed(1)}px</output>
      </div>
      <div className="artifact-effect-row">
        <span>亮度</span>
        <input type="range" min={0} max={2} step={0.05} value={brightness} onChange={(event) => setBrightness(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(brightness * 100)}%</output>
      </div>
      <div className="artifact-effect-row">
        <span>对比度</span>
        <input type="range" min={0} max={2} step={0.05} value={contrast} onChange={(event) => setContrast(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(contrast * 100)}%</output>
      </div>
      <div className="artifact-effect-row">
        <span>饱和度</span>
        <input type="range" min={0} max={2} step={0.05} value={saturation} onChange={(event) => setSaturation(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(saturation * 100)}%</output>
      </div>
      <div className="artifact-effect-row">
        <span>色相</span>
        <input type="range" min={0} max={360} step={5} value={hue} onChange={(event) => setHue(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{hue}°</output>
      </div>
      <div className="artifact-effect-row">
        <span>褐色</span>
        <input type="range" min={0} max={1} step={0.05} value={sepia} onChange={(event) => setSepia(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(sepia * 100)}%</output>
      </div>
      <div className="artifact-effect-row">
        <span>灰度</span>
        <input type="range" min={0} max={1} step={0.05} value={grayscale} onChange={(event) => setGrayscale(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(grayscale * 100)}%</output>
      </div>
      <button type="button" className="artifact-effect-reset" onClick={resetAll}>重置全部</button>
    </div>
  );
}

function AudioControls({ audioItem, onCommit }: {
  audioItem: AudioItem;
  onCommit: (patch: { volume?: number; fadeInMs?: number; fadeOutMs?: number; speed?: number }) => void;
}) {
  const [volume, setVolume] = useState(audioItem.volume);
  const [fadeIn, setFadeIn] = useState(audioItem.fadeInMs ?? 0);
  const [fadeOut, setFadeOut] = useState(audioItem.fadeOutMs ?? 0);
  const [speed, setSpeed] = useState(audioItem.speed ?? 1);
  const volumeRef = useRef(volume);
  const fadeInRef = useRef(fadeIn);
  const fadeOutRef = useRef(fadeOut);
  const speedRef = useRef(speed);
  volumeRef.current = volume;
  fadeInRef.current = fadeIn;
  fadeOutRef.current = fadeOut;
  speedRef.current = speed;
  useEffect(() => {
    setVolume(audioItem.volume);
    setFadeIn(audioItem.fadeInMs ?? 0);
    setFadeOut(audioItem.fadeOutMs ?? 0);
    setSpeed(audioItem.speed ?? 1);
  }, [audioItem]);
  const commitFadeIn = () => { onCommit({ fadeInMs: fadeInRef.current }); };
  const commitFadeOut = () => { onCommit({ fadeOutMs: fadeOutRef.current }); };
  return (
    <div className="artifact-audio-controls">
      <div className="artifact-audio-row">
        <span>变速</span>
        <input type="range" min={0.25} max={4} step={0.05} value={speed} onChange={(event) => { const next = Number(event.target.value); setSpeed(next); }} onPointerUp={() => onCommit({ speed: speedRef.current }) } />
        <output>{speed.toFixed(2)}x</output>
      </div>
      <div className="artifact-audio-row">
        <span>音量</span>
        <input type="range" min={0} max={2} step={0.05} value={volume} onChange={(event) => { const next = Number(event.target.value); setVolume(next); }} onPointerUp={() => onCommit({ volume: volumeRef.current }) } />
        <output>{Math.round(volume * 100)}%</output>
      </div>
      <div className="artifact-audio-row">
        <span>淡入</span>
        <input type="number" min={0} max={60000} step={100} value={fadeIn} onChange={(event) => setFadeIn(Number(event.target.value))} onBlur={commitFadeIn} />
        <small>ms</small>
      </div>
      <div className="artifact-audio-row">
        <span>淡出</span>
        <input type="number" min={0} max={60000} step={100} value={fadeOut} onChange={(event) => setFadeOut(Number(event.target.value))} onBlur={commitFadeOut} />
        <small>ms</small>
      </div>
    </div>
  );
}

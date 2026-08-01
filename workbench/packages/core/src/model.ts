export const projectStatuses = [
  "planned",
  "imported",
  "cover-approved",
  "script-approved",
  "generating",
  "first-cut",
  "validated",
  "exported",
] as const;

export type ProjectStatus = (typeof projectStatuses)[number];

export type ProjectSource = {
  kind: "placeholder" | "url" | "text" | "markdown";
  title: string;
  author?: string | undefined;
  sourceUrl?: string | undefined;
  importedAt?: string | undefined;
};

export type VideoSettings = {
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  style: "knowledge-card" | "editorial" | "short-video";
};

export type ApprovalState = {
  coverApprovedAt: string | null;
  scriptApprovedAt: string | null;
};

export type Asset = {
  id: string;
  kind: "image" | "video" | "audio";
  name: string;
  relativePath: string;
  mimeType: string;
  durationMs?: number | undefined;
};

export type Transform = {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  rotation: number;
  opacity: number;
};

export type TextStyle = {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  textAlign: "left" | "center" | "right";
};

type ElementBase = Transform & {
  id: string;
  name: string;
};

export type TextElement = ElementBase & {
  type: "text";
  text: string;
  style: TextStyle;
};

export type ImageElement = ElementBase & {
  type: "image";
  assetId: string;
  fit: "cover" | "contain";
};

export type ShapeElement = ElementBase & {
  type: "shape";
  shape: "rectangle" | "circle";
  fill: string;
  radius: number;
};

export type VisualElement = TextElement | ImageElement | ShapeElement;

export type Scene = {
  id: string;
  name: string;
  durationMs: number;
  color: string;
  elements: VisualElement[];
};

export type Caption = {
  id: string;
  sceneId: string;
  startMs: number;
  endMs: number;
  text: string;
  /** 字幕样式（可选，缺省时使用项目默认样式） */
  style?: CaptionStyle | undefined;
};

/** 字幕样式 — 参考剪映字幕样式系统 */
export type CaptionStyle = {
  /** 预设名（优先级最高，覆盖其他字段） */
  preset?: CaptionPresetName | undefined;
  /** 字体族 */
  fontFamily?: string | undefined;
  /** 字号（相对画布高度的百分比，如 2.1 表示 2.1cqh） */
  fontSize?: number | undefined;
  /** 字重 100-900 */
  fontWeight?: number | undefined;
  /** 字体颜色（CSS 颜色值） */
  color?: string | undefined;
  /** 描边颜色 */
  strokeColor?: string | undefined;
  /** 描边宽度（px，0 表示无描边） */
  strokeWidth?: number | undefined;
  /** 阴影颜色 */
  shadowColor?: string | undefined;
  /** 阴影模糊半径（px，0 表示无阴影） */
  shadowBlur?: number | undefined;
  /** 阴影 X 偏移 */
  shadowOffsetX?: number | undefined;
  /** 阴影 Y 偏移 */
  shadowOffsetY?: number | undefined;
  /** 背景类型 */
  backgroundType?: "none" | "solid" | "blur" | "gradient" | undefined;
  /** 背景颜色（solid/gradient 用） */
  backgroundColor?: string | undefined;
  /** 背景渐变结束颜色（gradient 用） */
  backgroundColorEnd?: string | undefined;
  /** 背景圆角（px） */
  backgroundRadius?: number | undefined;
  /** 背景透明度 0-1 */
  backgroundOpacity?: number | undefined;
  /** 对齐方式 */
  textAlign?: "left" | "center" | "right" | undefined;
  /** 位置（相对画布） */
  position?: "top" | "center" | "bottom" | undefined;
  /** 位置偏移（百分比，正数向下） */
  positionOffset?: number | undefined;
  /** 入场动画 */
  animationIn?: CaptionAnimation | undefined;
  /** 出场动画 */
  animationOut?: CaptionAnimation | undefined;
};

/** 字幕预设名 — 参考剪映常用字幕样式 */
export type CaptionPresetName =
  | "default"
  | "plain"
  | "stroke-white"
  | "stroke-black"
  | "neon"
  | "shadow"
  | "banner"
  | "gradient"
  | "minimal"
  | "bold-yellow"
  | "tv-style";

/** 字幕动画类型 */
export type CaptionAnimation =
  | "none"
  | "fade"
  | "slide-up"
  | "slide-down"
  | "slide-left"
  | "slide-right"
  | "zoom-in"
  | "zoom-out"
  | "typewriter";

export type AudioItem = {
  id: string;
  assetId: string | null;
  startMs: number;
  durationMs: number;
  volume: number;
  fadeInMs?: number | undefined;
  fadeOutMs?: number | undefined;
  speed?: number | undefined;
};

export type Track = {
  id: string;
  kind: "scene" | "caption" | "audio";
  name: string;
  itemIds: string[];
  locked: boolean;
  muted: boolean;
};

export type Job = {
  id: string;
  type: "probe" | "render" | "digital-human";
  status: "queued" | "running" | "waiting-user" | "succeeded" | "failed" | "canceled" | "interrupted";
  progress: number;
  message: string;
  artifactId?: string | undefined;
  outputFile?: string | undefined;
  startedAt?: string | undefined;
  finishedAt?: string | undefined;
  error?: { code: string; message: string; recovery?: string | undefined } | undefined;
};

export type TransformPatch = {
  x?: number | undefined;
  y?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  scale?: number | undefined;
  rotation?: number | undefined;
  opacity?: number | undefined;
};

export type ProjectOperation =
  | { type: "scene.move"; sceneId: string; toIndex: number }
  | { type: "scene.setDuration"; sceneId: string; durationMs: number }
  | { type: "element.updateTransform"; elementId: string; patch: TransformPatch }
  | { type: "text.update"; elementId: string; text: string }
  | { type: "caption.update"; captionId: string; text: string }
  | { type: "caption.updateTiming"; captionId: string; startMs: number; endMs: number }
  | { type: "caption.split"; captionId: string; rightCaptionId: string; splitMs: number }
  | { type: "caption.merge"; captionId: string; rightCaptionId: string }
  | { type: "caption.delete"; captionId: string }
  | { type: "caption.updateStyle"; captionId: string; style: CaptionStyle | null }
  | { type: "caption.restore"; captionId: string; caption: Caption; index: number }
  | { type: "asset.replace"; elementId: string; assetId: string }
  | { type: "audio.update"; audioId: string; volume?: number | undefined; fadeInMs?: number | undefined; fadeOutMs?: number | undefined; speed?: number | undefined }
  | { type: "project.setStatus"; status: ProjectStatus };

export type HistoryEntry = {
  id: string;
  label: string;
  revision: number;
  createdAt: string;
  operations: ProjectOperation[];
  inverseOperations: ProjectOperation[];
};

export type VisualHyperProject = {
  schemaVersion: "0.1";
  projectId: string;
  revision: number;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  metadata: {
    title: string;
    description: string;
  };
  source: ProjectSource;
  settings: VideoSettings;
  approvals: ApprovalState;
  assets: Asset[];
  scenes: Scene[];
  tracks: Track[];
  captions: Caption[];
  audio: AudioItem[];
  jobs: Job[];
  history: HistoryEntry[];
  redoStack: HistoryEntry[];
};

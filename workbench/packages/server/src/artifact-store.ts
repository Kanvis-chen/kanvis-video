// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  deleteArtifactLayer,
  redoArtifactEdit,
  RevisionConflictError,
  splitArtifactLayer,
  undoArtifactEdit,
  updateArtifactLayer,
  updateArtifactParameter,
  visualArtifactSchema,
  visualHyperProjectSchema,
  type EditableLayer,
  type EditableLayerPatch,
  type EditableParameterValue,
  type VisualArtifact,
  type VisualHyperProject,
} from "@visualhyper/core";
import { patchHyperFramesCardTimingHtml, writeLayoutOverrides } from "@visualhyper/hyperframes-adapter";

import { assertPathInside } from "./paths.js";

const MAX_ARTIFACT_BYTES = 1024 * 1024;
export const DEFAULT_ARTIFACT_FILE = "visualhyper.artifact.json";

const EFFECT_KINDS = new Set<EditableLayer["kind"]>(["motion-graphic", "shape", "text", "caption"]);
const MEDIA_KINDS = new Set<EditableLayer["kind"]>(["video", "audio", "image"]);
const BASE_EDITABLE_PROPS: EditableLayer["allowedEdits"] = ["startFrame", "durationFrames", "x", "y", "width", "height", "rotation", "opacity", "visible", "locked"];
const TIMING_EDITABLE_PROPS: EditableLayer["allowedEdits"] = ["startFrame", "durationFrames"];
const TEXT_EDITABLE_PROPS: EditableLayer["allowedEdits"] = ["text"];

/**
 * 从 project 数据生成时间线图层（fallback），确保每次打开都有时间线。
 * - scenes → motion-graphic 图层
 * - assets (video/audio) → video/audio 图层
 */
function synthesizeLayersFromProject(artifact: VisualArtifact, project: VisualHyperProject): VisualArtifact {
  if (artifact.editableLayers.length > 0) return artifact;
  const fps = artifact.canvas?.fps ?? project.settings.fps ?? 30;
  const width = artifact.canvas?.width ?? project.settings.width ?? 1920;
  const height = artifact.canvas?.height ?? project.settings.height ?? 1080;
  const sceneTotalFrames = project.scenes.reduce((total, scene) => total + (scene.durationMs ? Math.round(scene.durationMs * fps / 1000) : 0), 0);
  const mediaMaxFrames = project.assets
    .filter((asset) => asset.kind === "video" || asset.kind === "audio")
    .reduce((max, asset) => {
      if (!asset.durationMs) return max;
      return Math.max(max, Math.round(asset.durationMs * fps / 1000));
    }, 0);
  const settingsFrames = project.settings.durationMs ? Math.round(project.settings.durationMs * fps / 1000) : 0;
  // canvas 总帧数：取场景总和 / 媒体最大 / 设置时长 三者的最大值，避免任意图层超出 canvas
  const totalDurationFrames = Math.max(sceneTotalFrames, mediaMaxFrames, settingsFrames);

  const layers: EditableLayer[] = [];
  // 从 scenes 生成动画卡图层
  for (const scene of project.scenes) {
    const startFrame = layers.length > 0 ? layers[layers.length - 1]!.startFrame + layers[layers.length - 1]!.durationFrames : 0;
    const sceneDurationFrames = scene.durationMs ? Math.round(scene.durationMs * fps / 1000) : Math.round(totalDurationFrames / Math.max(1, project.scenes.length));
    layers.push({
      id: `layer-${scene.id}`,
      name: scene.name ?? scene.id,
      kind: "motion-graphic",
      startFrame,
      durationFrames: sceneDurationFrames,
      x: 60,
      y: 200,
      width: Math.round(width * 0.5),
      height: Math.round(height * 0.35),
      rotation: 0,
      opacity: 1,
      visible: true,
      deleted: false,
      locked: false,
      transitionIn: { type: "fade", durationMs: 400 },
      transitionOut: { type: "fade", durationMs: 400 },
      allowedEdits: [...BASE_EDITABLE_PROPS],
    });
  }
  // 从 assets 生成视频/音频图层
  for (const asset of project.assets) {
    if (asset.kind !== "video" && asset.kind !== "audio") continue;
    const assetDurationFrames = asset.durationMs
      ? Math.min(Math.round(asset.durationMs * fps / 1000), totalDurationFrames)
      : totalDurationFrames;
    layers.push({
      id: `layer-${asset.id}`,
      name: asset.name,
      kind: asset.kind as "video" | "audio",
      startFrame: 0,
      durationFrames: assetDurationFrames,
      x: asset.kind === "video" ? Math.round(width * 0.6) : 0,
      y: asset.kind === "video" ? Math.round(height * 0.55) : 0,
      width: asset.kind === "video" ? Math.round(width * 0.35) : width,
      height: asset.kind === "video" ? Math.round(height * 0.4) : 100,
      rotation: 0,
      opacity: 1,
      visible: true,
      deleted: false,
      locked: false,
      allowedEdits: [...TIMING_EDITABLE_PROPS, "x", "y", "width", "height", "opacity", "visible", "locked"],
    });
  }

  return {
    ...artifact,
    canvas: artifact.canvas ?? { width, height, fps, durationFrames: totalDurationFrames },
    editableLayers: layers,
  };
}

function ensureLayerEditability(artifact: VisualArtifact): VisualArtifact {
  let changed = false;
  const layers = artifact.editableLayers.map((layer) => {
    if (layer.locked || (!EFFECT_KINDS.has(layer.kind) && !MEDIA_KINDS.has(layer.kind))) return layer;
    const expectedBase = EFFECT_KINDS.has(layer.kind) ? BASE_EDITABLE_PROPS : TIMING_EDITABLE_PROPS;
    const missingBase = expectedBase.filter((prop) => !layer.allowedEdits.includes(prop));
    const ownsText = layer.kind === "text" || (layer.kind === "caption" && typeof layer.text === "string");
    const needsText = ownsText && !layer.allowedEdits.includes("text");
    const removesSyntheticText = !ownsText && layer.allowedEdits.includes("text");
    if (!missingBase.length && !needsText && !removesSyntheticText) return layer;
    changed = true;
    const nextAllowed: EditableLayer["allowedEdits"] = [
      ...layer.allowedEdits.filter((property) => property !== "text" || ownsText),
      ...missingBase,
      ...(needsText ? TEXT_EDITABLE_PROPS : []),
    ];
    return { ...layer, allowedEdits: nextAllowed };
  });
  if (!changed) return artifact;
  return { ...artifact, editableLayers: layers };
}

export type ResolvedArtifact = {
  artifact: VisualArtifact;
  artifactFile: string;
  engineProjectDir: string;
  outputs: Array<VisualArtifact["outputs"][number] & { absolutePath: string }>;
  /**
   * Set to true when the engine HTML (public/index.html) has been patched
   * because layer timing changed. Front-end should reload preview iframe.
   */
  engineHtmlPatched?: boolean;
};

export class ArtifactStore {
  readonly projectDir: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(projectDir: string) {
    this.projectDir = path.resolve(projectDir);
  }

  async load(fileName = DEFAULT_ARTIFACT_FILE): Promise<ResolvedArtifact | null> {
    if (fileName.includes("/") || fileName.includes("\\") || fileName === "." || fileName === "..") {
      throw new Error("Artifact file must be a file name inside the project root.");
    }
    const artifactFile = assertPathInside(this.projectDir, path.join(this.projectDir, fileName));
    const info = await stat(artifactFile).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) return null;
    if (!info.isFile()) throw new Error(`Artifact path is not a file: ${artifactFile}`);
    if (info.size > MAX_ARTIFACT_BYTES) throw new Error(`Artifact exceeds ${MAX_ARTIFACT_BYTES} bytes.`);

    let raw = visualArtifactSchema.parse(JSON.parse(await readFile(artifactFile, "utf8")));

    // 如果 editableLayers 为空，尝试从 project.json 生成时间线图层
    if (raw.editableLayers.length === 0) {
      try {
        const projectFile = path.join(this.projectDir, "visualhyper.project.json");
        const projectRaw = JSON.parse(await readFile(projectFile, "utf8"));
        const project = visualHyperProjectSchema.parse(projectRaw);
        raw = synthesizeLayersFromProject(raw, project);
      } catch {
        // project.json 不存在或解析失败，保持原样
      }
    }

    const artifact = ensureLayerEditability(raw);
    const engineProjectDir = assertPathInside(
      this.projectDir,
      path.isAbsolute(artifact.projectDir) ? artifact.projectDir : path.join(this.projectDir, artifact.projectDir),
    );
    const outputs = artifact.outputs.map((output) => ({
      ...output,
      absolutePath: assertPathInside(
        this.projectDir,
        path.isAbsolute(output.relativePath)
          ? output.relativePath
          : path.join(engineProjectDir, output.relativePath),
      ),
    }));
    return { artifact, artifactFile, engineProjectDir, outputs };
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const current = this.writeQueue.catch(() => undefined).then(operation);
    this.writeQueue = current;
    return current;
  }

  private async writeNow(artifactInput: VisualArtifact, fileName = DEFAULT_ARTIFACT_FILE): Promise<ResolvedArtifact> {
    const artifact = visualArtifactSchema.parse(artifactInput);
    if (fileName.includes("/") || fileName.includes("\\") || fileName === "." || fileName === "..") {
      throw new Error("Artifact file must be a file name inside the project root.");
    }
    const artifactFile = assertPathInside(this.projectDir, path.join(this.projectDir, fileName));
    await mkdir(path.dirname(artifactFile), { recursive: true });
    const temporary = `${artifactFile}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(artifact, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    try {
      await rename(temporary, artifactFile);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
    const loaded = await this.load(fileName);
    if (!loaded) throw new Error("Artifact disappeared after write.");
    return loaded;
  }

  async write(artifactInput: VisualArtifact, fileName = DEFAULT_ARTIFACT_FILE): Promise<ResolvedArtifact> {
    return this.enqueue(() => this.writeNow(artifactInput, fileName));
  }

  async update(update: (artifact: VisualArtifact) => VisualArtifact, fileName = DEFAULT_ARTIFACT_FILE): Promise<ResolvedArtifact> {
    return this.enqueue(async () => {
      const current = await this.load(fileName);
      if (!current) throw new Error("No Kanvis artifact is available to update.");
      return this.writeNow(update(current.artifact), fileName);
    });
  }

  async markRenderDirty(): Promise<ResolvedArtifact | null> {
    return this.enqueue(async () => {
      const current = await this.load();
      if (!current) return null;
      if (current.artifact.status !== "rendered" && current.artifact.status !== "failed") return current;
      return this.writeNow({
        ...current.artifact,
        status: "preview-ready",
        error: undefined,
        updatedAt: new Date().toISOString(),
      });
    });
  }

  async updateParameter(input: { baseRevision: number; parameterId: string; value: EditableParameterValue }): Promise<ResolvedArtifact> {
    return this.update((artifact) => updateArtifactParameter({ artifact, ...input }));
  }

  private async writeLayerOverrides(current: ResolvedArtifact, next: VisualArtifact): Promise<void> {
    let writeback = (current.artifact as VisualArtifact & { layoutWriteback?: { relativePath: string } }).layoutWriteback;
    if (!writeback) {
      const declarationFile = assertPathInside(this.projectDir, path.join(this.projectDir, ".visualhyper", "layout-writeback.json"));
      const info = await stat(declarationFile).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (info) {
        const declaration = JSON.parse(await readFile(declarationFile, "utf8")) as { artifactId?: unknown; relativePath?: unknown };
        if (declaration.artifactId === current.artifact.artifactId && typeof declaration.relativePath === "string") {
          writeback = { relativePath: declaration.relativePath };
        }
      }
    }
    await writeLayoutOverrides({
      projectDir: current.engineProjectDir,
      target: writeback?.relativePath ?? ".visualhyper/layout-overrides.json",
      editRevision: next.editRevision,
      layers: next.editableLayers,
    });
  }

  /**
   * Patch public/index.html data-start / data-duration on card-host elements
   * so GSAP timeline is rebuilt with new timing when iframe reloads.
   * Only patches layers whose startFrame or durationFrames changed.
   */
  private async patchEngineHtmlForLayerTiming(current: ResolvedArtifact, next: VisualArtifact, synchronizeAll = false): Promise<boolean> {
    if (!next.canvas) return false;
    const fps = next.canvas.fps || 30;
    const before = new Map(current.artifact.editableLayers.map((layer) => [layer.id, layer]));
    const changed: EditableLayer[] = [];
    for (const layer of next.editableLayers) {
      const prev = before.get(layer.id);
      if (!prev) continue;
      if (synchronizeAll || prev.startFrame !== layer.startFrame || prev.durationFrames !== layer.durationFrames) {
        if (layer.id.startsWith("layer-card-")) changed.push(layer);
      }
    }
    if (!changed.length) return false;

    const htmlFile = assertPathInside(this.projectDir, path.join(current.engineProjectDir, "index.html"));
    const info = await stat(htmlFile).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info || !info.isFile()) return false;

    const html = await readFile(htmlFile, "utf8");
    const patched = patchHyperFramesCardTimingHtml({ html, fps, layers: changed });
    if (patched === html) return false;
    const temporary = `${htmlFile}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temporary, patched, { encoding: "utf8", flag: "wx" });
    try {
      await rename(temporary, htmlFile);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
    return true;
  }

  async synchronizeEngineHtmlLayerTiming(): Promise<boolean> {
    return this.enqueue(async () => {
      const current = await this.load();
      if (!current) throw new Error("No Kanvis artifact is available to synchronize.");
      return this.patchEngineHtmlForLayerTiming(current, current.artifact, true);
    });
  }

  async updateLayer(input: { baseRevision: number; layerId: string; patch: EditableLayerPatch }): Promise<ResolvedArtifact> {
    return this.enqueue(async () => {
      const current = await this.load();
      if (!current) throw new Error("No Kanvis artifact is available to update.");
      if (input.baseRevision !== current.artifact.editRevision) {
        throw new RevisionConflictError(input.baseRevision, current.artifact.editRevision);
      }
      const next = updateArtifactLayer({ artifact: current.artifact, ...input });
      await this.writeLayerOverrides(current, next);
      await this.patchEngineHtmlForLayerTiming(current, next);
      const result = await this.writeNow(next);
      return { ...result, engineHtmlPatched: this.didLayerTimingChange(current.artifact, next) };
    });
  }

  async splitLayer(input: { baseRevision: number; layerId: string; splitFrame: number }): Promise<ResolvedArtifact> {
    return this.enqueue(async () => {
      const current = await this.load();
      if (!current) throw new Error("No Kanvis artifact is available to update.");
      if (input.baseRevision !== current.artifact.editRevision) {
        throw new RevisionConflictError(input.baseRevision, current.artifact.editRevision);
      }
      const next = splitArtifactLayer({ artifact: current.artifact, ...input });
      await this.writeLayerOverrides(current, next);
      await this.patchEngineHtmlForLayerTiming(current, next);
      const result = await this.writeNow(next);
      return { ...result, engineHtmlPatched: this.didLayerTimingChange(current.artifact, next) };
    });
  }

  async deleteLayer(input: { baseRevision: number; layerId: string }): Promise<ResolvedArtifact> {
    return this.enqueue(async () => {
      const current = await this.load();
      if (!current) throw new Error("No Kanvis artifact is available to update.");
      if (input.baseRevision !== current.artifact.editRevision) {
        throw new RevisionConflictError(input.baseRevision, current.artifact.editRevision);
      }
      const next = deleteArtifactLayer({ artifact: current.artifact, ...input });
      await this.writeLayerOverrides(current, next);
      const result = await this.writeNow(next);
      return { ...result, engineHtmlPatched: this.didLayerTimingChange(current.artifact, next) };
    });
  }

  async undoEdit(): Promise<ResolvedArtifact> {
    return this.enqueue(async () => {
      const current = await this.load();
      if (!current) throw new Error("No Kanvis artifact is available to update.");
      const next = undoArtifactEdit(current.artifact);
      if (next.editableLayers.length) await this.writeLayerOverrides(current, next);
      await this.patchEngineHtmlForLayerTiming(current, next);
      const result = await this.writeNow(next);
      return { ...result, engineHtmlPatched: this.didLayerTimingChange(current.artifact, next) };
    });
  }

  async redoEdit(): Promise<ResolvedArtifact> {
    return this.enqueue(async () => {
      const current = await this.load();
      if (!current) throw new Error("No Kanvis artifact is available to update.");
      const next = redoArtifactEdit(current.artifact);
      if (next.editableLayers.length) await this.writeLayerOverrides(current, next);
      await this.patchEngineHtmlForLayerTiming(current, next);
      const result = await this.writeNow(next);
      return { ...result, engineHtmlPatched: this.didLayerTimingChange(current.artifact, next) };
    });
  }

  private didLayerTimingChange(before: VisualArtifact, after: VisualArtifact): boolean {
    const beforeMap = new Map(before.editableLayers.map((layer) => [layer.id, layer]));
    for (const layer of after.editableLayers) {
      const prev = beforeMap.get(layer.id);
      if (!prev) continue;
      if (prev.startFrame !== layer.startFrame || prev.durationFrames !== layer.durationFrames) {
        if (layer.id.startsWith("layer-card-")) return true;
      }
    }
    return false;
  }
}

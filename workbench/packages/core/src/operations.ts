import { DomainError, RevisionConflictError } from "./errors.js";
import type {
  HistoryEntry,
  Caption,
  ProjectOperation,
  ProjectStatus,
  Scene,
  VisualElement,
  VisualHyperProject,
} from "./model.js";
import { applyOperationsInputSchema, projectOperationSchema } from "./schema.js";

const allowedTransitions: Record<ProjectStatus, ProjectStatus[]> = {
  planned: ["imported"],
  imported: ["cover-approved"],
  "cover-approved": ["script-approved"],
  "script-approved": ["generating"],
  generating: ["first-cut"],
  "first-cut": ["validated"],
  validated: ["exported"],
  exported: [],
};

export function canTransitionProjectStatus(from: ProjectStatus, to: ProjectStatus): boolean {
  return allowedTransitions[from].includes(to);
}

function findScene(project: VisualHyperProject, sceneId: string): Scene {
  const scene = project.scenes.find((item) => item.id === sceneId);
  if (!scene) throw new DomainError("SCENE_NOT_FOUND", `Scene not found: ${sceneId}`);
  return scene;
}

function findElement(project: VisualHyperProject, elementId: string): VisualElement {
  for (const scene of project.scenes) {
    const element = scene.elements.find((item) => item.id === elementId);
    if (element) return element;
  }
  throw new DomainError("ELEMENT_NOT_FOUND", `Element not found: ${elementId}`);
}

function findCaption(project: VisualHyperProject, captionId: string): Caption {
  const caption = project.captions.find((item) => item.id === captionId);
  if (!caption) throw new DomainError("CAPTION_NOT_FOUND", `Caption not found: ${captionId}`);
  return caption;
}

function assertCaptionTiming(project: VisualHyperProject, startMs: number, endMs: number): void {
  if (startMs < 0 || endMs <= startMs || endMs > project.settings.durationMs) {
    throw new DomainError("INVALID_CAPTION_TIMING", `Caption timing ${startMs}-${endMs}ms is outside the project duration.`);
  }
}

function applyOne(project: VisualHyperProject, operation: ProjectOperation, allowStatusRollback = false): ProjectOperation {
  switch (operation.type) {
    case "scene.move": {
      const fromIndex = project.scenes.findIndex((item) => item.id === operation.sceneId);
      if (fromIndex < 0) throw new DomainError("SCENE_NOT_FOUND", `Scene not found: ${operation.sceneId}`);
      if (operation.toIndex >= project.scenes.length) {
        throw new DomainError("INVALID_SCENE_INDEX", `Scene index ${operation.toIndex} is out of range.`);
      }
      const [moved] = project.scenes.splice(fromIndex, 1);
      if (!moved) throw new DomainError("SCENE_NOT_FOUND", `Scene not found: ${operation.sceneId}`);
      project.scenes.splice(operation.toIndex, 0, moved);
      const sceneTrack = project.tracks.find((track) => track.kind === "scene");
      if (sceneTrack) sceneTrack.itemIds = project.scenes.map((item) => item.id);
      return { type: "scene.move", sceneId: operation.sceneId, toIndex: fromIndex };
    }
    case "scene.setDuration": {
      const scene = findScene(project, operation.sceneId);
      const previous = scene.durationMs;
      scene.durationMs = operation.durationMs;
      project.settings.durationMs = project.scenes.reduce((total, item) => total + item.durationMs, 0);
      return { type: "scene.setDuration", sceneId: operation.sceneId, durationMs: previous };
    }
    case "element.updateTransform": {
      const element = findElement(project, operation.elementId);
      const previous = Object.fromEntries(
        Object.keys(operation.patch).map((key) => [key, element[key as keyof typeof operation.patch]]),
      );
      Object.assign(element, operation.patch);
      return {
        type: "element.updateTransform",
        elementId: operation.elementId,
        patch: previous,
      } as ProjectOperation;
    }
    case "text.update": {
      const element = findElement(project, operation.elementId);
      if (element.type !== "text") throw new DomainError("NOT_TEXT_ELEMENT", `${operation.elementId} is not a text element.`);
      const previous = element.text;
      element.text = operation.text;
      return { type: "text.update", elementId: operation.elementId, text: previous };
    }
    case "caption.update": {
      const caption = findCaption(project, operation.captionId);
      const previous = caption.text;
      caption.text = operation.text;
      return { type: "caption.update", captionId: operation.captionId, text: previous };
    }
    case "caption.updateTiming": {
      const caption = findCaption(project, operation.captionId);
      assertCaptionTiming(project, operation.startMs, operation.endMs);
      const previous = { startMs: caption.startMs, endMs: caption.endMs };
      caption.startMs = operation.startMs;
      caption.endMs = operation.endMs;
      return { type: "caption.updateTiming", captionId: operation.captionId, ...previous };
    }
    case "caption.split": {
      const caption = findCaption(project, operation.captionId);
      if (project.captions.some((item) => item.id === operation.rightCaptionId)) {
        throw new DomainError("CAPTION_ALREADY_EXISTS", `Caption already exists: ${operation.rightCaptionId}`);
      }
      if (operation.splitMs <= caption.startMs || operation.splitMs >= caption.endMs) {
        throw new DomainError("INVALID_CAPTION_SPLIT", "Caption split must be strictly inside the caption range.");
      }
      const captionIndex = project.captions.indexOf(caption);
      const rightCaption = { ...caption, id: operation.rightCaptionId, startMs: operation.splitMs };
      caption.endMs = operation.splitMs;
      project.captions.splice(captionIndex + 1, 0, rightCaption);
      for (const track of project.tracks.filter((item) => item.kind === "caption")) {
        const itemIndex = track.itemIds.indexOf(caption.id);
        if (itemIndex >= 0) track.itemIds.splice(itemIndex + 1, 0, rightCaption.id);
      }
      return { type: "caption.merge", captionId: caption.id, rightCaptionId: rightCaption.id };
    }
    case "caption.merge": {
      const caption = findCaption(project, operation.captionId);
      const rightCaption = findCaption(project, operation.rightCaptionId);
      if (rightCaption.startMs !== caption.endMs || rightCaption.endMs <= caption.endMs) {
        throw new DomainError("INVALID_CAPTION_MERGE", "Only adjacent split captions can be merged.");
      }
      const splitMs = rightCaption.startMs;
      caption.endMs = rightCaption.endMs;
      project.captions.splice(project.captions.indexOf(rightCaption), 1);
      for (const track of project.tracks.filter((item) => item.kind === "caption")) {
        track.itemIds = track.itemIds.filter((id) => id !== rightCaption.id);
      }
      return { type: "caption.split", captionId: caption.id, rightCaptionId: rightCaption.id, splitMs };
    }
    case "caption.delete": {
      const caption = findCaption(project, operation.captionId);
      const captionIndex = project.captions.indexOf(caption);
      const trackEntry = { ...caption };
      project.captions.splice(captionIndex, 1);
      for (const track of project.tracks.filter((item) => item.kind === "caption")) {
        track.itemIds = track.itemIds.filter((id) => id !== caption.id);
      }
      // 逆操作：在原位置重新插入字幕并恢复 track 引用
      return { type: "caption.restore", captionId: caption.id, caption: trackEntry, index: captionIndex };
    }
    case "caption.updateStyle": {
      const caption = findCaption(project, operation.captionId);
      const previous = caption.style ?? null;
      caption.style = operation.style ?? undefined;
      return { type: "caption.updateStyle", captionId: operation.captionId, style: previous };
    }
    case "caption.restore": {
      // 逆操作专用：恢复被删除的字幕
      if (project.captions.some((item) => item.id === operation.captionId)) {
        throw new DomainError("CAPTION_ALREADY_EXISTS", `Caption already exists: ${operation.captionId}`);
      }
      const insertIndex = Math.min(Math.max(0, operation.index), project.captions.length);
      project.captions.splice(insertIndex, 0, operation.caption);
      for (const track of project.tracks.filter((item) => item.kind === "caption")) {
        if (!track.itemIds.includes(operation.captionId)) {
          track.itemIds.splice(insertIndex, 0, operation.captionId);
        }
      }
      return { type: "caption.delete", captionId: operation.captionId };
    }
    case "asset.replace": {
      const element = findElement(project, operation.elementId);
      if (element.type !== "image") throw new DomainError("NOT_MEDIA_ELEMENT", `${operation.elementId} is not an image element.`);
      if (!project.assets.some((asset) => asset.id === operation.assetId)) {
        throw new DomainError("ASSET_NOT_FOUND", `Asset not found: ${operation.assetId}`);
      }
      const previous = element.assetId;
      element.assetId = operation.assetId;
      return { type: "asset.replace", elementId: operation.elementId, assetId: previous };
    }
    case "audio.update": {
      const audioItem = project.audio.find((item) => item.id === operation.audioId);
      if (!audioItem) throw new DomainError("AUDIO_NOT_FOUND", `Audio item not found: ${operation.audioId}`);
      const inverse: ProjectOperation = { type: "audio.update", audioId: operation.audioId };
      if (operation.volume !== undefined) { inverse.volume = audioItem.volume; audioItem.volume = operation.volume; }
      if (operation.fadeInMs !== undefined) {
        const previous = audioItem.fadeInMs;
        audioItem.fadeInMs = operation.fadeInMs;
        if (previous !== undefined) inverse.fadeInMs = previous;
      }
      if (operation.fadeOutMs !== undefined) {
        const previous = audioItem.fadeOutMs;
        audioItem.fadeOutMs = operation.fadeOutMs;
        if (previous !== undefined) inverse.fadeOutMs = previous;
      }
      if (operation.speed !== undefined) {
        const previous = audioItem.speed;
        audioItem.speed = operation.speed;
        if (previous !== undefined) inverse.speed = previous;
      }
      return inverse;
    }
    case "project.setStatus": {
      if (!allowStatusRollback && !canTransitionProjectStatus(project.status, operation.status)) {
        throw new DomainError("INVALID_STATUS_TRANSITION", `Cannot move project from ${project.status} to ${operation.status}.`);
      }
      const previous = project.status;
      project.status = operation.status;
      return { type: "project.setStatus", status: previous };
    }
  }
}

function applyWithoutHistory(
  source: VisualHyperProject,
  baseRevision: number,
  operations: ProjectOperation[],
  options: { allowStatusRollback?: boolean } = {},
): { project: VisualHyperProject; inverseOperations: ProjectOperation[] } {
  if (baseRevision !== source.revision) throw new RevisionConflictError(baseRevision, source.revision);
  const project = structuredClone(source);
  const inverseOperations: ProjectOperation[] = [];
  for (const rawOperation of operations) {
    const operation = projectOperationSchema.parse(rawOperation);
    inverseOperations.unshift(applyOne(project, operation, options.allowStatusRollback === true));
  }
  project.revision += 1;
  project.updatedAt = new Date().toISOString();
  return { project, inverseOperations };
}

export function applyProjectOperations(
  source: VisualHyperProject,
  input: { baseRevision: number; operations: ProjectOperation[]; label?: string },
): { project: VisualHyperProject; entry: HistoryEntry } {
  const parsed = applyOperationsInputSchema.parse({ ...input, label: input.label ?? "Edit project" });
  const applied = applyWithoutHistory(source, parsed.baseRevision, parsed.operations);
  const entry: HistoryEntry = {
    id: globalThis.crypto.randomUUID(),
    label: parsed.label,
    revision: applied.project.revision,
    createdAt: new Date().toISOString(),
    operations: parsed.operations,
    inverseOperations: applied.inverseOperations,
  };
  applied.project.history.push(entry);
  applied.project.redoStack = [];
  return { project: applied.project, entry };
}

export function undoProject(source: VisualHyperProject): VisualHyperProject {
  const entry = source.history.at(-1);
  if (!entry) throw new DomainError("NOTHING_TO_UNDO", "There are no project operations to undo.");
  const base = structuredClone(source);
  base.history.pop();
  const undone = applyWithoutHistory(base, base.revision, entry.inverseOperations, { allowStatusRollback: true }).project;
  undone.redoStack.push(entry);
  return undone;
}

export function redoProject(source: VisualHyperProject): VisualHyperProject {
  const entry = source.redoStack.at(-1);
  if (!entry) throw new DomainError("NOTHING_TO_REDO", "There are no project operations to redo.");
  const base = structuredClone(source);
  base.redoStack.pop();
  const redone = applyWithoutHistory(base, base.revision, entry.operations).project;
  redone.history.push({ ...entry, id: globalThis.crypto.randomUUID(), revision: redone.revision, createdAt: new Date().toISOString() });
  return redone;
}

import { readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { visualArtifactSchema, type Caption, type VisualHyperProject } from "@visualhyper/core";

import { assertPathInside } from "./paths.js";

export type CaptionProjectionResult = {
  htmlPatched: boolean;
  transcriptPatched: boolean;
};

async function atomicWriteText(filePath: string, value: string): Promise<void> {
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, value, { encoding: "utf8", flag: "wx" });
  try {
    await rename(temporary, filePath);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function compileCaptionSegments(captions: Caption[]): string {
  return scriptSafeJson(captions.map((caption) => [caption.startMs / 1_000, caption.endMs / 1_000, caption.text]));
}

export function patchCaptionSegments(html: string, captions: Caption[]): string {
  const pattern = /\bconst\s+SEGS\s*=\s*\[[\s\S]*?\];/;
  if (!pattern.test(html)) return html;
  return html.replace(pattern, `const SEGS = ${compileCaptionSegments(captions)};`);
}

function transcriptProjection(current: unknown, captions: Caption[]): Array<Record<string, unknown>> {
  const rows = Array.isArray(current) ? current : [];
  return captions.map((caption, index) => ({
    ...(rows[index] && typeof rows[index] === "object" && !Array.isArray(rows[index]) ? rows[index] as Record<string, unknown> : {}),
    text: caption.text,
    start: caption.startMs / 1_000,
    end: caption.endMs / 1_000,
  }));
}

async function isFile(filePath: string): Promise<boolean> {
  return stat(filePath).then((info) => info.isFile()).catch(() => false);
}

/**
 * Projects own caption text and timing. Transcript JSON and a legacy HyperFrames
 * SEGS constant are projections for preview/render compatibility, never parallel
 * editor state.
 */
export async function syncProjectCaptionProjection(
  projectDirInput: string,
  project: VisualHyperProject,
): Promise<CaptionProjectionResult> {
  const projectDir = path.resolve(projectDirInput);
  const result: CaptionProjectionResult = { htmlPatched: false, transcriptPatched: false };
  if (!project.captions.length) return result;

  const transcriptFile = assertPathInside(projectDir, path.join(projectDir, "transcript.json"));
  if (await isFile(transcriptFile)) {
    const raw = await readFile(transcriptFile, "utf8");
    const next = `${JSON.stringify(transcriptProjection(JSON.parse(raw), project.captions), null, 2)}\n`;
    if (next !== raw) {
      await atomicWriteText(transcriptFile, next);
      result.transcriptPatched = true;
    }
  }

  const artifactFile = assertPathInside(projectDir, path.join(projectDir, "visualhyper.artifact.json"));
  if (!await isFile(artifactFile)) return result;
  const artifact = visualArtifactSchema.parse(JSON.parse(await readFile(artifactFile, "utf8")));
  const engineProjectDir = assertPathInside(
    projectDir,
    path.isAbsolute(artifact.projectDir) ? artifact.projectDir : path.join(projectDir, artifact.projectDir),
  );
  const htmlFile = assertPathInside(projectDir, path.join(engineProjectDir, "index.html"));
  if (!await isFile(htmlFile)) return result;
  const html = await readFile(htmlFile, "utf8");
  const patched = patchCaptionSegments(html, project.captions);
  if (patched !== html) {
    await atomicWriteText(htmlFile, patched);
    result.htmlPatched = true;
  }
  return result;
}

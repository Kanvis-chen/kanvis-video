import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createVisualHyperProject } from "@visualhyper/core";
import { patchCaptionSegments, syncProjectCaptionProjection } from "../src/caption-projection.js";

const dirs: string[] = [];
afterEach(async () => Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))));

describe("caption projection", () => {
  it("projects the project caption into transcript and generated HyperFrames segments", async () => {
    const projectDir = await mkdtemp(path.join(tmpdir(), "kanvis-captions-"));
    dirs.push(projectDir);
    const engineDir = path.join(projectDir, "public");
    await mkdir(engineDir);
    await writeFile(path.join(projectDir, "transcript.json"), `${JSON.stringify([{ text: "旧字幕", start: 0, end: 4, speaker: "A" }], null, 2)}\n`);
    await writeFile(path.join(engineDir, "index.html"), '<html><body><script>const SEGS = [[0,4,"旧字幕"]];</script></body></html>');
    await writeFile(path.join(projectDir, "visualhyper.artifact.json"), JSON.stringify({
      schemaVersion: "1", artifactId: "artifact-captions", workflowId: "kanvis-motion-explainer", mode: "animation", engine: "hyperframes",
      projectDir: "public", compositionId: "main", sourceRevision: 0, status: "preview-ready",
      capabilities: { preview: true, render: true, editableParameters: [] }, outputs: [], updatedAt: "2026-07-22T00:00:00.000Z",
    }));
    const project = createVisualHyperProject();
    project.captions = [{ id: "caption-01", sceneId: project.scenes[0]!.id, startMs: 0, endMs: 4_000, text: "新字幕 </script> 安全" }];

    expect(await syncProjectCaptionProjection(projectDir, project)).toEqual({ htmlPatched: true, transcriptPatched: true });
    const transcript = JSON.parse(await readFile(path.join(projectDir, "transcript.json"), "utf8"));
    expect(transcript[0]).toMatchObject({ text: "新字幕 </script> 安全", start: 0, end: 4, speaker: "A" });
    const html = await readFile(path.join(engineDir, "index.html"), "utf8");
    expect(html).toContain("新字幕 \\u003c/script> 安全");
    expect(html).not.toContain('const SEGS = [[0,4,"旧字幕"]]');
  });

  it("leaves compositions without a SEGS projection untouched", () => {
    const html = "<html><body>native captions</body></html>";
    expect(patchCaptionSegments(html, [{ id: "c", sceneId: "s", startMs: 0, endMs: 1_000, text: "新字幕" }])).toBe(html);
  });
});

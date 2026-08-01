import { describe, expect, it } from "vitest";

import { projectSyncSignature, useEditorStore } from "./store";

describe("editor store", () => {
  it("detects render job updates even when the project revision is unchanged", () => {
    const project = useEditorStore.getState().project;
    const running = {
      ...project,
      jobs: [{
        id: "render-test",
        type: "render" as const,
        status: "running" as const,
        progress: 0.5,
        message: "正在渲染",
        artifactId: "artifact-test",
        outputFile: "output.mp4",
        startedAt: "2026-07-22T00:00:00.000Z",
      }],
    };
    const succeeded = {
      ...running,
      jobs: [{
        ...running.jobs[0]!,
        status: "succeeded" as const,
        progress: 1,
        message: "视频已导出",
        finishedAt: "2026-07-22T00:01:00.000Z",
      }],
    };

    expect(running.revision).toBe(succeeded.revision);
    expect(projectSyncSignature(running)).not.toBe(projectSyncSignature(succeeded));
  });

  it("applies local structured edits in demo mode", async () => {
    useEditorStore.setState({ connection: "demo" });
    const before = useEditorStore.getState().project.revision;
    await useEditorStore.getState().commit([
      { type: "caption.update", captionId: "caption-01", text: "本地演示字幕" },
    ], "test edit");
    expect(useEditorStore.getState().project.revision).toBe(before + 1);
    expect(useEditorStore.getState().project.captions[0]?.text).toBe("本地演示字幕");
  });
});

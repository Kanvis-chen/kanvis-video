import { describe, expect, it } from "vitest";

import { artifactStatusText } from "./EditorShell";

describe("artifact status text", () => {
  it("distinguishes a stale previous export from the current editable preview", () => {
    expect(artifactStatusText({ status: "preview-ready", outputs: [{ kind: "video", relativePath: "old.mp4" }] })).toBe("有修改待导出");
    expect(artifactStatusText({ status: "preview-ready", outputs: [] })).toBe("可以预览");
    expect(artifactStatusText({ status: "rendered", outputs: [{ kind: "video", relativePath: "new.mp4" }] })).toBe("已完成");
  });
});

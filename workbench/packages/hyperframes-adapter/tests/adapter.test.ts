import { describe, expect, it } from "vitest";

import { hyperFramesArgs, isRecoverableFrameRenderFailure, recommendedHyperFramesWorkers } from "../src/adapter.js";

describe("HyperFrames adapter commands", () => {
  it("builds an argument array without shell concatenation", () => {
    const args = hyperFramesArgs("render", "C:\\Project With Spaces", ["--output", "C:\\out file.mp4", "--strict"]);
    expect(args).toEqual([
      "--yes",
      "--prefer-offline",
      "hyperframes",
      "render",
      "C:\\Project With Spaces",
      "--output",
      "C:\\out file.mp4",
      "--strict",
    ]);
    expect(args.join(" ")).toContain("Project With Spaces");
  });

  it("keeps serialized variables in one spawn argument", () => {
    const args = hyperFramesArgs("render", "C:\\project", ["--variables", JSON.stringify({ title: "A & B" }), "--strict-variables"]);
    expect(args).toContain('{"title":"A & B"}');
    expect(args.at(-1)).toBe("--strict-variables");
  });

  it("recognizes stale frame-cache and missing captured-frame failures", () => {
    expect(isRecoverableFrameRenderFailure({
      exitCode: 1,
      stdout: '"totalFramesExtracted":0',
      stderr: "Video captured 0 of expected 4758 frames (coverage 0.0%).",
    })).toBe(true);
    expect(isRecoverableFrameRenderFailure({
      exitCode: 1,
      stdout: "",
      stderr: "Error opening input file C:/temp/captured-frames/frame_%06d.jpg: No such file or directory",
    })).toBe(true);
    expect(isRecoverableFrameRenderFailure({ exitCode: 1, stdout: "", stderr: "Composition lint failed" })).toBe(false);
  });

  it("uses the maximum supported worker count on a high-end workstation", () => {
    expect(recommendedHyperFramesWorkers(28, 64 * 1024 ** 3)).toBe(8);
    expect(recommendedHyperFramesWorkers(8, 8 * 1024 ** 3)).toBe(4);
    expect(recommendedHyperFramesWorkers(2, 4 * 1024 ** 3)).toBe(1);
  });
});

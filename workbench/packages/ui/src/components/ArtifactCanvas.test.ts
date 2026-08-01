import { describe, expect, it } from "vitest";

import { activeCaptionAtFrame, resolvePreviewMediaUrl } from "./ArtifactCanvas";

describe("resolvePreviewMediaUrl", () => {
  it("resolves project media against the preview origin", () => {
    expect(resolvePreviewMediaUrl("http://127.0.0.1:4321/", "input-video.mp4"))
      .toBe("http://127.0.0.1:4321/input-video.mp4");
  });

  it("rejects cross-origin and non-http media", () => {
    expect(resolvePreviewMediaUrl("http://127.0.0.1:4321/", "http://example.com/audio.mp3")).toBe("");
    expect(resolvePreviewMediaUrl("http://127.0.0.1:4321/", "file:///secret.mp3")).toBe("");
  });
});

describe("activeCaptionAtFrame", () => {
  const captions = [
    { id: "caption-01", sceneId: "scene-01", startMs: 0, endMs: 4_000, text: "第一段" },
    { id: "caption-02", sceneId: "scene-01", startMs: 4_000, endMs: 7_800, text: "但真正让我决定继续做下去的不是播放量" },
  ];

  it("resolves the timed caption at the playhead instead of the caption band text", () => {
    expect(activeCaptionAtFrame(captions, 138, 30)?.id).toBe("caption-02");
    expect(activeCaptionAtFrame(captions, 138, 30)?.text).toBe("但真正让我决定继续做下去的不是播放量");
  });

  it("does not invent a caption in a timing gap", () => {
    expect(activeCaptionAtFrame(captions, 300, 30)).toBeUndefined();
  });
});

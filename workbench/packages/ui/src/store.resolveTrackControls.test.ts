import { describe, expect, it } from "vitest";

import { resolveTrackControls, useEditorStore, type TrackControlsState } from "./store";

describe("resolveTrackControls", () => {
  it("returns the layer's own toggles when no solo is active anywhere", () => {
    const controls: Record<string, TrackControlsState> = {
      a: { muted: true, hidden: false, solo: false, kind: "visual" },
    };
    expect(resolveTrackControls("a", "visual", controls)).toEqual({ muted: true, hidden: false });
  });

  it("defaults the bucket from layerKind when the state is missing or kindless", () => {
    expect(resolveTrackControls("a", "audio", {})).toEqual({ muted: false, hidden: false });
    expect(resolveTrackControls("a", "visual", { a: { muted: true, hidden: true, solo: false } as unknown as TrackControlsState }))
      .toEqual({ muted: true, hidden: true });
  });

  it("suppresses other visual tracks when one visual track is solo'd", () => {
    const controls: Record<string, TrackControlsState> = {
      bg: { muted: false, hidden: false, solo: true, kind: "visual" },
      pip: { muted: false, hidden: false, solo: false, kind: "visual" },
    };
    expect(resolveTrackControls("bg", "visual", controls).hidden).toBe(false);
    expect(resolveTrackControls("pip", "visual", controls).hidden).toBe(true);
  });

  it("does not leak visual solo to audio tracks", () => {
    const controls: Record<string, TrackControlsState> = {
      bg: { muted: false, hidden: false, solo: true, kind: "visual" },
      voice: { muted: false, hidden: false, solo: false, kind: "audio" },
    };
    expect(resolveTrackControls("voice", "audio", controls)).toEqual({ muted: false, hidden: false });
  });

  it("does not leak audio solo to visual tracks", () => {
    const controls: Record<string, TrackControlsState> = {
      voice: { muted: false, hidden: false, solo: true, kind: "audio" },
      bg: { muted: false, hidden: false, solo: false, kind: "visual" },
    };
    expect(resolveTrackControls("bg", "visual", controls)).toEqual({ muted: false, hidden: false });
    expect(resolveTrackControls("voice", "audio", controls).muted).toBe(false);
  });

  it("treats a multi-soloed track as the surviving one of its bucket", () => {
    const controls: Record<string, TrackControlsState> = {
      a: { muted: false, hidden: false, solo: true, kind: "visual" },
      b: { muted: false, hidden: true, solo: true, kind: "visual" },
      c: { muted: false, hidden: false, solo: false, kind: "visual" },
    };
    expect(resolveTrackControls("a", "visual", controls).hidden).toBe(false);
    expect(resolveTrackControls("b", "visual", controls).hidden).toBe(true); // 显式 hidden 保留
    expect(resolveTrackControls("c", "visual", controls).hidden).toBe(true); // 被 solo 抑制
  });

  it("ignores orphan states with unknown kind and falls back to layerKind", () => {
    const controls: Record<string, TrackControlsState> = {
      a: { muted: false, hidden: false, solo: true, kind: "unknown" as TrackControlsState["kind"] },
    };
    // solo 来自 unknown 桶，与 visual 桶不互通，所以不影响查询轨道
    expect(resolveTrackControls("b", "visual", controls)).toEqual({ muted: false, hidden: false });
  });

  it("treats own.solo=true and own.hidden=true as 'explicitly hidden' (eye toggles stick)", () => {
    const controls: Record<string, TrackControlsState> = {
      a: { muted: false, hidden: true, solo: true, kind: "visual" },
      b: { muted: false, hidden: false, solo: false, kind: "visual" },
    };
    // a 自己 solo 且显式 hidden：保留 hidden=true
    expect(resolveTrackControls("a", "visual", controls).hidden).toBe(true);
    // b 在同桶被 a solo 抑制：hidden=true
    expect(resolveTrackControls("b", "visual", controls).hidden).toBe(true);
  });

  it("audio solo suppresses other audio tracks (mute=true) without touching their own hidden", () => {
    const controls: Record<string, TrackControlsState> = {
      a: { muted: false, hidden: false, solo: true, kind: "audio" },
      b: { muted: false, hidden: true, solo: false, kind: "audio" },
    };
    expect(resolveTrackControls("a", "audio", controls)).toEqual({ muted: false, hidden: false });
    expect(resolveTrackControls("b", "audio", controls)).toEqual({ muted: true, hidden: true });
  });
});

describe("setTrackControl", () => {
  it("records the bucket from the provided layerKind so future resolveTrackControls calls are correct", () => {
    useEditorStore.getState().setTrackControl("a", "hidden", true, "visual");
    useEditorStore.getState().setTrackControl("b", "muted", true, "audio");
    const controls = useEditorStore.getState().trackControls;
    expect(controls.a?.kind).toBe("visual");
    expect(controls.b?.kind).toBe("audio");
    useEditorStore.getState().resetTrackControls();
  });

  it("infers the bucket from layerKind when the state was previously empty", () => {
    useEditorStore.setState({ trackControls: {} });
    useEditorStore.getState().setTrackControl("only-audio", "muted", true, "audio");
    const state = useEditorStore.getState().trackControls["only-audio"];
    expect(state?.kind).toBe("audio");
    expect(state?.muted).toBe(true);
    useEditorStore.getState().resetTrackControls();
  });

  it("preserves the kind on subsequent updates to the same layer (no kind flip)", () => {
    useEditorStore.setState({ trackControls: {} });
    const { setTrackControl } = useEditorStore.getState();
    setTrackControl("track-1", "hidden", true, "visual");
    setTrackControl("track-1", "muted", false, "visual"); // 即使传 audio 也不会反转
    setTrackControl("track-1", "solo", true, "audio");
    const state = useEditorStore.getState().trackControls["track-1"];
    expect(state?.kind).toBe("visual");
    expect(state?.hidden).toBe(true);
    expect(state?.solo).toBe(true);
    useEditorStore.getState().resetTrackControls();
  });

  it("resetTrackControls wipes the entire bucket", () => {
    useEditorStore.setState({ trackControls: {} });
    useEditorStore.getState().setTrackControl("a", "hidden", true, "visual");
    useEditorStore.getState().setTrackControl("b", "muted", true, "audio");
    useEditorStore.getState().resetTrackControls();
    expect(useEditorStore.getState().trackControls).toEqual({});
  });
});

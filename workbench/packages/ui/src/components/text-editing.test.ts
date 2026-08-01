import { describe, expect, it } from "vitest";

import { hasTextDraftChanged, isTextEditCancelShortcut, isTextEditSaveShortcut } from "./text-editing";

describe("text editing shortcuts", () => {
  it("saves with Enter, Ctrl+Enter, or Command+Enter while Shift+Enter inserts a line break", () => {
    expect(isTextEditSaveShortcut({ key: "Enter", ctrlKey: true })).toBe(true);
    expect(isTextEditSaveShortcut({ key: "Enter", metaKey: true })).toBe(true);
    expect(isTextEditSaveShortcut({ key: "Enter" })).toBe(true);
    expect(isTextEditSaveShortcut({ key: "Enter", shiftKey: true })).toBe(false);
    expect(isTextEditSaveShortcut({ key: "Enter", ctrlKey: true, isComposing: true })).toBe(false);
  });

  it("cancels with Escape and detects real text changes", () => {
    expect(isTextEditCancelShortcut({ key: "Escape" })).toBe(true);
    expect(isTextEditCancelShortcut({ key: "Escape", isComposing: true })).toBe(false);
    expect(hasTextDraftChanged("原字幕", "修改后的字幕")).toBe(true);
    expect(hasTextDraftChanged("原字幕", "原字幕")).toBe(false);
  });
});

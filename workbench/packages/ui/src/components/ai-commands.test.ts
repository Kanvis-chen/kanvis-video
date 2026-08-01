import { describe, expect, it } from "vitest";

import { parseAIIntent, getAICommandHelp } from "./ai-commands";

// ── 原有测试保持不变 ──────────────────────────────────────────────────

describe("parseAIIntent — split commands", () => {
  it("accepts exact split tokens (zh and en)", () => {
    expect(parseAIIntent("分割").kind).toBe("split");
    expect(parseAIIntent("分割片段").kind).toBe("split");
    expect(parseAIIntent("切分片段").kind).toBe("split");
    expect(parseAIIntent("切开片段").kind).toBe("split");
    expect(parseAIIntent("split").kind).toBe("split");
  });

  it("rejects strings that merely contain split tokens (避免 切分内容 误命)", () => {
    expect(parseAIIntent("切分内容").kind).toBe("unknown");
    expect(parseAIIntent("帮我分割一下这个图层").kind).toBe("unknown");
    expect(parseAIIntent("分割后的样子").kind).toBe("unknown");
  });
});

describe("parseAIIntent — delete commands", () => {
  it("accepts exact delete tokens (zh and en)", () => {
    expect(parseAIIntent("删除选中").kind).toBe("delete-selected");
    expect(parseAIIntent("删除片段").kind).toBe("delete-selected");
    expect(parseAIIntent("删掉选中").kind).toBe("delete-selected");
    expect(parseAIIntent("移除选中").kind).toBe("delete-selected");
    expect(parseAIIntent("delete selected").kind).toBe("delete-selected");
    expect(parseAIIntent("remove selected").kind).toBe("delete-selected");
  });

  it("rejects strings that contain delete as a substring (避免 删除线 误命)", () => {
    expect(parseAIIntent("删除线").kind).toBe("unknown");
    expect(parseAIIntent("添加删除线").kind).toBe("unknown");
    expect(parseAIIntent("已删除的片段").kind).toBe("unknown");
  });
});

describe("parseAIIntent — text mutations", () => {
  it("extracts new text from 改文字 / 文案改为 patterns", () => {
    expect(parseAIIntent("改文字：你好世界")).toEqual({ kind: "set-text", text: "你好世界" });
    expect(parseAIIntent("文案改为 这是新文案")).toEqual({ kind: "set-text", text: "这是新文案" });
    expect(parseAIIntent("改文案  Hello")).toEqual({ kind: "set-text", text: "Hello" });
    expect(parseAIIntent("set text  english")).toEqual({ kind: "set-text", text: "english" });
  });

  it("trims trailing whitespace from extracted text", () => {
    expect(parseAIIntent("改文字：尾随空格   ")).toEqual({ kind: "set-text", text: "尾随空格" });
  });
});

describe("parseAIIntent — numeric mutations", () => {
  it("parses 时长改为/持续时间/duration to set-duration", () => {
    expect(parseAIIntent("时长改为3秒")).toEqual({ kind: "set-duration", seconds: 3 });
    expect(parseAIIntent("时长设为 5")).toEqual({ kind: "set-duration", seconds: 5 });
    expect(parseAIIntent("duration 2.5s")).toEqual({ kind: "set-duration", seconds: 2.5 });
  });

  it("parses 位置/坐标/position to set-position", () => {
    expect(parseAIIntent("位置100,200")).toEqual({ kind: "set-position", x: 100, y: 200 });
    expect(parseAIIntent("坐标设为 50,60")).toEqual({ kind: "set-position", x: 50, y: 60 });
    expect(parseAIIntent("position -10,20")).toEqual({ kind: "set-position", x: -10, y: 20 });
  });
});

describe("parseAIIntent — seek", () => {
  it("recognises seek-start and seek-end as exact tokens", () => {
    expect(parseAIIntent("跳到开头").kind).toBe("seek-start");
    expect(parseAIIntent("回到开头").kind).toBe("seek-start");
    expect(parseAIIntent("跳转开头").kind).toBe("seek-start");
    expect(parseAIIntent("go to start").kind).toBe("seek-start");
    expect(parseAIIntent("跳到结尾").kind).toBe("seek-end");
    expect(parseAIIntent("go to end").kind).toBe("seek-end");
  });

  it("parses seek-to with seconds", () => {
    expect(parseAIIntent("跳到5秒")).toEqual({ kind: "seek-to", seconds: 5 });
    expect(parseAIIntent("跳到 12.5 秒")).toEqual({ kind: "seek-to", seconds: 12.5 });
    expect(parseAIIntent("go to 30")).toEqual({ kind: "seek-to", seconds: 30 });
  });
});

describe("parseAIIntent — fallback", () => {
  it("returns unknown for empty input", () => {
    expect(parseAIIntent("")).toEqual({ kind: "unknown", reason: "empty" });
    expect(parseAIIntent("   ")).toEqual({ kind: "unknown", reason: "empty" });
  });

  it("returns unknown for freeform Chinese text", () => {
    expect(parseAIIntent("请帮我把背景色换成蓝色").kind).toBe("unknown");
    expect(parseAIIntent("看看这个").kind).toBe("unknown");
  });
});

describe("parseAIIntent — trim & case insensitivity", () => {
  it("trims surrounding whitespace before matching exact tokens", () => {
    expect(parseAIIntent("   分割   ").kind).toBe("split");
    expect(parseAIIntent("\t删除选中\n").kind).toBe("delete-selected");
  });

  it("matches split/delete tokens regardless of case", () => {
    expect(parseAIIntent("SPLIT").kind).toBe("split");
    expect(parseAIIntent("Split Clip").kind).toBe("split");
    expect(parseAIIntent("Delete Selected").kind).toBe("delete-selected");
  });
});

describe("parseAIIntent — duration & position negative cases", () => {
  it("rejects non-positive duration values", () => {
    expect(parseAIIntent("时长改为0秒").kind).toBe("unknown");
    expect(parseAIIntent("时长改为-3秒").kind).toBe("unknown");
  });

  it("rejects out-of-range seek (negative seconds)", () => {
    expect(parseAIIntent("跳到-5秒").kind).toBe("unknown");
  });

  it("rejects malformed position strings", () => {
    expect(parseAIIntent("位置abc,def").kind).toBe("unknown");
    expect(parseAIIntent("位置100").kind).toBe("unknown");
  });
});

describe("parseAIIntent — exact token priority", () => {
  it("prefers exact split token over set-text with the same word", () => {
    expect(parseAIIntent("分割").kind).toBe("split");
  });

  it("prefers exact delete token over seek-to if exact match", () => {
    expect(parseAIIntent("删除选中").kind).toBe("delete-selected");
  });
});

// ── 新增测试：变换类指令 ──────────────────────────────────────────────

describe("parseAIIntent — opacity", () => {
  it("parses 透明度/opacity with percentage", () => {
    expect(parseAIIntent("透明度50%")).toEqual({ kind: "set-opacity", value: 50 });
    expect(parseAIIntent("透明度改为 80")).toEqual({ kind: "set-opacity", value: 80 });
    expect(parseAIIntent("opacity 25%")).toEqual({ kind: "set-opacity", value: 25 });
  });

  it("rejects opacity out of range", () => {
    expect(parseAIIntent("透明度150%").kind).toBe("unknown");
    expect(parseAIIntent("透明度-10%").kind).toBe("unknown");
  });
});

describe("parseAIIntent — scale", () => {
  it("parses 缩放/scale with percentage", () => {
    expect(parseAIIntent("缩放150%")).toEqual({ kind: "set-scale", value: 150 });
    expect(parseAIIntent("缩放设为 200")).toEqual({ kind: "set-scale", value: 200 });
    expect(parseAIIntent("scale 50%")).toEqual({ kind: "set-scale", value: 50 });
  });

  it("rejects non-positive scale", () => {
    expect(parseAIIntent("缩放0%").kind).toBe("unknown");
    expect(parseAIIntent("缩放-50%").kind).toBe("unknown");
  });
});

describe("parseAIIntent — rotation", () => {
  it("parses 旋转/rotation with degrees", () => {
    expect(parseAIIntent("旋转45度")).toEqual({ kind: "set-rotation", degrees: 45 });
    expect(parseAIIntent("旋转设为 90")).toEqual({ kind: "set-rotation", degrees: 90 });
    expect(parseAIIntent("rotation -30deg")).toEqual({ kind: "set-rotation", degrees: -30 });
  });

  it("accepts negative rotation", () => {
    expect(parseAIIntent("旋转-15度")).toEqual({ kind: "set-rotation", degrees: -15 });
  });
});

// ── 新增测试：样式类指令 ──────────────────────────────────────────────

describe("parseAIIntent — color", () => {
  it("parses Chinese color names", () => {
    expect(parseAIIntent("颜色红色")).toEqual({ kind: "set-color", color: "#FF0000" });
    expect(parseAIIntent("颜色改为蓝色")).toEqual({ kind: "set-color", color: "#0000FF" });
    expect(parseAIIntent("颜色白色")).toEqual({ kind: "set-color", color: "#FFFFFF" });
  });

  it("parses English color names", () => {
    expect(parseAIIntent("color red")).toEqual({ kind: "set-color", color: "#FF0000" });
    expect(parseAIIntent("color blue")).toEqual({ kind: "set-color", color: "#0000FF" });
  });

  it("parses hex colors", () => {
    expect(parseAIIntent("颜色#FF5733")).toEqual({ kind: "set-color", color: "#ff5733" });
    expect(parseAIIntent("颜色改为 #ABC")).toEqual({ kind: "set-color", color: "#abc" });
  });
});

describe("parseAIIntent — font size", () => {
  it("parses 字号/font size", () => {
    expect(parseAIIntent("字号24")).toEqual({ kind: "set-font-size", size: 24 });
    expect(parseAIIntent("字号改为 36px")).toEqual({ kind: "set-font-size", size: 36 });
    expect(parseAIIntent("font size 18")).toEqual({ kind: "set-font-size", size: 18 });
  });

  it("rejects non-positive font size", () => {
    expect(parseAIIntent("字号0").kind).toBe("unknown");
    expect(parseAIIntent("字号-5").kind).toBe("unknown");
  });
});

// ── 新增测试：播放控制 ────────────────────────────────────────────────

describe("parseAIIntent — playback", () => {
  it("recognises play/pause as exact tokens", () => {
    expect(parseAIIntent("播放").kind).toBe("play");
    expect(parseAIIntent("开始播放").kind).toBe("play");
    expect(parseAIIntent("play").kind).toBe("play");
    expect(parseAIIntent("暂停").kind).toBe("pause");
    expect(parseAIIntent("pause").kind).toBe("pause");
  });
});

// ── 新增测试：历史控制 ────────────────────────────────────────────────

describe("parseAIIntent — history", () => {
  it("recognises undo/redo", () => {
    expect(parseAIIntent("撤销").kind).toBe("undo");
    expect(parseAIIntent("undo").kind).toBe("undo");
    expect(parseAIIntent("重做").kind).toBe("redo");
    expect(parseAIIntent("redo").kind).toBe("redo");
  });
});

// ── 新增测试：缩放控制 ────────────────────────────────────────────────

describe("parseAIIntent — zoom", () => {
  it("recognises zoom commands", () => {
    expect(parseAIIntent("放大").kind).toBe("zoom-in");
    expect(parseAIIntent("zoom in").kind).toBe("zoom-in");
    expect(parseAIIntent("缩小").kind).toBe("zoom-out");
    expect(parseAIIntent("zoom out").kind).toBe("zoom-out");
    expect(parseAIIntent("适应画面").kind).toBe("zoom-fit");
    expect(parseAIIntent("fit").kind).toBe("zoom-fit");
  });
});

// ── 新增测试：场景导航 ────────────────────────────────────────────────

describe("parseAIIntent — scene navigation", () => {
  it("recognises next/prev scene", () => {
    expect(parseAIIntent("下一个场景").kind).toBe("next-scene");
    expect(parseAIIntent("next scene").kind).toBe("next-scene");
    expect(parseAIIntent("上一个场景").kind).toBe("prev-scene");
    expect(parseAIIntent("previous scene").kind).toBe("prev-scene");
  });

  it("parses select scene with index", () => {
    expect(parseAIIntent("选择场景2")).toEqual({ kind: "select-scene", index: 2 });
    expect(parseAIIntent("select scene 5")).toEqual({ kind: "select-scene", index: 5 });
  });

  it("rejects scene index <= 0", () => {
    expect(parseAIIntent("选择场景0").kind).toBe("unknown");
  });
});

// ── 新增测试：字幕操作 ────────────────────────────────────────────────

describe("parseAIIntent — caption operations", () => {
  it("parses caption text change", () => {
    expect(parseAIIntent("字幕改为：这是新字幕")).toEqual({ kind: "set-caption-text", text: "这是新字幕" });
    expect(parseAIIntent("改字幕 新字幕内容")).toEqual({ kind: "set-caption-text", text: "新字幕内容" });
  });

  it("parses caption preset (English)", () => {
    expect(parseAIIntent("字幕样式 neon")).toEqual({ kind: "set-caption-preset", preset: "neon" });
    expect(parseAIIntent("caption preset bold-yellow")).toEqual({ kind: "set-caption-preset", preset: "bold-yellow" });
  });

  it("parses caption preset (Chinese → mapped)", () => {
    expect(parseAIIntent("字幕样式 霓虹")).toEqual({ kind: "set-caption-preset", preset: "neon" });
    expect(parseAIIntent("字幕预设 渐变")).toEqual({ kind: "set-caption-preset", preset: "gradient" });
    expect(parseAIIntent("字幕样式 默认")).toEqual({ kind: "set-caption-preset", preset: "default" });
  });
});

// ── 新增测试：音量控制 ────────────────────────────────────────────────

describe("parseAIIntent — volume", () => {
  it("parses volume with percentage", () => {
    expect(parseAIIntent("音量50%")).toEqual({ kind: "set-volume", value: 50 });
    expect(parseAIIntent("音量改为 80")).toEqual({ kind: "set-volume", value: 80 });
    expect(parseAIIntent("volume 30%")).toEqual({ kind: "set-volume", value: 30 });
  });

  it("recognises mute/unmute", () => {
    expect(parseAIIntent("静音").kind).toBe("mute");
    expect(parseAIIntent("mute").kind).toBe("mute");
    expect(parseAIIntent("取消静音").kind).toBe("unmute");
    expect(parseAIIntent("unmute").kind).toBe("unmute");
  });

  it("rejects volume out of range", () => {
    expect(parseAIIntent("音量150%").kind).toBe("unknown");
    expect(parseAIIntent("音量-10%").kind).toBe("unknown");
  });
});

// ── 新增测试：导出 ────────────────────────────────────────────────────

describe("parseAIIntent — export & render", () => {
  it("recognises export/render commands", () => {
    expect(parseAIIntent("导出").kind).toBe("export");
    expect(parseAIIntent("导出项目").kind).toBe("export");
    expect(parseAIIntent("export").kind).toBe("export");
    expect(parseAIIntent("渲染").kind).toBe("render");
    expect(parseAIIntent("渲染视频").kind).toBe("render");
    expect(parseAIIntent("render video").kind).toBe("render");
  });
});

// ── 新增测试：help 函数 ───────────────────────────────────────────────

describe("getAICommandHelp", () => {
  it("returns grouped command help", () => {
    const help = getAICommandHelp();
    expect(help.length).toBeGreaterThanOrEqual(5);
    expect(help[0].group).toBe("编辑操作");
    expect(help[0].commands.length).toBeGreaterThan(0);
  });

  it("includes new command groups", () => {
    const help = getAICommandHelp();
    const groups = help.map(h => h.group);
    expect(groups).toContain("变换控制");
    expect(groups).toContain("样式设置");
    expect(groups).toContain("播放与导航");
    expect(groups).toContain("历史与导出");
  });
});

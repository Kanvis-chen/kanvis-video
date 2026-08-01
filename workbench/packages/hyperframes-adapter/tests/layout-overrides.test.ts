import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { compileLayoutOverrides, patchHyperFramesCardTimingHtml, writeLayoutOverrides } from "../src/layout-overrides.js";

const dirs: string[] = [];
afterEach(async () => Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))));

const layer = { id: "card-1", startFrame: 30, durationFrames: 90, x: 10, y: 20, width: 300, height: 200, rotation: 2, opacity: 0.8, visible: true, text: "可编辑文案" };
const derivedLayer = { ...layer, id: "card-1-split-2", sourceLayerId: "card-1", startFrame: 75, durationFrames: 45, mediaStartFrame: 75 };

describe("layout overrides", () => {
  it("synchronizes card declarations and GSAP timing with a seek-safe hard kill", () => {
    const html = `<div id="host-card-00" data-card-id="card-00" data-start="1" data-duration="10"></div>\n<script>\n`
      + `tl.fromTo('.card-host[data-card-id="card-00"]',{opacity:0},{opacity:1,duration:.34},1.000);\n`
      + `tl.from('.card[data-card-id="card-00"] .title',{opacity:0,duration:.3},1.200);\n`
      + `tl.to('.card-host[data-card-id="card-00"]',{opacity:0,duration:.36},10.660);\n</script>`;
    const patched = patchHyperFramesCardTimingHtml({
      html,
      fps: 30,
      layers: [{ id: "layer-card-00", startFrame: 90, durationFrames: 225 }],
    });
    expect(patched).toContain('data-start="3.000" data-duration="7.500"');
    expect(patched).toContain('duration:.34},3.000);');
    expect(patched).toContain('duration:.3},3.200);');
    expect(patched).toContain('duration:.36},10.140);');
    expect(patched).toContain(`tl.set('.card-host[data-card-id="card-00"]',{opacity:0},10.500);`);
    expect(patchHyperFramesCardTimingHtml({ html: patched, fps: 30, layers: [{ id: "layer-card-00", startFrame: 90, durationFrames: 225 }] })).toBe(patched);
  });

  it("compiles only controlled layout properties", () => {
    expect(compileLayoutOverrides({ editRevision: 4, layers: [layer] })).toEqual({ schemaVersion: "1", editRevision: 4, layers: [layer] });
    expect(compileLayoutOverrides({ editRevision: 5, layers: [derivedLayer] }).layers[0]).toMatchObject({
      id: "card-1-split-2", sourceLayerId: "card-1", startFrame: 75, durationFrames: 45, mediaStartFrame: 75,
    });
  });

  it("atomically writes the one controlled target and rejects arbitrary paths", async () => {
    const projectDir = await mkdtemp(path.join(tmpdir(), "vh-overrides-")); dirs.push(projectDir);
    await writeFile(path.join(projectDir, "index.html"), "<html><body><div id=\"subtitle-band\"></div></body></html>");
    const file = await writeLayoutOverrides({ projectDir, target: ".visualhyper/layout-overrides.json", editRevision: 1, layers: [layer] });
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ editRevision: 1, layers: [{ id: "card-1" }] });
    const companion = await readFile(path.join(projectDir, ".visualhyper", "layout-overrides.js"), "utf8");
    expect(companion).toContain("window.__KANVIS_LAYOUT_OVERRIDES__");
    expect(companion).toContain("window.__KANVIS_SET_EDITABLE_TEXT__");
    expect(companion).toContain("window.__KANVIS_APPLY_LAYOUT_OVERRIDES__");
    expect(companion).toContain("kanvisResolveLayerTarget");
    expect(companion).toContain('document.getElementById("host-"+short)');
    expect(companion).toContain('document.getElementById("subtitle-text")');
    expect(companion).toContain("closest(\".clip\")");
    expect(companion).toContain("range.deleteContents()");
    expect(companion).toContain('"text":"可编辑文案"');
    const html = await readFile(path.join(projectDir, "index.html"), "utf8");
    expect(html).toContain('data-kanvis-layout-overrides src=".visualhyper/layout-overrides.js"');
    await expect(writeLayoutOverrides({ projectDir, target: "index.html", editRevision: 2, layers: [layer] })).rejects.toThrow(/only be written/);
    await expect(writeLayoutOverrides({ projectDir, target: "../escape.json", editRevision: 2, layers: [layer] })).rejects.toThrow();
  });
});

# ADR-002: Caption editing, layout writeback, and fast export

## Capability and constraints

Kanvis needs a CapCut-like core interaction loop for the existing HyperFrames workbench:

- double-click the visible caption band to edit the timed caption at the playhead;
- split a selected caption or media clip at the playhead and trim either edge directly on the timeline;
- preserve the source-media in-point when a video/audio clip is moved, and advance it only when the leading edge is trimmed;
- keep caption text visible while editing, canceling, saving, and moving the band;
- persist caption and layout edits into the native project without parallel editor-only state;
- export a new MP4 quickly and reliably on Windows, including the project audio track;
- retain the HyperFrames project as the native render artifact and avoid copyleft code in the MIT product.

## Open-source review

| Candidate | Version / revision reviewed | License | Decision |
| --- | --- | --- | --- |
| CapCut official caption/export help | reviewed 2026-07-22 | Product documentation | Use as the interaction baseline only: double-click a timeline caption to edit, save corrections without a hidden shortcut, preview before export, and show export settings before saving to the device. No visual assets or product code are used. Sources: [caption correction](https://www.capcut.com/help/auto-captions-in-capcut), [desktop export](https://www.capcut.com/resource/how-to-use-capcut-on-pc). |
| OpenCut Classic | `cf5e79e919144200294fb9fed22a222592a0aeea` | MIT | Adopt interaction and command-boundary patterns plus the proven separation of timeline trim and source-media trim. Existing notice remains in `THIRD_PARTY_NOTICES.md`. No source is copied for this fix. |
| Konva editable text example / react-konva | current documentation / repository | MIT | Adopt the proven native textarea-overlay interaction: double-click to edit, explicit save/cancel, and no blank placeholder writeback. No dependency is required because Kanvis already has a DOM overlay layer. |
| OpenChatCut | `v0.1.2` product architecture reviewed | AGPL-3.0-or-later | Reject code adoption. Use only the public architectural principle that the editor and agent share one project command path and that export prefers hardware acceleration with a safe fallback. |
| Opencast Editor | current repository | Apache-2.0 | Compatible, but its lecture-cutting model does not fit an overlay-caption canvas, so no dependency is adopted. |
| HyperFrames CLI | `0.7.68` | Apache-2.0 | Keep the existing adapter. Use its supported `--gpu`, `--workers` (1-8), `--frames-cache-dir`, `--quality standard`, strict lint, and output verification extension points. Official CLI reference: https://hyperframes.app/docs/5-packages/cli |
| NVIDIA Video Codec SDK / FFmpeg NVENC | SDK 13.1 documentation reviewed 2026-07-22 | Proprietary SDK documentation / FFmpeg integration | Use HyperFrames' existing `--gpu` adapter boundary instead of adding vendor-specific commands. The workstation has an RTX 4070 Ti; encoder selection remains HyperFrames' responsibility with safe fallback. Reference: https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/ffmpeg-with-nvidia-gpu/index.html |

## Decision

Compose existing Kanvis primitives instead of adding another editor framework:

1. `visualhyper.project.json` remains the caption source of truth. Caption edits use the existing `caption.update` operation. `transcript.json` and the HyperFrames `SEGS` constant are generated projections updated by the server write path and re-synchronized before export.
2. A caption band without its own `text` field is not treated as one giant editable text layer. The canvas resolves the timed caption at the playhead and opens a native textarea populated with that caption.
3. Caption drafts are preview-only messages. Moving or canceling a caption band never sends an empty layer-text patch.
4. HyperFrames layout overrides become the adapter boundary for persisted transforms. Legacy generated IDs are resolved deterministically (`layer-card-00` → `host-card-00`, `layer-subtitle-band` → `subtitle-band`) without changing the project schema.
5. Export uses a UUID-backed unique output name per job, a project-local content-addressed frame cache, a per-run temporary directory, standard quality by default, and GPU encoding where HyperFrames can prove an encoder is usable. A missing/corrupt extracted-frame cache is cleared and retried once; failed attempts remove partial outputs.
6. The project audio track is muxed into the rendered video by the adapter after frame rendering, with video stream copy and AAC audio encoding, then verified with ffprobe. If an audible project track exists but the final MP4 has no audio stream, the job fails instead of publishing a silent file.
7. Caption editing follows one consistent completion model in both canvas and timeline: `Enter` or clicking outside saves, `Shift+Enter` inserts a line break, and `Escape` cancels. Text remains visible with the caret at the end instead of being selected and visually replaced on the first keystroke.
8. Any project content operation invalidates the rendered status immediately while retaining the previous MP4 as an explicitly labeled older export. The live preview is the current edit; the prior MP4 is never presented as if it already contained the change.
9. Export is a staged interaction rather than a destructive top-bar toggle: settings first (MP4, resolution, frame rate, quality), then an explicit progress/cancel state, followed by verified success with a download action or a recoverable failure state. Clicking the top-bar progress button cannot accidentally cancel a job.
10. Project captions gain reversible timing and split operations in the same project command/history path as text edits. A split duplicates the current text into the right segment so the user can immediately edit either half without losing words; trim handles update the selected segment's `startMs`/`endMs`.
11. Unlocked video, audio, and image layers are timing-editable by default even when older artifacts omitted those capability flags. Leading-edge trims adjust `mediaStartFrame`; ordinary moves and trailing-edge trims do not.
12. On workstations with enough CPU and memory, the adapter requests 8 HyperFrames workers explicitly while retaining GPU encoding and the content-addressed extraction cache. This removes auto-calibration uncertainty without reducing export quality; the worker count stays behind the adapter for replacement or tuning.

## Rejected alternatives

- Copying OpenChatCut implementation or visual assets: AGPL is incompatible with this MIT distribution unless the whole combined work is relicensed.
- Treating all 66 captions as one artifact-layer `text` value: it destroys timing semantics and caused the blank editor bug.
- Keeping three independently editable caption stores: drift already made the timeline, preview, and export disagree.
- Reusing a stable MP4 output filename: Windows can keep the old file open in the player, causing the final atomic rename to fail with `EPERM` after a full render.
- Deleting all render caches before every export: it avoids stale partials but loses the largest available speedup. Kanvis instead isolates per-run temporary files and reuses only the content-addressed extraction cache.

## Replacement boundary

Caption projection, layout writeback, and render/audio muxing stay behind server and HyperFrames adapter functions. The project model and UI commands do not depend on a third-party editor schema, so the preview or render engine can be replaced later without migrating user projects.

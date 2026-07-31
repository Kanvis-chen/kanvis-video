# Acceptance Criteria

## Blocking

- Output MP4 is missing, unreadable, silent when narration is expected, or has the wrong dimensions/FPS.
- Duration exceeds the configured maximum.
- Avatar or voice consent is not confirmed.
- A caption covers the face or critical content.
- Text is clipped, contains placeholder values, or contradicts the source article.
- Pronunciation changes the meaning of a name, number, or core claim.
- Avatar generation shows severe mouth, face, hand, edge, or temporal artifacts.
- Paid cost exceeds the configured ceiling.
- Downloaded provider video fails decode-check: MP4 is corrupt, truncated, missing audio at the end, or duration does not match the narration audio.

## Non-blocking warnings

- A scene remains visually unchanged for more than 12 seconds.
- Background music is absent when optional.
- Minor chroma spill is visible only at enlarged inspection.
- The video uses fewer than three visual roles but remains understandable.

## Provider download verification

Before marking a provider-generated video as downloaded and complete:

- Run `ffprobe` to confirm both video and audio streams exist.
- Check the full MP4 duration matches the narration audio duration within a 0.5-second tolerance.
- Check for truncated tails, missing audio at the end, or corruption beyond the first few seconds.
- Record the decode-check result in `work/provider-jobs.json` under `decode_check`.
- Do not rely on file size alone to confirm a successful download.

## Release report

Record file path, resolution, FPS, duration, audio presence, provider job IDs, known cost, automated checks, decode-check result, visual-review result, and warnings. Mark `publish_ready` true only when all blocking checks pass and decode-check is confirmed.

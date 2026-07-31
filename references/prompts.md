# Reusable Prompts

Copy any prompt below into a Codex task to invoke the skill. Adjust file paths and provider names as needed.

## Preview Only (10-15 seconds)

```text
Use $kanvis-article-to-video from Kanvis Video to make only a 10-15 second preview.

Inputs:
- Article: input/article.md
- Config: kanvis-video.config.json
- Portrait: input/portrait.jpg
- Voice sample: input/voice-source.mp3

Requirements:
- Validate assets before any paid API calls.
- Generate preview audio and a 10-15 second preview video.
- Record IDs and status in work/provider-jobs.json.
- Stop after preview and wait for my approval.
- Do not generate the full video.
- Do not reveal full API keys or signed URLs.
```

## Final After Approval

```text
Use $kanvis-article-to-video from Kanvis Video to continue from work/provider-jobs.json.

The preview is approved. Generate the full 1080p version.

Requirements:
- Reuse existing voice_id and asset_id values when the source has not changed.
- Do not reclone the voice or re-upload the portrait unless required.
- Download to output/video.mp4.
- Decode-check the full MP4, not just the first few seconds.
- Run quality-check.mjs and open Kanvis Studio.
- Update work/provider-jobs.json.
```

## Batch Previews

```text
Use $kanvis-article-to-video from Kanvis Video for batch preview production.

Inputs:
- Articles: input/articles/*.md
- Config: kanvis-video.config.json
- Portrait: input/portrait.jpg
- Voice sample: input/voice-source.mp3

Requirements:
- Create one independent state record per article in work/provider-jobs.json.
- Generate previews only (10-15 seconds each).
- Put preview videos in output/previews/.
- Create output/preview-review.md with paths, durations, video IDs, and review notes.
- Do not generate any full videos until I approve specific previews.
- Do not reclone the voice for each article; reuse the same voice_id.
```

## Local Zero-Cost Mode

```text
Use $kanvis-article-to-video from Kanvis Video to turn this article into a video project using local models only.

Inputs:
- Article: input/article.md
- Config: kanvis-video.config.json

Requirements:
- Use provider "local" with CosyVoice 3.0 for TTS.
- Use Wav2Lip or LatentSync for lip-sync.
- paid_calls must be "off"; do not call any paid cloud API.
- Generate a 10-15 second preview first, then wait for approval.
- Run quality-check.mjs and open Kanvis Studio after the final render.
```

## Faceless Visual Mode

```text
Use $kanvis-article-to-video from Kanvis Video to turn this article into a faceless visual video.

Inputs:
- Article: input/article.md
- Config: kanvis-video.config.json

Requirements:
- Use presenter_mode "none"; no human or avatar presenter.
- Use semantic visual roles (comparison, process, number, evidence, hierarchy, checklist, interface).
- Generate narration with CosyVoice or the configured TTS provider.
- Build information graphics, charts, and cards from the article content.
- Run quality-check.mjs and open Kanvis Studio after the final render.
```

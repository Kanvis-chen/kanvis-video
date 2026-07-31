# API Facts

Last reviewed: 2026-07-27

Use this file as a compact factual baseline. If a task depends on exact request fields, pricing, model availability, or provider limits, verify against official provider documentation before coding or running paid requests.

## MiniMax Overseas Voice Clone

Official docs:

- https://platform.minimax.io/docs/guides/speech-voice-clone
- https://platform.minimax.io/docs/api-reference/voice-cloning-clone
- https://platform.minimax.io/docs/api-reference/speech-t2a-http

Workflow facts used by this skill:

- Source voice files are uploaded through `/v1/files/upload`.
- Voice cloning is created through `/v1/voice_clone`.
- Text-to-audio generation can use `/v1/t2a_v2`.
- Source voice audio should be MP3, M4A, or WAV.
- Source voice audio should be at least 10 seconds and at most 5 minutes.
- Source voice audio should be 20 MB or less.
- Optional prompt audio should be under 8 seconds and paired with exact transcript text.
- Unused cloned voices may be deleted after a short retention window; use or verify the voice soon after cloning.

Recommended production behavior:

- Keep source audio clean: single speaker, no music, no heavy reverb, no unstable volume.
- Generate a short test before producing long narration.
- Keep a stable `voice_id` per speaker when reuse is intended.
- Do not store API keys, Authorization headers, or temporary download URLs in state files.

Model selection:

- `speech-2.8-hd`: higher quality, slower, suitable for final narration.
- `speech-2.8-turbo`: faster, suitable for batch previews and rapid testing.

## HeyGen Image-to-Video and Assets

Official docs:

- https://developers.heygen.com/image-to-video
- https://developers.heygen.com/assets
- https://developers.heygen.com/docs/pricing

Workflow facts used by this skill:

- Assets can be uploaded through the HeyGen Assets API.
- Image-to-Video can be driven by an uploaded image asset and a custom uploaded audio asset.
- Use `audio_asset_id` when the narration is generated outside HeyGen (MiniMax, CosyVoice, or any external TTS).
- Do not use HeyGen `script + voice_id` when the intended voice is externally cloned narration, unless the user explicitly changes strategy. Switching to `script + voice_id` overwrites the cloned voice similarity.
- Normal asset uploads have a size limit of 32 MB or less; large files may need a direct-upload or provider-specific large-file flow.
- Video jobs should be polled by `video_id`; a timeout is not the same as a failed job.
- Signed download URLs expire; refetch job status or asset metadata instead of creating a new paid job when a URL expires.

Recommended production behavior:

- Generate a 10-15 second preview first, usually at lower resolution (720p).
- Generate full 1080p only after explicit preview approval.
- Download finished videos immediately enough to avoid expired links.
- Decode-check the full MP4 after download; do not rely only on file size or the first few seconds.
- Use `Image-to-Video` for single tests; use Photo Avatar only for fixed-account long-term production after validation.

## Local CosyVoice 3.0

Official repo:

- https://github.com/FunAudioLLM/CosyVoice

Workflow facts used by this skill:

- Model: `cosyvoice3`.
- Prompt audio must be 16-30 seconds at 24 kHz mono, 30 seconds or shorter.
- Prompt text should include the instruction prefix `You are a helpful assistant.<|endofprompt|>`.
- CPU inference works but is slow; prefer CUDA PyTorch (cu121) when available.
- This adapter clones voice only; use HeyGen, Wav2Lip, or LatentSync for mouth-synced avatar footage.

Hardware profiles:

| Profile | Minimum | Use case |
|---------|---------|----------|
| CPU | 8-core CPU, 16 GB RAM | Text-to-speech testing |
| Preview | RTX 3060 6 GB | 10-15 second preview |
| Standard | RTX 4070 12 GB | Full-length narration |
| High | RTX 4090 24 GB | Batch production |

## Local Lip-Sync Models

### Wav2Lip

- Classic lip-sync model, stable quality, lower hardware requirements.
- Input: face image + audio → output: lip-synced video.

### LatentSync

- Newer lip-sync model, better quality, higher GPU requirements.
- 1080p 25-second segment uses approximately 1.86 GB VRAM.
- Use `chunk-seconds 12` to avoid OOM on 1080p segments.
- 26 segments aligned with 26 audio segments, total ~50 minutes on RTX 4070.

## Pricing And Availability

- Do not hard-code historical prices in automation.
- Before large batches, ask the user to confirm current provider pricing, account limits, and quota.
- Treat network calls to MiniMax, HeyGen, or any cloud provider as paid or potentially billable external actions unless the user says otherwise.
- Local models (CosyVoice, Wav2Lip, LatentSync) are free of per-call cost but require hardware investment.

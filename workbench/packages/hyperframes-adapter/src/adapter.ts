import { randomUUID } from "node:crypto";
import { mkdir, rm, stat, unlink } from "node:fs/promises";
import { availableParallelism, totalmem } from "node:os";
import path from "node:path";

import { ffmpegExecutable, ffprobeExecutable, npxArguments, npxExecutable, runCommand, type CommandResult } from "./command.js";

export type HyperFramesQuality = "draft" | "standard" | "high";

export type HyperFramesCheck = {
  command: "lint" | "check";
  ok: boolean;
  output: unknown;
  stderr: string;
};

export type HyperFramesInspection = {
  ok: boolean;
  projectDir: string;
  checks: HyperFramesCheck[];
};

export type VerifiedVideo = {
  filePath: string;
  sizeBytes: number;
  durationSeconds: number;
  formatName: string;
  hasAudio?: boolean;
};

function parseJsonOutput(output: string): unknown {
  const firstObject = output.indexOf("{");
  const firstArray = output.indexOf("[");
  const start = firstObject < 0 ? firstArray : firstArray < 0 ? firstObject : Math.min(firstObject, firstArray);
  const end = Math.max(output.lastIndexOf("}"), output.lastIndexOf("]"));
  if (start < 0 || end < start) throw new Error("HyperFrames command did not return JSON.");
  return JSON.parse(output.slice(start, end + 1));
}

export function hyperFramesArgs(command: string, projectDir: string, extra: string[] = []): string[] {
  return ["--yes", "--prefer-offline", "hyperframes", command, projectDir, ...extra];
}

export function isRecoverableFrameRenderFailure(result: CommandResult): boolean {
  const output = `${result.stdout}\n${result.stderr}`;
  return /captured 0 of expected|coverage 0(?:\.0+)?%|"totalFramesExtracted"\s*:\s*0/i.test(output)
    || /captured-frames[\s\S]{0,500}(?:no such file|enoent)|(?:no such file|enoent)[\s\S]{0,500}captured-frames/i.test(output);
}

export function recommendedHyperFramesWorkers(
  logicalProcessors = availableParallelism(),
  memoryBytes = totalmem(),
): number {
  const memoryGiB = memoryBytes / (1024 ** 3);
  if (logicalProcessors >= 16 && memoryGiB >= 16) return 8;
  if (logicalProcessors >= 8 && memoryGiB >= 8) return 4;
  return Math.max(1, Math.min(2, Math.floor(logicalProcessors / 2)));
}

async function removeFileIfPresent(filePath: string): Promise<void> {
  await unlink(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

async function runHyperFramesJson(command: HyperFramesCheck["command"], projectDir: string, signal?: AbortSignal): Promise<HyperFramesCheck> {
  const result = await runCommand(npxExecutable(), npxArguments(hyperFramesArgs(command, projectDir, ["--json"])), {
    cwd: projectDir,
    ...(signal ? { signal } : {}),
  });
  let output: unknown = null;
  try {
    output = parseJsonOutput(result.stdout);
  } catch {
    output = { raw: result.stdout.trim() };
  }
  return { command, ok: result.exitCode === 0, output, stderr: result.stderr.trim() };
}

export async function inspectHyperFramesProject(projectDirInput: string, signal?: AbortSignal): Promise<HyperFramesInspection> {
  const projectDir = path.resolve(projectDirInput);
  const entry = await stat(path.join(projectDir, "index.html")).catch(() => null);
  if (!entry?.isFile()) throw new Error(`HyperFrames project is missing index.html: ${projectDir}`);
  const checks: HyperFramesCheck[] = [];
  for (const command of ["lint", "check"] as const) {
    checks.push(await runHyperFramesJson(command, projectDir, signal));
    if (!checks.at(-1)?.ok) break;
  }
  return { ok: checks.every((check) => check.ok), projectDir, checks };
}

export async function lintHyperFramesProject(projectDirInput: string, signal?: AbortSignal): Promise<HyperFramesInspection> {
  const projectDir = path.resolve(projectDirInput);
  const entry = await stat(path.join(projectDir, "index.html")).catch(() => null);
  if (!entry?.isFile()) throw new Error(`HyperFrames project is missing index.html: ${projectDir}`);
  const check = await runHyperFramesJson("lint", projectDir, signal);
  return { ok: check.ok, projectDir, checks: [check] };
}

export async function renderHyperFramesProject(input: {
  projectDir: string;
  outputFile: string;
  quality?: HyperFramesQuality;
  fps?: 24 | 30 | 60;
  variables?: Record<string, string | number | boolean>;
  gpu?: boolean;
  signal?: AbortSignal;
  onOutput?: (stream: "stdout" | "stderr", text: string) => void;
}): Promise<CommandResult> {
  const projectDir = path.resolve(input.projectDir);
  const outputFile = path.resolve(input.outputFile);
  const extractCacheDir = path.join(projectDir, ".visualhyper", "extract-cache");
  await mkdir(extractCacheDir, { recursive: true });
  const extra = [
    "--output", outputFile,
    "--quality", input.quality ?? "standard",
    "--fps", String(input.fps ?? 30),
    "--workers", String(recommendedHyperFramesWorkers()),
    "--frames-cache-dir", extractCacheDir,
    "--strict",
  ];
  if (input.gpu !== false) extra.push("--gpu");
  if (input.variables && Object.keys(input.variables).length > 0) {
    extra.push("--variables", JSON.stringify(input.variables), "--strict-variables");
  }
  const args = hyperFramesArgs("render", projectDir, extra);
  const runAttempt = async (): Promise<CommandResult> => {
    const renderTempDir = path.join(projectDir, ".visualhyper", "temp", `render-${randomUUID()}`);
    await mkdir(renderTempDir, { recursive: true });
    try {
      return await runCommand(npxExecutable(), npxArguments(args), {
        cwd: projectDir,
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.onOutput ? { onOutput: input.onOutput } : {}),
        maxOutputBytes: 8 * 1024 * 1024,
        env: { TEMP: renderTempDir, TMP: renderTempDir, TMPDIR: renderTempDir, HYPERFRAMES_EXTRACT_CACHE_DIR: extractCacheDir },
      });
    } finally {
      await rm(renderTempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  let result = await runAttempt();
  if (result.exitCode !== 0 && !input.signal?.aborted && isRecoverableFrameRenderFailure(result)) {
    input.onOutput?.("stderr", "\n[Kanvis] 检测到损坏或缺失的帧缓存，正在清理后自动重试一次。\n");
    await Promise.all([
      rm(extractCacheDir, { recursive: true, force: true }),
      removeFileIfPresent(outputFile),
    ]);
    await mkdir(extractCacheDir, { recursive: true });
    result = await runAttempt();
  }
  if (result.exitCode !== 0) throw new Error(`HyperFrames render failed (${result.exitCode}): ${result.stderr.trim() || result.stdout.trim()}`);
  return result;
}

export async function muxAudioTrack(input: {
  videoFile: string;
  audioFile: string;
  outputFile: string;
  startMs?: number;
  durationMs?: number;
  volume?: number;
  signal?: AbortSignal;
}): Promise<CommandResult> {
  const videoFile = path.resolve(input.videoFile);
  const audioFile = path.resolve(input.audioFile);
  const outputFile = path.resolve(input.outputFile);
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", videoFile];
  if ((input.startMs ?? 0) > 0) args.push("-itsoffset", String(input.startMs! / 1_000));
  args.push("-i", audioFile, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k");
  if (input.volume !== undefined && input.volume !== 1) args.push("-filter:a", `volume=${Math.max(0, input.volume)}`);
  if (input.durationMs && input.durationMs > 0) args.push("-t", String(input.durationMs / 1_000));
  args.push("-shortest", "-movflags", "+faststart", outputFile);
  const result = await runCommand(ffmpegExecutable(), args, {
    cwd: path.dirname(outputFile),
    ...(input.signal ? { signal: input.signal } : {}),
    maxOutputBytes: 2 * 1024 * 1024,
  });
  if (result.exitCode !== 0) throw new Error(`FFmpeg audio mux failed (${result.exitCode}): ${result.stderr.trim() || result.stdout.trim()}`);
  return result;
}

/**
 * 导出格式：
 * - mp4（默认）：H.264 + AAC，最大兼容性
 * - webm：VP9 + Opus，开放格式，适合网页
 * - gif：动画 GIF，无声，适合社交媒体
 * - prores：Apple ProRes 422，适合后期剪辑
 */
export type ExportFormat = "mp4" | "webm" | "gif" | "prores";

export const EXPORT_FORMAT_EXTENSIONS: Record<ExportFormat, string> = {
  mp4: ".mp4",
  webm: ".webm",
  gif: ".gif",
  prores: ".mov",
};

export const EXPORT_FORMAT_MIME_TYPES: Record<ExportFormat, string> = {
  mp4: "video/mp4",
  webm: "video/webm",
  gif: "image/gif",
  prores: "video/quicktime",
};

/**
 * 将渲染好的视频文件转码为指定格式。
 * 用于多格式导出：在 MP4 渲染完成后，转码为 WebM/GIF/ProRes。
 */
export async function transcodeVideo(input: {
  sourceFile: string;
  outputFile: string;
  format: ExportFormat;
  signal?: AbortSignal;
}): Promise<CommandResult> {
  const sourceFile = path.resolve(input.sourceFile);
  const outputFile = path.resolve(input.outputFile);
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", sourceFile];
  switch (input.format) {
    case "mp4":
      args.push("-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart");
      break;
    case "webm":
      args.push("-c:v", "libvpx-vp9", "-deadline", "good", "-cpu-used", "2", "-crf", "32", "-b:v", "0", "-row-mt", "1", "-c:a", "libopus", "-b:a", "128k");
      break;
    case "gif":
      // GIF：先调色板再转，避免色彩失真
      args.push("-filter_complex", "[0:v]split[a][b];[a]palettegen=max_colors=256[p];[b][p]paletteuse=dither=bayer:bayer_scale=3", "-loop", "0");
      break;
    case "prores":
      args.push("-c:v", "prores_ks", "-profile:v", "2", "-pix_fmt", "yuv422p10le", "-c:a", "pcm_s16le");
      break;
  }
  args.push(outputFile);
  const result = await runCommand(ffmpegExecutable(), args, {
    cwd: path.dirname(outputFile),
    ...(input.signal ? { signal: input.signal } : {}),
    maxOutputBytes: 4 * 1024 * 1024,
  });
  if (result.exitCode !== 0) throw new Error(`FFmpeg ${input.format} transcode failed (${result.exitCode}): ${result.stderr.trim() || result.stdout.trim()}`);
  return result;
}

/**
 * 多音频轨道混音（BUG-03 修复）。
 * 用 FFmpeg amix filter 将多个音频源混合成一条音轨，再与视频合成。
 * 每个音频源支持独立的 startMs（偏移）、volume（音量）、fadeInMs/fadeOutMs（淡入淡出）。
 */
export async function muxMultipleAudioTracks(input: {
  videoFile: string;
  audioSources: Array<{
    filePath: string;
    startMs: number;
    durationMs: number;
    volume: number;
    fadeInMs?: number;
    fadeOutMs?: number;
    speed?: number;
  }>;
  outputFile: string;
  totalDurationMs?: number;
  signal?: AbortSignal;
}): Promise<CommandResult> {
  const videoFile = path.resolve(input.videoFile);
  const outputFile = path.resolve(input.outputFile);
  if (input.audioSources.length === 0) {
    // 无音频源时直接复制视频
    const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", videoFile, "-c", "copy", "-movflags", "+faststart", outputFile];
    const result = await runCommand(ffmpegExecutable(), args, { cwd: path.dirname(outputFile), ...(input.signal ? { signal: input.signal } : {}), maxOutputBytes: 2 * 1024 * 1024 });
    if (result.exitCode !== 0) throw new Error(`FFmpeg copy failed (${result.exitCode}): ${result.stderr.trim()}`);
    return result;
  }
  if (input.audioSources.length === 1) {
    // 单音频源走原有的单轨逻辑
    const src = input.audioSources[0]!;
    return muxAudioTrack({
      videoFile, audioFile: src.filePath, outputFile,
      startMs: src.startMs, durationMs: src.durationMs, volume: src.volume,
      ...(input.signal ? { signal: input.signal } : {}),
    });
  }
  // 多音频源：用 filter_complex amix 混合
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", videoFile];
  // 为每个音频源添加输入
  for (const src of input.audioSources) {
    args.push("-i", path.resolve(src.filePath));
  }
  // 构建 filter_complex
  const filterParts: string[] = [];
  const mixLabels: string[] = [];
  input.audioSources.forEach((src, index) => {
    const inputLabel = `${index + 1}:a`; // 0 是视频
    const parts: string[] = [];
    // 变速（atempo，FFmpeg 要求 0.5-2.0，超出范围用链式 atempo）
    const speed = src.speed ?? 1;
    if (speed !== 1 && speed > 0) {
      let remaining = speed;
      while (remaining > 2) { parts.push(`atempo=2`); remaining /= 2; }
      while (remaining < 0.5) { parts.push(`atempo=0.5`); remaining /= 0.5; }
      if (remaining !== 1) parts.push(`atempo=${remaining.toFixed(4)}`);
    }
    // 音量调整
    if (src.volume !== 1 && src.volume !== undefined) {
      parts.push(`volume=${Math.max(0, src.volume)}`);
    }
    // 淡入淡出
    const fadeInSec = (src.fadeInMs ?? 0) / 1_000;
    const fadeOutSec = (src.fadeOutMs ?? 0) / 1_000;
    const durationSec = src.durationMs / 1_000;
    if (fadeInSec > 0) {
      parts.push(`fade=t=in:st=0:d=${fadeInSec.toFixed(3)}`);
    }
    if (fadeOutSec > 0 && durationSec > fadeOutSec) {
      parts.push(`fade=t=out:st=${(durationSec - fadeOutSec).toFixed(3)}:d=${fadeOutSec.toFixed(3)}`);
    }
    // 延迟（startMs 偏移）
    const delaySec = src.startMs / 1_000;
    if (delaySec > 0) {
      parts.push(`adelay=${Math.round(delaySec * 1_000)}|${Math.round(delaySec * 1_000)}`);
    }
    const label = `a${index}`;
    if (parts.length > 0) {
      filterParts.push(`[${inputLabel}]${parts.join(",")}[${label}]`);
    } else {
      // 无 filter 时直接引用输入
      filterParts.push(`[${inputLabel}]anull[${label}]`);
    }
    mixLabels.push(`[${label}]`);
  });
  // amix 混合所有音频
  filterParts.push(`${mixLabels.join("")}amix=inputs=${input.audioSources.length}:duration=longest:normalize=0[aout]`);
  const filterComplex = filterParts.join(";");
  args.push("-filter_complex", filterComplex, "-map", "0:v:0", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k");
  if (input.totalDurationMs && input.totalDurationMs > 0) {
    args.push("-t", String(input.totalDurationMs / 1_000));
  }
  args.push("-shortest", "-movflags", "+faststart", outputFile);
  const result = await runCommand(ffmpegExecutable(), args, {
    cwd: path.dirname(outputFile),
    ...(input.signal ? { signal: input.signal } : {}),
    maxOutputBytes: 4 * 1024 * 1024,
  });
  if (result.exitCode !== 0) throw new Error(`FFmpeg multi-track audio mix failed (${result.exitCode}): ${result.stderr.trim() || result.stdout.trim()}`);
  return result;
}

export async function verifyRenderedVideo(filePathInput: string, signal?: AbortSignal): Promise<VerifiedVideo> {
  const filePath = path.resolve(filePathInput);
  const info = await stat(filePath).catch(() => null);
  if (!info?.isFile() || info.size < 1_024) throw new Error(`Rendered video is missing or implausibly small: ${filePath}`);
  const result = await runCommand(ffprobeExecutable(), [
    "-v", "error",
    "-show_entries", "format=duration,format_name:stream=codec_type",
    "-of", "json",
    filePath,
  ], { cwd: path.dirname(filePath), ...(signal ? { signal } : {}) });
  if (result.exitCode !== 0) throw new Error(`ffprobe could not decode rendered video: ${result.stderr.trim()}`);
  const parsed = parseJsonOutput(result.stdout) as { format?: { duration?: string; format_name?: string }; streams?: Array<{ codec_type?: string }> };
  const durationSeconds = Number(parsed.format?.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("Rendered video has no positive duration.");
  return { filePath, sizeBytes: info.size, durationSeconds, formatName: parsed.format?.format_name ?? "unknown", hasAudio: parsed.streams?.some((stream) => stream.codec_type === "audio") ?? false };
}

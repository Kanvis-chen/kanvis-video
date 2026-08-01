import { randomUUID } from "node:crypto";
import { mkdir, stat, unlink } from "node:fs/promises";
import path from "node:path";

import type { Job, VisualArtifact } from "@visualhyper/core";
import {
  lintHyperFramesProject,
  muxAudioTrack,
  muxMultipleAudioTracks,
  renderHyperFramesProject,
  transcodeVideo,
  verifyRenderedVideo,
  EXPORT_FORMAT_EXTENSIONS,
  EXPORT_FORMAT_MIME_TYPES,
  type ExportFormat,
  type HyperFramesInspection,
  type VerifiedVideo,
} from "@visualhyper/hyperframes-adapter";

import { ArtifactStore } from "./artifact-store.js";
import { syncProjectCaptionProjection } from "./caption-projection.js";
import { assertPathInside } from "./paths.js";
import { ProjectStore } from "./project-store.js";

export type RenderExecutor = {
  inspect: (projectDir: string, signal?: AbortSignal) => Promise<HyperFramesInspection>;
  render: (input: {
    projectDir: string;
    outputFile: string;
    quality: "draft" | "standard" | "high";
    variables?: Record<string, string | number | boolean>;
    signal?: AbortSignal;
    onOutput?: (stream: "stdout" | "stderr", text: string) => void;
  }) => Promise<unknown>;
  verify: (filePath: string, signal?: AbortSignal) => Promise<VerifiedVideo>;
  muxAudio?: (input: {
    videoFile: string; audioFile: string; outputFile: string; startMs?: number; durationMs?: number; volume?: number; signal?: AbortSignal;
  }) => Promise<unknown>;
  muxMultipleAudio?: (input: {
    videoFile: string;
    audioSources: Array<{ filePath: string; startMs: number; durationMs: number; volume: number; fadeInMs?: number; fadeOutMs?: number; speed?: number }>;
    outputFile: string;
    totalDurationMs?: number;
    signal?: AbortSignal;
  }) => Promise<unknown>;
  transcode?: (input: {
    sourceFile: string; outputFile: string; format: ExportFormat; signal?: AbortSignal;
  }) => Promise<unknown>;
};

const defaultExecutor: RenderExecutor = {
  inspect: lintHyperFramesProject,
  render: renderHyperFramesProject,
  verify: verifyRenderedVideo,
  muxAudio: muxAudioTrack,
  muxMultipleAudio: muxMultipleAudioTracks,
  transcode: transcodeVideo,
};

type ProjectAudioSource = { filePath: string; startMs: number; durationMs: number; volume: number; fadeInMs?: number; fadeOutMs?: number; speed?: number };

export class RenderJobManager {
  private readonly projectStore: ProjectStore;
  private readonly artifactStore: ArtifactStore;
  private readonly executor: RenderExecutor;
  private readonly controllers = new Map<string, AbortController>();
  private readonly runs = new Map<string, Promise<Job>>();
  // 渲染队列：并发 1，排队 N。替代原单实例锁（throw "already running"）。
  private readonly queue: Array<{ jobId: string; run: () => Promise<Job> }> = [];
  private running = false;

  constructor(input: { projectStore: ProjectStore; artifactStore: ArtifactStore; executor?: RenderExecutor }) {
    this.projectStore = input.projectStore;
    this.artifactStore = input.artifactStore;
    this.executor = input.executor ?? defaultExecutor;
  }

  async recover(): Promise<void> {
    await this.projectStore.recoverInterruptedJobs();
    const project = await this.projectStore.load();
    const hasActiveRender = project.jobs.some((job) => job.type === "render" && ["queued", "running"].includes(job.status));
    const resolved = await this.artifactStore.load();
    if (resolved?.artifact.status === "rendering" && !hasActiveRender) {
      await this.artifactStore.update((artifact) => ({ ...artifact, status: "preview-ready", updatedAt: new Date().toISOString() }));
    }
  }

  async start(quality: "draft" | "standard" | "high" = "standard", format: ExportFormat = "mp4"): Promise<Job> {
    const project = await this.projectStore.load();
    await syncProjectCaptionProjection(this.projectStore.projectDir, project);
    const resolved = await this.artifactStore.load();
    if (!resolved) throw new Error("No Kanvis video project is available to render.");
    if (!resolved.artifact.capabilities.render) throw new Error("This video project does not support rendering.");
    if (!resolved.artifact.compositionId) throw new Error("The video project has no HyperFrames composition id.");
    await this.artifactStore.synchronizeEngineHtmlLayerTiming();

    const jobId = `render-${randomUUID()}`;
    // Artifact output paths are resolved relative to the native engine project.
    // Keep renders inside that directory so persisted paths never need `..`.
    const outputDir = assertPathInside(
      this.projectStore.projectDir,
      path.join(resolved.engineProjectDir, ".visualhyper", "renders"),
    );
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:.]/g, "");
    const ext = EXPORT_FORMAT_EXTENSIONS[format];
    const outputFile = assertPathInside(outputDir, path.join(
      outputDir,
      `${resolved.artifact.artifactId}-e${resolved.artifact.editRevision}-${stamp}-${jobId.slice("render-".length)}${ext}`,
    ));
    const job: Job = {
      id: jobId,
      type: "render",
      status: "queued",
      progress: 0,
      message: this.running ? "排队中（前一个渲染完成后再开始）" : "等待渲染",
      artifactId: resolved.artifact.artifactId,
      outputFile,
    };
    await this.projectStore.upsertJob(job);
    const controller = new AbortController();
    this.controllers.set(jobId, controller);
    const audioSources = await this.resolveAudioSources(project);
    const run = () => this.run(job, resolved.artifact, resolved.engineProjectDir, outputFile, quality, format, audioSources, controller)
      .finally(() => {
        this.controllers.delete(jobId);
        this.runs.delete(jobId);
      });
    // 入队（不立即执行），由 drainQueue 调度
    this.queue.push({ jobId, run });
    this.drainQueue();
    return job;
  }

  /**
   * 渲染队列调度器：并发 1。前一个完成后自动启动下一个排队任务。
   * 替代原 throw "A Kanvis render is already running" 的硬阻塞行为。
   */
  private drainQueue(): void {
    if (this.running) return;
    const next = this.queue.shift();
    if (!next) return;
    this.running = true;
    const promise = next.run();
    this.runs.set(next.jobId, promise);
    void promise.finally(() => {
      this.running = false;
      this.drainQueue();
    });
  }

  async wait(jobId: string): Promise<Job | undefined> {
    return this.runs.get(jobId);
  }

  async cancel(jobId: string): Promise<boolean> {
    const controller = this.controllers.get(jobId);
    if (!controller) return false;
    controller.abort(new Error("用户取消了渲染。"));
    return true;
  }

  private async run(
    queued: Job,
    sourceArtifact: VisualArtifact,
    engineProjectDir: string,
    outputFile: string,
    quality: "draft" | "standard" | "high",
    format: ExportFormat,
    audioSources: ProjectAudioSource[],
    controller: AbortController,
  ): Promise<Job> {
    const startedAt = new Date().toISOString();
    let job: Job = { ...queued, status: "running", progress: 0.05, message: "检查 HyperFrames 项目", startedAt };
    const hasAudio = audioSources.length > 0;
    const hasTranscode = format !== "mp4" && Boolean(this.executor.transcode);
    // 当需要转码时，先渲染到中间 MP4 文件，再转码为目标格式
    const intermediateExt = hasTranscode ? ".mp4" : EXPORT_FORMAT_EXTENSIONS[format];
    const finalOutputFile = outputFile;
    const renderOutputFile = hasTranscode
      ? outputFile.replace(/\.[^.]+$/, intermediateExt)
      : outputFile;
    const videoOnlyFile = hasAudio && (this.executor.muxAudio || this.executor.muxMultipleAudio)
      ? renderOutputFile.replace(/\.mp4$/i, ".video-only.mp4")
      : renderOutputFile;
    await this.projectStore.upsertJob(job);
    try {
      const inspection = await this.executor.inspect(engineProjectDir, controller.signal);
      if (!inspection.ok) throw new Error("HyperFrames lint、validate 或 inspect 未通过。请先修复项目错误。");
      job = { ...job, progress: 0.18, message: "正在渲染视频" };
      await this.projectStore.upsertJob(job);
      await this.artifactStore.update((current) => {
        if (current.editRevision !== sourceArtifact.editRevision) return current;
        const { error: _previousError, ...withoutError } = current;
        return { ...withoutError, status: "rendering", updatedAt: new Date().toISOString() };
      });
      let persistedProgress = 0.18;
      if (hasAudio && !this.executor.muxAudio && !this.executor.muxMultipleAudio) {
        throw new Error("当前渲染执行器不支持项目音轨合成，已停止导出以避免生成无声视频。");
      }
      await this.executor.render({
        projectDir: engineProjectDir,
        outputFile: videoOnlyFile,
        quality,
        variables: Object.fromEntries(
          sourceArtifact.capabilities.editableParameters
            .filter((parameter) => parameter.value !== null && parameter.type !== "asset")
            .map((parameter) => [parameter.id, parameter.value as string | number | boolean]),
        ),
        signal: controller.signal,
        onOutput: (_stream, text) => {
          // 优先匹配百分比（HyperFrames CLI 标准输出）
          const matches = [...text.matchAll(/(\d{1,3}(?:\.\d+)?)\s*%/g)];
          const percent = Number(matches.at(-1)?.[1]);
          if (Number.isFinite(percent)) {
            const progress = Math.min(0.9, 0.18 + percent / 100 * 0.72);
            if (progress - persistedProgress < 0.1) return;
            persistedProgress = progress;
            job = { ...job, progress, message: `正在渲染视频 · ${Math.round(percent)}%` };
            void this.projectStore.upsertJob(job);
            return;
          }
          // Fallback：匹配帧数进度（如 "frame=  123/450"）
          const frameMatch = text.match(/frame=\s*(\d+)\s*\/\s*(\d+)/);
          if (frameMatch) {
            const current = Number(frameMatch[1]);
            const total = Number(frameMatch[2]);
            if (total > 0 && current <= total) {
              const ratio = current / total;
              const progress = Math.min(0.9, 0.18 + ratio * 0.72);
              if (progress - persistedProgress < 0.05) return;
              persistedProgress = progress;
              job = { ...job, progress, message: `正在渲染视频 · 帧 ${current}/${total}` };
              void this.projectStore.upsertJob(job);
              return;
            }
          }
          // Fallback：匹配时间进度（如 "time=00:01:23" 配合已知总时长）
          const timeMatch = text.match(/time=\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
          if (timeMatch) {
            const seconds = Number(timeMatch[1]) * 3600 + Number(timeMatch[2]) * 60 + Number(timeMatch[3]);
            // 粗略推进进度（无总时长时只推进小步）
            const progress = Math.min(0.88, persistedProgress + 0.02);
            if (progress - persistedProgress < 0.05) return;
            persistedProgress = progress;
            job = { ...job, progress, message: `正在渲染视频 · ${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}` };
            void this.projectStore.upsertJob(job);
          }
        },
      });
      if (hasAudio) {
        job = { ...job, progress: 0.91, message: audioSources.length > 1 ? `正在混音 ${audioSources.length} 条音轨` : "正在合成原声" };
        await this.projectStore.upsertJob(job);
        try {
          if (audioSources.length > 1 && this.executor.muxMultipleAudio) {
            // 多音频轨道：用 amix 混音
            const totalDurationMs = sourceArtifact.canvas
              ? Math.round(sourceArtifact.canvas.durationFrames / sourceArtifact.canvas.fps * 1_000)
              : undefined;
            await this.executor.muxMultipleAudio({
              videoFile: videoOnlyFile,
              audioSources: audioSources.map((src) => ({
                filePath: src.filePath,
                startMs: src.startMs,
                durationMs: src.durationMs,
                volume: src.volume,
                ...(src.fadeInMs !== undefined ? { fadeInMs: src.fadeInMs } : {}),
                ...(src.fadeOutMs !== undefined ? { fadeOutMs: src.fadeOutMs } : {}),
                ...(src.speed !== undefined ? { speed: src.speed } : {}),
              })),
              outputFile: renderOutputFile,
              ...(totalDurationMs !== undefined ? { totalDurationMs } : {}),
              signal: controller.signal,
            });
          } else if (this.executor.muxAudio) {
            // 单音频轨道：走原有逻辑
            const src = audioSources[0]!;
            await this.executor.muxAudio({
              videoFile: videoOnlyFile,
              audioFile: src.filePath,
              outputFile: renderOutputFile,
              startMs: src.startMs,
              durationMs: src.durationMs,
              volume: src.volume,
              signal: controller.signal,
            });
          }
        } finally {
          if (videoOnlyFile !== renderOutputFile) await unlink(videoOnlyFile).catch(() => undefined);
        }
      }
      job = { ...job, progress: 0.93, message: "正在验证输出" };
      await this.projectStore.upsertJob(job);
      const verified = await this.executor.verify(renderOutputFile, controller.signal);
      if (hasAudio && verified.hasAudio !== true) {
        throw new Error("最终视频未检测到音频轨道，已停止交付以避免生成无声视频。");
      }
      let finalFilePath = verified.filePath;
      // 多格式转码：MP4 → WebM/GIF/ProRes
      if (hasTranscode && this.executor.transcode) {
        job = { ...job, progress: 0.96, message: `正在转码为 ${format.toUpperCase()}` };
        await this.projectStore.upsertJob(job);
        await this.executor.transcode({
          sourceFile: verified.filePath,
          outputFile: finalOutputFile,
          format,
          signal: controller.signal,
        });
        // GIF 无音频，跳过音频校验；其他格式重新验证
        if (format !== "gif") {
          const reverified = await this.executor.verify(finalOutputFile, controller.signal);
          finalFilePath = reverified.filePath;
        } else {
          finalFilePath = finalOutputFile;
        }
        // 删除中间 MP4 文件
        if (verified.filePath !== finalOutputFile) await unlink(verified.filePath).catch(() => undefined);
      }
      const relativeOutput = path.relative(engineProjectDir, finalFilePath).split(path.sep).join("/");
      const mimeType = EXPORT_FORMAT_MIME_TYPES[format];
      let currentRender = true;
      await this.artifactStore.update((current) => {
        currentRender = current.editRevision === sourceArtifact.editRevision;
        if (!currentRender) return { ...current, status: "preview-ready", updatedAt: new Date().toISOString() };
        return {
          ...current,
          status: "rendered",
          outputs: [
            ...current.outputs.filter((output) => output.kind !== "video"),
            { kind: "video" as const, relativePath: relativeOutput, mimeType },
          ],
          updatedAt: new Date().toISOString(),
        };
      });
      job = { ...job, status: "succeeded", progress: 1, message: currentRender
        ? `视频已导出 · ${verified.durationSeconds.toFixed(1)} 秒`
        : `视频已导出但布局已更新，输出已标记过期 · ${verified.durationSeconds.toFixed(1)} 秒`, finishedAt: new Date().toISOString() };
      await this.projectStore.upsertJob(job);
      return job;
    } catch (error) {
      await Promise.all([
        unlink(finalOutputFile).catch(() => undefined),
        ...(renderOutputFile === finalOutputFile ? [] : [unlink(renderOutputFile).catch(() => undefined)]),
        ...(videoOnlyFile === renderOutputFile ? [] : [unlink(videoOnlyFile).catch(() => undefined)]),
      ]);
      const canceled = controller.signal.aborted;
      job = {
        ...job,
        status: canceled ? "canceled" : "failed",
        message: canceled ? "渲染已取消" : "渲染失败",
        finishedAt: new Date().toISOString(),
        error: {
          code: canceled ? "RENDER_CANCELED" : "RENDER_FAILED",
          message: error instanceof Error ? error.message : String(error),
          recovery: canceled ? "可以随时重新渲染。" : "检查项目验证结果后重新渲染。",
        },
      };
      await this.projectStore.upsertJob(job);
      await this.artifactStore.update((current) => current.editRevision !== sourceArtifact.editRevision ? current : ({
        ...current,
        status: canceled ? "preview-ready" : "failed",
        ...(canceled ? {} : { error: job.error }),
        updatedAt: new Date().toISOString(),
      }));
      return job;
    }
  }

  /**
   * 解析所有可听的音频源（BUG-03 修复：原版只取第一个，现在返回全部）。
   * 过滤掉 muted 轨道的音频 clip，返回所有 audible audio clips 对应的文件路径和参数。
   */
  private async resolveAudioSources(project: Awaited<ReturnType<ProjectStore["load"]>>): Promise<ProjectAudioSource[]> {
    const audibleIds = new Set(project.tracks.filter((track) => track.kind === "audio" && !track.muted).flatMap((track) => track.itemIds));
    const sources: ProjectAudioSource[] = [];
    for (const clip of project.audio) {
      if (!audibleIds.has(clip.id) || !clip.assetId) continue;
      const asset = project.assets.find((item) => item.id === clip.assetId && item.kind === "audio");
      if (!asset) continue;
      const filePath = assertPathInside(this.projectStore.projectDir, path.join(this.projectStore.projectDir, asset.relativePath));
      const info = await stat(filePath).catch(() => null);
      if (!info?.isFile()) throw new Error(`Project audio asset is missing: ${asset.relativePath}`);
      sources.push({
        filePath,
        startMs: clip.startMs,
        durationMs: clip.durationMs,
        volume: clip.volume,
        ...(clip.fadeInMs !== undefined ? { fadeInMs: clip.fadeInMs } : {}),
        ...(clip.fadeOutMs !== undefined ? { fadeOutMs: clip.fadeOutMs } : {}),
        ...(clip.speed !== undefined ? { speed: clip.speed } : {}),
      });
    }
    return sources;
  }

  /** 向后兼容：返回第一个音频源或 null */
  private async resolveAudioSource(project: Awaited<ReturnType<ProjectStore["load"]>>): Promise<ProjectAudioSource | null> {
    const sources = await this.resolveAudioSources(project);
    return sources[0] ?? null;
  }
}

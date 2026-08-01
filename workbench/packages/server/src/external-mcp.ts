// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License

import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { applyOperationsInputSchema } from "@visualhyper/core";
import { z } from "zod";

import type { ArtifactStore } from "./artifact-store.js";
import type { PreviewManager } from "./preview-manager.js";
import type { ProjectStore } from "./project-store.js";
import type { RenderJobManager } from "./render-job-manager.js";

const SERVER_NAME = "kanvis-studio-external-mcp";
const SERVER_VERSION = "0.1.0";
const PROTOCOL_VERSION = "2025-06-18";
export const EXTERNAL_MCP_PATH = "/api/external-mcp/mcp";
const MAX_BODY_BYTES = 2 * 1024 * 1024;

export type ExternalMcpContext = {
  projectStore: ProjectStore;
  artifactStore: ArtifactStore;
  previewManager: PreviewManager;
  renderJobManager: RenderJobManager;
  panelUrl: string;
};

type JsonRpcId = string | number | null;
type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: unknown;
};
type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

type McpToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: unknown;
  isError?: boolean;
};

type McpToolAnnotations = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};

type McpTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: McpToolAnnotations;
  handler: (args: Record<string, unknown>, ctx: ExternalMcpContext) => Promise<McpToolResult>;
};

function safeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

export function validateBearerAuth(request: IncomingMessage): boolean {
  const expectedToken = process.env.KANVIS_MCP_TOKEN;
  if (!expectedToken) return false;
  const auth = request.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) return false;
  return safeEqual(auth.slice(7), expectedToken);
}

function setCorsHeaders(response: ServerResponse): void {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
  response.setHeader("Access-Control-Max-Age", "600");
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  response.end(payload);
}

function sendUnauthorized(response: ServerResponse): void {
  sendJson(response, 401, { error: "Unauthorized" });
}

async function readRequestBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_BODY_BYTES) throw new Error(`Request body exceeds ${MAX_BODY_BYTES} bytes.`);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function toolResult(text: string, structuredContent?: unknown, isError?: boolean): McpToolResult {
  const result: McpToolResult = { content: [{ type: "text", text }] };
  if (structuredContent !== undefined) result.structuredContent = structuredContent;
  if (isError !== undefined) result.isError = isError;
  return result;
}

const TOOLS: McpTool[] = [
  {
    name: "kanvis_list_projects",
    description:
      "List the Kanvis Studio project currently bound to this panel server. Returns project directory, id, revision, status, title, and panel URL. Always call this first to learn the current revision before applying operations.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    handler: async (_args, ctx) => {
      const project = await ctx.projectStore.load();
      return toolResult(
        `Kanvis project ${project.projectId} is at revision ${project.revision} (status: ${project.status}, title: "${project.metadata.title}").`,
        {
          projects: [
            {
              projectDir: ctx.projectStore.projectDir,
              projectFile: ctx.projectStore.projectFile,
              projectId: project.projectId,
              revision: project.revision,
              status: project.status,
              title: project.metadata.title,
              panelUrl: ctx.panelUrl,
            },
          ],
        },
      );
    },
  },
  {
    name: "kanvis_get_artifact",
    description:
      "Read the latest Kanvis video artifact (status, editRevision, sourceRevision, capabilities, editable layers, outputs) without embedding media bytes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    handler: async (_args, ctx) => {
      const resolved = await ctx.artifactStore.load();
      if (!resolved) return toolResult("No Kanvis artifact has been created yet.", { artifact: null });
      return toolResult(
        `Kanvis artifact ${resolved.artifact.artifactId} is ${resolved.artifact.status} (editRevision: ${resolved.artifact.editRevision}, sourceRevision: ${resolved.artifact.sourceRevision}).`,
        { artifact: resolved.artifact },
      );
    },
  },
  {
    name: "kanvis_apply_operations",
    description:
      "Atomically apply a batch of Kanvis Studio ProjectOperations at a known base revision. Use kanvis_list_projects first to read the current revision. Operations are discriminated by 'type': 'scene.move', 'scene.setDuration', 'element.updateTransform', 'text.update', 'caption.update', 'asset.replace', 'project.setStatus'.",
    inputSchema: {
      type: "object",
      properties: {
        baseRevision: { type: "integer", minimum: 0, description: "Current project revision. Get this from kanvis_list_projects." },
        label: { type: "string", maxLength: 200, description: "Optional label for this edit batch." },
        operations: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          items: {
            type: "object",
            description: "Kanvis ProjectOperation. Must include a 'type' field and the fields required by that operation type.",
            required: ["type"],
          },
        },
      },
      required: ["baseRevision", "operations"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    handler: async (args, ctx) => {
      const input = applyOperationsInputSchema.parse(args);
      const project = await ctx.projectStore.apply(input);
      if (input.operations.some((operation) => operation.type !== "project.setStatus")) await ctx.artifactStore.markRenderDirty();
      return toolResult(
        `Applied ${input.operations.length} operation(s). Current revision: ${project.revision}.`,
        { project, revision: project.revision },
      );
    },
  },
  {
    name: "kanvis_get_preview",
    description:
      "Get the current Kanvis preview URL. Pass start=true to start a preview session if none is running (requires an artifact with preview capability).",
    inputSchema: {
      type: "object",
      properties: {
        start: { type: "boolean", description: "If true and no preview is running, attempt to start one." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    handler: async (args, ctx) => {
      const input = z.object({ start: z.boolean().default(false) }).strict().parse(args);
      let session = ctx.previewManager.current();
      if (!session && input.start) {
        const resolved = await ctx.artifactStore.load();
        if (!resolved) throw new Error("No Kanvis artifact is available to preview.");
        if (!resolved.artifact.capabilities.preview) throw new Error("This video project does not support preview.");
        session = await ctx.previewManager.start(resolved.engineProjectDir);
      }
      return toolResult(
        session ? `Preview URL: ${session.url}` : "No preview is running.",
        { preview: session },
      );
    },
  },
  {
    name: "kanvis_start_render",
    description:
      "Start a Kanvis Studio render job at the requested quality. Returns the queued job. Use kanvis_get_artifact to inspect the rendered output later.",
    inputSchema: {
      type: "object",
      properties: {
        quality: { type: "string", enum: ["draft", "standard", "high"], description: "Render quality. Defaults to 'standard' for fast delivery." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    handler: async (args, ctx) => {
      const input = z.object({ quality: z.enum(["draft", "standard", "high"]).default("standard") }).strict().parse(args);
      const job = await ctx.renderJobManager.start(input.quality);
      return toolResult(`Kanvis render ${job.id} is queued.`, { job });
    },
  },
];

async function handleJsonRpc(request: JsonRpcRequest, ctx: ExternalMcpContext): Promise<JsonRpcResponse | null> {
  // Notifications (requests without id) receive no response.
  if (request.id === undefined || request.id === null) return null;
  const id = request.id;
  try {
    if (request.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          instructions:
            "Operate the Kanvis Studio video workbench. Call kanvis_list_projects first, then kanvis_get_artifact to read the current edit revision before applying operations with kanvis_apply_operations. Do not edit generated HyperFrames HTML directly.",
        },
      };
    }
    if (request.method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }
    if (request.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: TOOLS.map((t) => {
            const entry: Record<string, unknown> = {
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
            };
            if (t.annotations) entry.annotations = t.annotations;
            return entry;
          }),
        },
      };
    }
    if (request.method === "tools/call") {
      const params = (request.params ?? {}) as { name?: string; arguments?: unknown };
      if (!params.name) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: "Missing tool name." } };
      }
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${params.name}` } };
      }
      try {
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const result = await tool.handler(args, ctx);
        return { jsonrpc: "2.0", id, result };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: `Error: ${message}` }],
            isError: true,
          },
        };
      }
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${request.method}` } };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal error";
    return { jsonrpc: "2.0", id, error: { code: -32603, message } };
  }
}

export async function handleExternalMcpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  ctx: ExternalMcpContext,
): Promise<boolean> {
  const requestUrl = new URL(request.url ?? "/", "http://visualhyper.local");
  if (requestUrl.pathname !== EXTERNAL_MCP_PATH) return false;

  setCorsHeaders(response);

  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return true;
  }

  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed", hint: "Use POST with a JSON-RPC 2.0 body." });
    return true;
  }

  if (!validateBearerAuth(request)) {
    sendUnauthorized(response);
    return true;
  }

  let raw: string;
  try {
    raw = await readRequestBody(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to read body.";
    sendJson(response, 413, { jsonrpc: "2.0", id: null, error: { code: -32700, message } });
    return true;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    sendJson(response, 200, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } });
    return true;
  }

  const requests = Array.isArray(parsed) ? parsed : [parsed];
  const responses: JsonRpcResponse[] = [];
  for (const item of requests) {
    if (!item || typeof item !== "object" || (item as { jsonrpc?: unknown }).jsonrpc !== "2.0") {
      responses.push({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request." } });
      continue;
    }
    const req = item as JsonRpcRequest;
    if (typeof req.method !== "string") {
      responses.push({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request." } });
      continue;
    }
    const resp = await handleJsonRpc(req, ctx);
    if (resp) responses.push(resp);
  }

  if (responses.length === 0) {
    response.writeHead(202, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end();
    return true;
  }

  const responseBody: JsonRpcResponse | JsonRpcResponse[] = Array.isArray(parsed) ? responses : responses[0]!;
  sendJson(response, 200, responseBody);
  return true;
}

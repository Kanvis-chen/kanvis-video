#!/usr/bin/env node
/**
 * Kanvis Studio - Custom Port Panel Starter
 * Copyright (c) 2026 Kanvis Chen
 * MIT License - https://opensource.org/licenses/MIT
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const binFile = fileURLToPath(import.meta.url);
const pluginRoot = path.resolve(path.dirname(binFile), "..");
const serverEntry = path.join(pluginRoot, "packages", "server", "dist", "index.js");

const projectDir = process.argv[2] ?? process.cwd();
const port = parseInt(process.argv[3] ?? "3001", 10);

const server = await import(`file://${serverEntry.replace(/\\/g, "/")}`);
const handle = await server.openPanelForProject({ projectDir, port });

console.log(JSON.stringify({ ok: true, reused: handle.reused ?? false, ...handle.runtime }, null, 2));

const close = async () => {
  if (handle.close) await handle.close();
  process.exit(0);
};
process.once("SIGINT", () => void close());
process.once("SIGTERM", () => void close());

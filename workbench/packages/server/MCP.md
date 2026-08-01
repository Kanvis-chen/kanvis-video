# Kanvis Studio External MCP

Kanvis Studio 的 panel-server 内置了一个 Streamable HTTP MCP 端点，让 Claude Code、Cursor 等外部 Agent 通过 Bearer Token 认证后直接操作当前工作台项目。它与 Codex 内嵌 MCP（`packages/mcp-server`）相互独立，不共享进程或端口。

## 端点

```
POST http://127.0.0.1:3000/api/external-mcp/mcp
```

- 协议：[MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)，使用 JSON-RPC 2.0
- 默认只监听 `127.0.0.1`，与 panel-server 共享端口（默认 3000）
- 仅支持 `POST`（无 SSE 长连接，无会话状态）
- 支持 `OPTIONS` 预检，返回 `Access-Control-Allow-Origin: *` 等通用 CORS 头

## 配置 Bearer Token

外部 MCP 默认拒绝所有请求。启动 panel-server 前必须设置环境变量 `KANVIS_MCP_TOKEN`：

```bash
# Linux / macOS
export KANVIS_MCP_TOKEN=$(openssl rand -hex 32)

# Windows PowerShell
$env:KANVIS_MCP_TOKEN = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 32 | ForEach-Object { [char]$_ })
```

- 未配置 `KANVIS_MCP_TOKEN` 时，所有请求返回 `401 Unauthorized`
- 请求必须包含 `Authorization: Bearer <token>` 头
- Token 校验使用 `crypto.timingSafeEqual` 防止时序攻击

## 客户端配置

### Claude Code

```bash
claude mcp add --transport http kanvis-studio http://127.0.0.1:3000/api/external-mcp/mcp --header "Authorization: Bearer $KANVIS_MCP_TOKEN"
```

### Cursor

在 `~/.cursor/mcp.json`（或项目级 `.cursor/mcp.json`）中添加：

```json
{
  "mcpServers": {
    "kanvis-studio": {
      "url": "http://127.0.0.1:3000/api/external-mcp/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN_HERE>"
      }
    }
  }
}
```

### 手动 curl 验证

```bash
# 1. 未配置/不带 token：应返回 401
curl -i -X POST http://127.0.0.1:3000/api/external-mcp/mcp \
  -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'

# 2. 带 token 的 initialize：应返回 capabilities
curl -i -X POST http://127.0.0.1:3000/api/external-mcp/mcp \
  -H "content-type: application/json" \
  -H "authorization: Bearer $KANVIS_MCP_TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0.0.0"}}}'

# 3. 列出工具
curl -X POST http://127.0.0.1:3000/api/external-mcp/mcp \
  -H "content-type: application/json" \
  -H "authorization: Bearer $KANVIS_MCP_TOKEN" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# 4. 调用 kanvis_list_projects
curl -X POST http://127.0.0.1:3000/api/external-mcp/mcp \
  -H "content-type: application/json" \
  -H "authorization: Bearer $KANVIS_MCP_TOKEN" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"kanvis_list_projects","arguments":{}}}'
```

## 暴露的 MCP 工具

| 工具名 | 用途 | 读写 |
|---|---|---|
| `kanvis_list_projects` | 列出 panel-server 当前绑定的项目（projectDir、projectId、revision、status、title、panelUrl） | 只读 |
| `kanvis_get_artifact` | 读取当前 Kanvis video artifact 状态（status、editRevision、sourceRevision、capabilities、outputs） | 只读 |
| `kanvis_apply_operations` | 在已知 baseRevision 上原子地应用一批 ProjectOperation（scene.move、scene.setDuration、element.updateTransform、text.update、caption.update、asset.replace、project.setStatus） | 写入 |
| `kanvis_get_preview` | 获取当前预览 URL；`start=true` 时启动预览会话 | 读写 |
| `kanvis_start_render` | 启动 HyperFrames 渲染任务（quality: draft/standard/high） | 写入 |

## 典型调用流程

1. `kanvis_list_projects` 读取当前 `revision`
2. `kanvis_get_artifact` 读取 `editRevision` 和能力
3. `kanvis_apply_operations` 用 `baseRevision = revision` 提交一批编辑
4. `kanvis_get_preview`（`start=true`）打开本地预览
5. `kanvis_start_render` 渲染最终视频

## 安全约束

- panel-server 默认只监听 `127.0.0.1`，不对外网开放
- `KANVIS_MCP_TOKEN` 未设置时拒绝所有外部 MCP 请求
- 认证失败统一返回 `{"error":"Unauthorized"}`，不泄露内部错误细节
- 所有写操作仍走现有 `ProjectStore` / `ArtifactStore` / `RenderJobManager`，不创建并行数据通路
- MCP 工具不直接执行 Shell、不调用外部 LLM、不读写任意文件

## 与 Codex 内嵌 MCP 的关系

| 维度 | 外部 MCP（本端点） | Codex 内嵌 MCP（`packages/mcp-server`） |
|---|---|---|
| 协议 | Streamable HTTP（JSON-RPC 2.0） | stdio / 独立 HTTP 端口（8787） |
| 端口 | 与 panel-server 共享（默认 3000） | 独立进程 |
| 认证 | Bearer Token（`KANVIS_MCP_TOKEN`） | URL 路径 token（`VISUALHYPER_HTTP_TOKEN`） |
| 适用客户端 | Claude Code、Cursor 等外部 Agent | Codex 内嵌应用、App Bridge |
| 依赖 | 仅 Node.js 原生 + zod | `@modelcontextprotocol/sdk` |

两者互不影响：外部 MCP 端点的新增不会修改 `packages/mcp-server`，Codex 内嵌调用走的是同一台 panel-server 上的 `/api/*` REST 路由，保持不变。

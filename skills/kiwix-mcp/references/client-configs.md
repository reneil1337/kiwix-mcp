# kiwix-mcp Client Configurations

All examples use placeholders only:

- Server base: `https://kiwix-mcp.example.com` → MCP endpoint
  `https://kiwix-mcp.example.com/mcp`, health check
  `https://kiwix-mcp.example.com/healthz`
- Local HTTP server: `http://localhost:8788/mcp` (health
  `http://localhost:8788/healthz`)
- Local `kiwix-serve`: `http://localhost:7272`
- Auth key: `your-auth-key` (from the server's `KIWIX_MCP_AUTH_KEY`)

`kiwix-mcp` in HTTP mode serves only `POST /mcp` (stateless Streamable HTTP)
and `GET`/`HEAD /healthz` (always unauthenticated). When
`KIWIX_MCP_AUTH_KEY` is configured, `/mcp` accepts
`Authorization: Bearer <key>` (preferred) or `X-API-Key: <key>`. Never commit a
real key or private hostname to tracked files.

## Quick `curl` connectivity and auth checks

```bash
# Replace with your server root (no trailing slash, no /mcp suffix)
BASE_URL="https://kiwix-mcp.example.com"
MCP_URL="${BASE_URL}/mcp"
# Only needed when the server has auth enabled:
AUTH_KEY="your-auth-key"

# 1. Liveness: unauthenticated, expects HTTP 200
#    {"status":"ok","service":"kiwix-mcp"}
curl -sS -w "\nHTTP %{http_code}\n" "${BASE_URL}/healthz"

# 2. MCP tools/list against an open server (no auth)
curl -sS -w "\nHTTP %{http_code}\n" -X POST "${MCP_URL}" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# 3. MCP tools/list against an authenticated server (Bearer preferred)
curl -sS -w "\nHTTP %{http_code}\n" -X POST "${MCP_URL}" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "Authorization: Bearer ${AUTH_KEY}" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Alternative auth header supported by kiwix-mcp:
#   -H "X-API-Key: ${AUTH_KEY}"
```

A successful `tools/list` returns the four tools: `kiwix_books`,
`kiwix_search`, `kiwix_read`, `kiwix_suggest` (as JSON or as an SSE `data:`
line when the response is `text/event-stream`).

Interpreting results:

| Observation | Meaning / fix |
| --- | --- |
| Health `200` with `{"status":"ok","service":"kiwix-mcp"}` | Server is running and reachable |
| MCP `200` with JSON-RPC `result` | Endpoint and auth (if any) are correct |
| MCP `401 Unauthorized` | Auth is enabled; key missing or wrong. Check `Authorization: Bearer` (or `X-API-Key`) and `KIWIX_MCP_AUTH_KEY` |
| `404 Not Found` | Wrong path; use `/mcp` for MCP and `/healthz` for health, or fix reverse-proxy routing |
| `405 Method Not Allowed` on `GET`/`DELETE /mcp` | Expected in stateless mode; use `POST` |
| Connection refused / timeout / TLS error | Server not running, wrong host/port, firewall/VPN/DNS issue, or certificate problem |

## OpenCode (`opencode.json`)

Project-level `opencode.json` or user-level
`~/.config/opencode/opencode.json`.

### Remote Streamable HTTP — open server

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "kiwix": {
      "type": "remote",
      "url": "https://kiwix-mcp.example.com/mcp"
    }
  }
}
```

### Remote Streamable HTTP — authenticated

Export `KIWIX_MCP_AUTH_KEY` in the environment that launches OpenCode. OpenCode
substitutes `{env:KIWIX_MCP_AUTH_KEY}` from the environment:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "kiwix": {
      "type": "remote",
      "url": "https://kiwix-mcp.example.com/mcp",
      "headers": {
        "Authorization": "Bearer {env:KIWIX_MCP_AUTH_KEY}"
      }
    }
  }
}
```

### Local stdio

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "kiwix": {
      "type": "local",
      "command": [
        "node",
        "/absolute/path/to/kiwix-mcp/dist/index.js",
        "--stdio"
      ],
      "environment": {
        "KIWIX_BASE_URL": "http://localhost:7272"
      }
    }
  }
}
```

`KIWIX_MCP_AUTH_KEY` is only for protecting the HTTP transport; stdio clients
launch the process directly with `KIWIX_BASE_URL`.

## Claude Code

Run from a shell where the desired variables are set. `claude mcp list` shows
configured servers.

### Remote Streamable HTTP — open server

```bash
claude mcp add --transport http kiwix https://kiwix-mcp.example.com/mcp
```

### Remote Streamable HTTP — authenticated

```bash
# Export KIWIX_MCP_AUTH_KEY first; the shell expands it when adding the server.
claude mcp add --transport http kiwix https://kiwix-mcp.example.com/mcp \
  --header "Authorization: Bearer $KIWIX_MCP_AUTH_KEY"
```

Claude Code stores the expanded header value in its MCP configuration. Avoid
committing a project-scoped config containing a literal key; prefer user/local
scope or keep the key in the shell environment.

### Local stdio

```bash
claude mcp add --transport stdio kiwix \
  --env KIWIX_BASE_URL=http://localhost:7272 \
  -- node /absolute/path/to/kiwix-mcp/dist/index.js --stdio
```

## Claude Desktop and generic `mcpServers` JSON

Clients differ slightly in transport naming: some use `"type": "http"`, others
`"type": "streamable-http"`, and some infer it from `url`. The endpoint URL
stays the same.

### Remote Streamable HTTP — open server

```json
{
  "mcpServers": {
    "kiwix": {
      "type": "http",
      "url": "https://kiwix-mcp.example.com/mcp"
    }
  }
}
```

### Remote Streamable HTTP — authenticated

Use a literal key only in an untracked local config, or use the client's own
environment interpolation if it supports one.

```json
{
  "mcpServers": {
    "kiwix": {
      "type": "http",
      "url": "https://kiwix-mcp.example.com/mcp",
      "headers": {
        "Authorization": "Bearer your-auth-key"
      }
    }
  }
}
```

Claude Desktop may alternatively accept remote servers through its Connectors
settings UI; supply `https://kiwix-mcp.example.com/mcp` and the Bearer header
there if prompted.

### Local stdio

```json
{
  "mcpServers": {
    "kiwix": {
      "command": "node",
      "args": [
        "/absolute/path/to/kiwix-mcp/dist/index.js",
        "--stdio"
      ],
      "env": {
        "KIWIX_BASE_URL": "http://localhost:7272"
      }
    }
  }
}
```

## Cursor (`.cursor/mcp.json`)

Project-level `.cursor/mcp.json` or user-level Cursor MCP settings.

### Remote Streamable HTTP — open server

```json
{
  "mcpServers": {
    "kiwix": {
      "url": "https://kiwix-mcp.example.com/mcp"
    }
  }
}
```

### Remote Streamable HTTP — authenticated

Cursor expands `${env:VARIABLE_NAME}` from its environment. Export
`KIWIX_MCP_AUTH_KEY` before launching Cursor:

```json
{
  "mcpServers": {
    "kiwix": {
      "url": "https://kiwix-mcp.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${env:KIWIX_MCP_AUTH_KEY}"
      }
    }
  }
}
```

If your Cursor version does not interpolate environment variables, use a local
untracked config with `"Authorization": "Bearer your-auth-key"`.

### Local stdio

```json
{
  "mcpServers": {
    "kiwix": {
      "command": "node",
      "args": [
        "/absolute/path/to/kiwix-mcp/dist/index.js",
        "--stdio"
      ],
      "env": {
        "KIWIX_BASE_URL": "http://localhost:7272"
      }
    }
  }
}
```

## Generic Streamable HTTP client checklist

- URL: `<base>/mcp` (for example `http://localhost:8788/mcp` or
  `https://kiwix-mcp.example.com/mcp`).
- Method: `POST` with `Content-Type: application/json` and
  `Accept: application/json, text/event-stream`.
- Auth (when enabled): `Authorization: Bearer <key>` preferred, or
  `X-API-Key: <key>`.
- Health check: `GET <base>/healthz` (unauthenticated).
- Local stdio alternative: run `node /absolute/path/to/kiwix-mcp/dist/index.js
  --stdio` (or the `kiwix-mcp --stdio` binary) with `KIWIX_BASE_URL` set in the
  process environment.

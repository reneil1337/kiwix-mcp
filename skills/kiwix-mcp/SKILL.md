---
name: kiwix-mcp
description: >-
  Connect an MCP-capable agent harness to a deployed kiwix-mcp server and search,
  read, and cite offline Kiwix ZIM libraries. Use this skill whenever the user
  mentions kiwix-mcp, kiwix-serve, Kiwix ZIMs, offline Wikipedia or reference
  libraries, checking or setting KIWIX_MCP_AUTH_KEY, installing or configuring
  kiwix-mcp over Streamable HTTP or stdio, or wiring kiwix into OpenCode, Claude
  Code, Claude Desktop, Cursor, or another MCP client. Trigger it even when the
  user only asks to search or read offline library content through MCP or gives
  a kiwix-mcp URL — prefer this skill over guessing tool names, endpoints,
  headers, or client config syntax.
---

# Kiwix MCP

`kiwix-mcp` is a lightweight MCP bridge in front of a running
[`kiwix-serve`](https://wiki.kiwix.org/wiki/Kiwix-serve) instance. It exposes
offline ZIM library search, reading, and citation through four read-only tools
(`kiwix_books`, `kiwix_search`, `kiwix_read`, `kiwix_suggest`) over either
**stdio** or **Streamable HTTP**.

Client configuration snippets live in
[`references/client-configs.md`](references/client-configs.md).

## Step 0 — Start here: already connected or already set up?

**Shortcut:** if the four kiwix tools are already callable in this session
(harnesses may prefix them, for example `mcp__lab_intel__kiwix__kiwix_books` — match by
the `kiwix_*` suffix: `kiwix_books`, `kiwix_search`, `kiwix_read`,
`kiwix_suggest`), or the user already supplied a server URL and optional auth
key, **skip the setup questions and go straight to
[Using the `kiwix-mcp` tools effectively](#using-the-kiwix-mcp-tools-effectively)**.

Otherwise, ask the user whether they already have a `kiwix-mcp` server deployed
or running (on their LAN, homelab, cloud host, or local machine). Do **not**
clone, install, build, or start a local server if they already have one
reachable.

- If **yes** → follow **Branch A**.
- If **no** → follow **Branch B**.

## Branch A — Connect to an existing deployment

### 1. Collect the URL and auth settings

Ask the user for:

1. **The server URL** (e.g. `https://kiwix-mcp.example.com/mcp` or
   `http://localhost:8788/mcp`).
   - Normalize it: if they give a base URL without `/mcp` (for example
     `https://kiwix-mcp.example.com`), append `/mcp` for the MCP endpoint.
   - Derive the liveness URL from the same base: if the URL ends in `/mcp`,
     strip `/mcp`; then use `<base>/healthz`. Remove trailing slashes.
   - Do not invent a scheme or host; confirm ambiguous URLs with the user.
2. **Whether an auth key (`KIWIX_MCP_AUTH_KEY`) is required — and if so, ask for
   the key** (or the environment variable name where they want to keep it).
   - When the server has `KIWIX_MCP_AUTH_KEY` set, `/mcp` requires either
     `Authorization: Bearer <key>` (**preferred**) or `X-API-Key: <key>`.
   - `/healthz` is always unauthenticated (`GET` or `HEAD`) so health checks work
     without exposing the key.

### 2. Verify connectivity before saving client config

Run these probes (or their equivalents) before editing any client config:

```bash
# Unauthenticated liveness check — expects HTTP 200
curl -sS -w "\nHTTP %{http_code}\n" "https://kiwix-mcp.example.com/healthz"
# Expected body: {"status":"ok","service":"kiwix-mcp"}

# MCP probe — expects a JSON-RPC result listing the four kiwix_* tools
curl -sS -w "\nHTTP %{http_code}\n" -X POST "https://kiwix-mcp.example.com/mcp" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "Authorization: Bearer your-auth-key" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Omit the `Authorization` header when auth is disabled. Interpret failures
clearly:

- **`401 Unauthorized`** → auth is enabled and the key is missing or wrong
  (JSON-RPC error code `-32001`). Check `KIWIX_MCP_AUTH_KEY` on the server and
  the `Authorization: Bearer` / `X-API-Key` header on the request.
- **`404 Not Found`** → wrong path. The MCP endpoint is `/mcp` and health is
  `/healthz`; check for a missing `/mcp`, extra path prefix, or reverse-proxy
  routing mismatch.
- **`405 Method Not Allowed`** → expected for `GET`/`DELETE` on `/mcp` in
  stateless mode; MCP requests must use `POST`.
- **Connection failure / timeout / TLS error** → server not listening, wrong
  host/port, firewall/VPN issue, DNS failure, or TLS certificate problem. Do
  not save a client config until a probe succeeds.

### 3. Configure the user's MCP client

Use the matching snippet in
[`references/client-configs.md`](references/client-configs.md) for OpenCode,
Claude Code, Claude Desktop / generic `mcpServers` JSON, Cursor, or a generic
Streamable HTTP client.

- Prefer environment-variable indirection where the client supports it (for
  example OpenCode's `{env:KIWIX_MCP_AUTH_KEY}` or Cursor's
  `${env:KIWIX_MCP_AUTH_KEY}`).
- Start the client with `KIWIX_MCP_AUTH_KEY` exported in its environment when
  using indirection.
- Never commit secrets or `.env` files to git, and never paste the raw key into
  shared docs, logs, or committed config files. Use placeholders such as
  `your-auth-key` in tracked files.
- For stdio mode, the client launches the local `kiwix-mcp` process itself and
  supplies `KIWIX_BASE_URL` via its `env`/`environment` block; `KIWIX_MCP_AUTH_KEY`
  is only relevant to the HTTP transport.

## Branch B — Install and deploy `kiwix-mcp`

Ask the user first:

1. Do they already have a **`kiwix-serve` URL** (e.g. a homelab server on port
   7272), or local **`.zim` files** they want served via Docker Compose
   `--profile with-kiwix`?
2. Do they want **local stdio** (simplest for one MCP client on the same
   machine) or **Streamable HTTP / Docker** (shared server for multiple
   clients)?
3. Do they have an optional **`/v1/rerank` endpoint** (OpenAI-style reranker)
   they want to use? If yes, collect its base URL or full `/rerank` URL, model
   name, and optional API key.

### Prerequisites

- **Node.js 20+** for the Node/stdio/HTTP path, or **Docker + Compose** for the
  container path.
- A reachable `kiwix-serve` instance serving at least one ZIM, or `.zim` files
  for the bundled Compose profile.

### Option 1 — Node.js (stdio or HTTP)

```bash
npm install
npm run build
cp .env.example .env
# Edit .env and set KIWIX_BASE_URL (e.g. http://localhost:7272)
```

If deploying HTTP beyond `127.0.0.1`, strongly recommend generating a strong
auth key and setting it in `.env` (`.env` is git-ignored):

```bash
openssl rand -hex 32
# Put the output in .env as:
# KIWIX_MCP_AUTH_KEY=your-auth-key
```

Run one transport (CLI flags override `KIWIX_MCP_TRANSPORT`, `KIWIX_MCP_HOST`,
and `KIWIX_MCP_PORT`):

```bash
# stdio (default transport)
npm run start:stdio
# or: node dist/index.js --stdio
# or, after installing the package: kiwix-mcp --stdio

# Streamable HTTP (defaults to 127.0.0.1:8788; use --host 0.0.0.0 to expose)
npm run start:http
# or: node dist/index.js --http --host 127.0.0.1 --port 8788
# or: kiwix-mcp --http --host 127.0.0.1 --port 8788
```

### Option 2 — Docker Compose

- **Standalone (existing `kiwix-serve`):** set `KIWIX_BASE_URL` in `.env` (use
  `http://host.docker.internal:7272` when `kiwix-serve` runs on the Docker host,
  or `http://localhost:7272`-style LAN/container-reachable URL appropriate to
  the setup; add `KIWIX_MCP_AUTH_KEY` to protect `/mcp`), then run:

  ```bash
  docker compose up -d
  ```

- **Bundled `kiwix-serve`:** put your `.zim` files in `./zims`, add
  `KIWIX_MCP_AUTH_KEY` to `.env` if exposing the port beyond localhost, then:

  ```bash
  docker compose --profile with-kiwix up -d
  ```

  The bundled profile serves the ZIMs inside Compose at
  `http://kiwix-serve:8080` (default `KIWIX_BASE_URL`), publishes `kiwix-mcp` on
  `${KIWIX_MCP_PORT:-8788}:8788`, binds `KIWIX_MCP_HOST=0.0.0.0` inside the
  container, and defaults `KIWIX_MCP_TRANSPORT=http`.

### Verify the deployment

```bash
curl -sS http://localhost:8788/healthz
# {"status":"ok","service":"kiwix-mcp"}
```

Then repeat the `POST /mcp` `tools/list` probe from Branch A (with
`Authorization: Bearer <key>` if `KIWIX_MCP_AUTH_KEY` is set). Once healthy,
connect the client using [`references/client-configs.md`](references/client-configs.md).

### Optional configuration reference

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `KIWIX_BASE_URL` | yes | — | Base URL of `kiwix-serve` (`http`/`https`) |
| `KIWIX_MCP_TRANSPORT` | no | `stdio` | `stdio` or `http` |
| `KIWIX_MCP_HOST` | no | `127.0.0.1` | HTTP bind address |
| `KIWIX_MCP_PORT` | no | `8788` | HTTP port (`1`–`65535`) |
| `KIWIX_MCP_AUTH_KEY` | no | unset | Protects HTTP `/mcp`; `/healthz` stays open |
| `KIWIX_SEARCH_DEADLINE_MS` | no | `8000` | Overall cross-book search deadline |
| `KIWIX_PER_BOOK_TIMEOUT_MS` | no | `min(4000, deadline)` | Capped at search deadline |
| `KIWIX_SEARCH_CONCURRENCY` | no | `8` | Concurrent per-book searches (`1`–`64`) |
| `KIWIX_CATALOG_TTL_MS` | no | `300000` | Catalogue cache TTL; `0` disables caching |
| `KIWIX_DEFAULT_MAX_CHARS` | no | `20000` | Default `kiwix_read` max characters |
| `KIWIX_RERANK_URL` | no | unset | Base URL or `/rerank` endpoint; requires model |
| `KIWIX_RERANK_MODEL` | no | unset | Required together with `KIWIX_RERANK_URL` |
| `KIWIX_RERANK_API_KEY` | no | unset | Bearer token for the reranker |
| `KIWIX_RERANK_TIMEOUT_MS` | no | `3000` | Reranker request timeout |
| `KIWIX_RERANK_TOP_K` | no | `30` | Max merged candidates sent to reranker |
| `KIWIX_SHELVES` | no | unset | Inline JSON shelf definitions |
| `KIWIX_SHELVES_FILE` | no | unset | Path to JSON shelf definitions |

Reranking only activates when both `KIWIX_RERANK_URL` and
`KIWIX_RERANK_MODEL` are set; `/rerank` is appended to the URL when missing.
If the reranker fails or times out, search falls back to reciprocal-rank
ordering and records the fallback reason. Custom shelves can target `books`,
`categories`, `tags`, `namePatterns`, and `languages`; custom shelves override
a built-in shelf with the same name, and inline `KIWIX_SHELVES` wins over
`KIWIX_SHELVES_FILE`.

## Using the `kiwix-mcp` tools effectively

All four tools are read-only and return compact text plus stable
`kiwix://<book>/<path>` citation URIs. Harnesses may prefix tool names (for
example `mcp__lab_intel__kiwix__kiwix_books`); match them by the `kiwix_*` suffix shown
below.

| Tool | Required | Optional | Purpose |
| --- | --- | --- | --- |
| `kiwix_books` | — | `query`, `language`, `category`, `shelf`, `tag`, `books`, `limit` 1–200, `offset`, `refresh`, `include_shelves` | Browse/filter the library catalogue |
| `kiwix_search` | `query` | `books`, `language`, `category`, `shelf`, `limit` 1–100 (default 10), `deadline_ms` ≥ 100, `rerank` | Full-text search across one or more books |
| `kiwix_read` | `uri`, or `book` + `path` | `max_chars` ≥ 1, `offset` ≥ 0 | Read a page as clean Markdown |
| `kiwix_suggest` | `book`, `term` | `limit` 1–100 | Title suggestions for one book |

### Discover and scope first

- Call `kiwix_books({ include_shelves: true })` once as your first call to see
  available books, their exact `id`s, languages, categories, search capability
  hints (`no_index`, `multilang_unsupported`), and shelf counts.
- Built-in shelves: `encyclopedia`, `reference`, `qa`, `tech`, `books`,
  `science`, `diy`, `travel`. Custom shelves defined with `KIWIX_SHELVES` /
  `KIWIX_SHELVES_FILE` appear alongside them.
- Pick the shelf that fits the question before searching. Unscoped fan-out
  across a large library (100+ books) can hit the 8 s search deadline and come
  back partial; scoped searches (one book, one shelf, or shelf + language) are
  much faster and more complete.
- Book ids must come from `kiwix_books` (the exact `id` shown in its output).
  Unknown ids are reported as `unknown book ids:` in the search result metadata
  and yield zero hits — never invent or guess book ids.
- The catalogue is cached in memory (`KIWIX_CATALOG_TTL_MS`, default 5 minutes);
  pass `refresh: true` to bypass the cache when the library changes.

### Cross-language search — translate and search twice

Kiwix full-text search is lexical, and most ZIMs in a multilingual library are
English. A query in the user's language only reaches same-language books.
For any non-English request:

1. Run `kiwix_search` twice: once with the user's own keywords, once with the
   keywords translated into English. Two separate calls — never append the
   translation into one query (terms are ANDed: `"Sauerteig sourdough"` matched
   4 books, `"sourdough"` alone matched 39).
2. Merge the hit lists, de-duplicate by `kiwix://` URI, then read the best
   candidates with `kiwix_read`.
3. Use the `language` filter when you know which language you want.
   It accepts ISO 639-1 and ISO 639-2/3 codes (`de`/`deu`, `en`/`eng`).
   `kiwix_books({ language: "deu" })` shows what exists in that language.
4. Keep queries to 2–5 keywords. Natural-language sentences ("how do I
   replace an iPhone 14 battery") rank noise; "iPhone 14 battery replacement"
   gives clean hits — especially combined with a `shelf` filter.

If a full-sentence query returns junk, reduce it to keywords and repeat before
widening the scope.

### Search deliberately

- Scope first, then widen: start with `kiwix_books({ include_shelves: true })`,
  pick the matching `shelf` / `language` / `category` / explicit `books`, and
  search scoped. After a thin or partial first search, re-run scoped to the
  books that answered (use exact book ids from `kiwix_books`).
- `kiwix_search` fans out per-book searches concurrently, so library-wide
  searches can hit deadlines. Scope with `shelf`, `language`, `category`, or a
  `books` list whenever possible.
- Check the partial-result metadata instead of assuming an empty or short
  result is complete: `timedOutBooks`, `skippedDueToDeadlineBooks`,
  `noIndexBooks`, `unsupportedBooks`, `notFoundBooks`, `errorBooks`, plus
  `partial` and the ranking mode (`rrf` or reranked with model/fallback info).
- Results are ordered by reciprocal rank fusion by default; when a reranker is
  configured, `rerank` (or the server default) reorders the merged head and
  improves keyword queries. A reranker failure falls back to RRF with the reason
  in metadata.
- Prefer article-shaped hits. Stack Exchange `questions/tagged/...` paths are
  tag-listing pages (not articles) and can dominate scoped searches; the tool
  demotes them behind article-shaped hits, but skip them in favour of
  `questions/<id>/<slug>` hits or other article pages when choosing what to
  read.
- Each hit includes a `kiwix://<book>/<path>` URI, word count, and rerank/RRF
  score; use the `kiwix://` URI for follow-up reads and citations.

### Fall back to title lookup when needed

- Use `kiwix_suggest({ book, term })` for quick title lookups and especially
  when `kiwix_search` reports `noIndexBooks` / `unsupportedBooks` (books without
  a full-text index, including some multilingual ZIMs). Suggestions also
  return `kiwix://` URIs suitable for `kiwix_read`.

### Read and cite accurately

- Read by URI: `kiwix_read({ uri: "kiwix://<book>/<path>" })`, or with
  `book` + `path`. Internal links are rewritten to `kiwix://` URIs; follow
  them with `kiwix_read` rather than switching to raw HTTP URLs.
- Known placeholder links under `home/` (for example
  `kiwix://<book>/home/not_yet_available`, `home/unavailable_offline`,
  `home/external_content...`) are ZIM dead ends, not real content. The tool
  unwraps/drops them from Markdown; do not retry them if you see them.
- Long pages are paginated: `max_chars` defaults to
  `KIWIX_DEFAULT_MAX_CHARS` (20000). When a result is `truncated`, continue
  from `nextOffset` (or pass `offset` explicitly) until you have what you need.
- Non-HTML payloads (PDFs, images, data files) are reported as unsupported
  media with their content type instead of binary noise; do not retry them as
  text. Use `kiwix_suggest` or another hit if the target was binary.
- Cite sources with the exact `kiwix://<book>/<path>` URIs returned by search,
  suggest, or read.

## Security and secret hygiene

- Never commit `.env`, auth keys, or private LAN URLs into tracked files,
  shared snippets, or repo docs. Use placeholders or environment variable
  references in client configs.
- Never echo raw auth keys back into shared logs, chat, or repository files;
  refer to the variable `KIWIX_MCP_AUTH_KEY` instead.
- Prefer `Authorization: Bearer <key>` over `X-API-Key`. Put HTTPS in front of
  any HTTP deployment exposed beyond a trusted network; `/mcp` is only
  protected when `KIWIX_MCP_AUTH_KEY` is set.
- To rotate keys, update `KIWIX_MCP_AUTH_KEY` in the server's `.env` or secret
  store, restart `kiwix-mcp`, and update the client environment.

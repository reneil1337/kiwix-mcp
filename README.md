# kiwix-mcp

A lightweight MCP bridge that makes a [kiwix-serve](https://wiki.kiwix.org/wiki/Kiwix-serve)
instance available to any MCP-capable agent harness.

Point it at one running `kiwix-serve` URL and your agent can search the whole
offline library, read articles and cite them. No ingestion pipeline, no
embedding index, no vector database, no state to maintain.

## Why

Kiwix ZIM archives already ship their own full-text search index. `kiwix-serve`
exposes that index, the article content and the library catalogue over plain
HTTP. An agent does not need a second copy of the corpus in a vector store to
use it — it needs tools to query and read what is already there.

The bridge is therefore intentionally small:

```
MCP client / agent harness
          │  MCP (stdio or streamable HTTP)
          ▼
      kiwix-mcp
          │  HTTP
          ▼
      kiwix-serve  ──▶  *.zim library
```

- **Stateless:** the only state is an in-memory catalogue cache.
- **Local-first:** works on a LAN, in an air-gapped network, or against a
  local `kiwix-serve` on the same machine.
- **Harness-agnostic:** standard MCP; no harness-specific code or SDKs needed.
- **One external dependency:** a reachable `kiwix-serve` instance.
- **Optional extras stay optional:** reranking, named book shelves and alike
  are configuration, never prerequisites.

## Quick start

Requires Node.js 20 or newer and a reachable `kiwix-serve` instance.

```bash
npm install
npm run build
cp .env.example .env
# Set KIWIX_BASE_URL in .env, e.g. http://localhost:7272
```

Run over **stdio** (the default transport):

```bash
npm run start:stdio
# or, after installing the package:
kiwix-mcp --stdio
```

Run over **streamable HTTP**:

```bash
npm run start:http
# or:
kiwix-mcp --http --host 127.0.0.1 --port 8788
```

HTTP mode serves the MCP endpoint at `/mcp` and a health check at `/healthz`:

```bash
curl http://127.0.0.1:8788/healthz
# {"status":"ok","service":"kiwix-mcp"}
```

CLI flags `--stdio`, `--http`, `--host <host>` and `--port <port>` override
`KIWIX_MCP_TRANSPORT`, `KIWIX_MCP_HOST` and `KIWIX_MCP_PORT`.

## Agent Skill

This repository ships an agent skill so coding agents can install, configure
and use `kiwix-mcp` without extra prompting:

- [`skills/kiwix-mcp/SKILL.md`](skills/kiwix-mcp/SKILL.md) — onboarding and
  tool-usage workflow for agents.
- [`skills/kiwix-mcp/references/client-configs.md`](skills/kiwix-mcp/references/client-configs.md)
  — per-client configuration snippets.

An agent pointed at this repo can read `skills/kiwix-mcp/SKILL.md` directly. It
asks whether `kiwix-mcp` is already deployed, asks for the server URL and
optional `KIWIX_MCP_AUTH_KEY`, verifies `/healthz` and `/mcp`, configures the
user's client and explains effective tool usage.

Install the skill into your agent harness:

```bash
npx skills add reneil1337/kiwix-mcp
```

Or copy/symlink `skills/kiwix-mcp/` into the harness's skills directory, for
example `~/.config/opencode/skills/kiwix-mcp` or
`~/.claude/skills/kiwix-mcp`.

## MCP client configuration

### stdio

Point your MCP client at the built entry point (or the `kiwix-mcp` binary).
This shape works for Claude Desktop, OpenCode and other generic stdio MCP
clients:

```json
{
  "mcpServers": {
    "kiwix": {
      "command": "node",
      "args": ["/absolute/path/to/kiwix-mcp/dist/index.js", "--stdio"],
      "env": {
        "KIWIX_BASE_URL": "http://localhost:7272"
      }
    }
  }
}
```

### Streamable HTTP

Start the server in HTTP mode, then point the client at `/mcp`:

```json
{
  "mcpServers": {
    "kiwix": {
      "type": "http",
      "url": "http://127.0.0.1:8788/mcp",
      "headers": {
        "Authorization": "Bearer your-auth-key"
      }
    }
  }
}
```

Include the `headers` block only when `KIWIX_MCP_AUTH_KEY` is configured on the
server (`X-API-Key: your-auth-key` is also accepted). The transport type name
varies slightly between clients (`http` or `streamable-http`); the URL stays
the same.

## Configuration

The only required setting is the base URL of a running `kiwix-serve` instance:

```dotenv
KIWIX_BASE_URL=http://localhost:7272
```

Copy `.env.example` to `.env` and set `KIWIX_BASE_URL`. Everything else has a
sensible default and is optional.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `KIWIX_BASE_URL` | yes | — | Base URL of the `kiwix-serve` instance (`http`/`https`), trailing slash optional |
| `KIWIX_MCP_TRANSPORT` | no | `stdio` | Default transport: `stdio` or `http` |
| `KIWIX_MCP_HOST` | no | `127.0.0.1` | Bind address for streamable HTTP |
| `KIWIX_MCP_PORT` | no | `8788` | Port for streamable HTTP |
| `KIWIX_MCP_AUTH_KEY` | no | — | Optional auth key protecting HTTP `/mcp` requests via `Authorization: Bearer <key>` or `X-API-Key: <key>`; `/healthz` stays open |
| `KIWIX_SEARCH_DEADLINE_MS` | no | `8000` | Overall deadline for a cross-book search; partial results are returned |
| `KIWIX_PER_BOOK_TIMEOUT_MS` | no | `min(4000, deadline)` | Per-book search timeout, capped at the search deadline |
| `KIWIX_SEARCH_CONCURRENCY` | no | `8` | Maximum concurrent per-book searches (1–64) |
| `KIWIX_CATALOG_TTL_MS` | no | `300000` | Catalogue cache TTL in milliseconds (`0` disables caching) |
| `KIWIX_DEFAULT_MAX_CHARS` | no | `20000` | Default maximum characters returned by `kiwix_read` |
| `KIWIX_RERANK_URL` | no | — | OpenAI-style reranker base URL or `/rerank` endpoint |
| `KIWIX_RERANK_MODEL` | no | — | Reranker model name; required together with `KIWIX_RERANK_URL` |
| `KIWIX_RERANK_API_KEY` | no | — | Bearer token for the reranker |
| `KIWIX_RERANK_TIMEOUT_MS` | no | `3000` | Reranker request timeout in milliseconds |
| `KIWIX_RERANK_TOP_K` | no | `30` | Number of merged results sent to the reranker (at most) |
| `KIWIX_SHELVES` | no | — | Inline JSON shelf definitions |
| `KIWIX_SHELVES_FILE` | no | — | Path to a JSON file containing shelf definitions |

`.env` is git-ignored so a local instance URL never leaks into the repository.

## MCP tool surface

The server exposes a small set of verbs. Tools return compact results and
stable citation links rather than raw HTML.

### `kiwix_books`

List or filter the library catalogue (`catalog/v2/entries`): book id, title,
description, language, category, tags, article count and the internal book id
used by the other tools. Results are cached in memory.

- `query` (optional): filter by text in the catalogue
- `books` (optional): explicit list of book ids or catalog names
- `language` / `category` / `shelf` / `tag` (optional filters)
- `limit`, `offset` (optional pagination)
- `refresh` (optional): bypass the catalogue cache
- `include_shelves` (optional): include built-in and custom shelf summaries

### `kiwix_search`

Search one or more books for a pattern.

- `query` (required)
- `books` (optional): explicit list of book ids; when omitted, fan out across
  the library (optionally filtered by `language`, `category` or `shelf`)
- `language` / `category` / `shelf` (optional filters)
- `limit` (default 10)
- `deadline_ms` (optional): override the overall cross-book search deadline
- `rerank` (optional): toggle reranking for this search when a reranker is configured

`kiwix-serve` searches one book at a time and returns HTML without relevance
scores. The bridge fans requests out concurrently, applies a per-book timeout
and an overall deadline, decodes hit titles (including inline markup and HTML
entities), deduplicates hits, demotes Stack Exchange tag listing pages
(`questions/tagged/...`) behind article-shaped hits, and returns what arrived in
time together with partial-result metadata (which books answered, timed out,
have no full-text index, or had unknown ids). Cross-book ordering uses reciprocal
rank by default; if a reranker is configured and enabled, the merged head is
reordered by it.

Each hit includes the book id, path, title, snippet, word count and a
`kiwix://<book>/<path>` citation URI. Use 2–5 keywords rather than full
sentences; for non-English requests run two separate searches (native language
and English translation) and merge hits by URI.

### `kiwix_read`

Read an article or page from a book.

- `uri` (optional): a `kiwix://<book>/<path>` URI from a search or suggest result
- `book` + `path` (alternative to `uri`)
- `max_chars` (optional; defaults to `KIWIX_DEFAULT_MAX_CHARS`)
- `offset` (optional): character offset to continue reading long pages

Fetches the page from `/content/<book>/<path>`, strips the Kiwix chrome and
navigation, converts the body to clean Markdown/text and rewrites internal
links to `kiwix://` URIs so follow-up reads stay inside the tool surface.
Kiwix placeholder links under `home/` (`home/not_yet_available`,
`home/unavailable_offline`, `home/external_content...`) are unwrapped so no
dead-end `kiwix://` link is emitted.

Some ZIMs contain non-HTML payloads (PDFs, images, data files). The bridge
reports unsupported media types clearly instead of returning binary noise.

### `kiwix_suggest`

Title suggestions for a book (`/suggest?content=<book>&term=...`). Useful for
quick lookups and as a fallback for ZIMs without a full-text index.

- `book` (required)
- `term` (required)
- `limit` (optional)

## Named book shelves

Built-in shelves group library books by category, tags and name patterns:

| Shelf | Covers |
| --- | --- |
| `encyclopedia` | Wikipedia and Vikidia encyclopedias |
| `reference` | Encyclopedias, dictionaries, Wikisource, Wikiquote, Wikibooks and Wikiversity |
| `qa` | Stack Exchange and Q&A sites |
| `tech` | Programming, computing, Linux and developer documentation |
| `books` | Gutenberg, LibreTexts, Wikibooks and Wikisource |
| `science` | Science, math, medicine, PhET and LibreTexts |
| `diy` | Repair, DIY, survival, gardening and cooking |
| `travel` | Travel guides |

Custom shelves can be supplied inline with `KIWIX_SHELVES` as JSON, or via
`KIWIX_SHELVES_FILE` pointing at a JSON file. Both accept a JSON array of shelf
objects with `name`, or an object mapping shelf names to definitions:

```json
{
  "homelab": {
    "description": "Self-hosting and networking documentation",
    "books": ["archlinux_en_all_maxi"],
    "categories": ["ifixit"],
    "tags": ["homelab"],
    "namePatterns": ["proxmox", "archwiki"],
    "languages": ["en"]
  }
}
```

Fields are optional apart from the shelf `name` (or object key). `books`
matches book ids or catalog names; `categories`, `tags` and `namePatterns`
match any of their entries; `languages` restricts the shelf to matching books.
Custom shelves override a built-in shelf with the same name. `KIWIX_SHELVES`
is merged after `KIWIX_SHELVES_FILE`, so inline definitions win on conflicts.

## Kiwix-serve behaviour the bridge accounts for

- **Full-text search is per book.** `kiwix-serve` has no cross-book search
  endpoint; the bridge does the fan-out and merge.
- **The search endpoint returns HTML.** Results and snippets are parsed from
  the server-rendered page; no JSON search API is assumed.
- **Not every ZIM has a full-text index.** Books that reject `/search` are
  reported as such and remain reachable through `kiwix_suggest` and
  `kiwix_read`. Some catalogue metadata is stale, so the bridge probes the
  live server rather than trusting tags alone.
- **Search latency varies widely by book.** Large indexes can take several
  seconds. Defaults favour bounded latency with partial results over waiting
  for every book.
- **Article pages contain site chrome.** `kiwix_read` extracts the readable
  body and returns citations that map back to the ZIM path.

## Optional reranking

Lexical search plus a cross-encoder reranker is a strong, cheap retrieval
combination without storing any document embeddings. Set both
`KIWIX_RERANK_URL` and `KIWIX_RERANK_MODEL` to enable it. Both base URLs like
`http://localhost:4000/v1` and full endpoints like
`http://localhost:4000/v1/rerank` are accepted; `/rerank` is appended when
missing. `KIWIX_RERANK_API_KEY` adds a bearer token if needed.

When enabled, `kiwix_search` sends the merged top candidates (up to
`KIWIX_RERANK_TOP_K`) to the reranker and reorders them. If the endpoint is
unset, unreachable, times out or returns an error, the bridge silently falls
back to reciprocal-rank ordering and records the fallback reason in the result
metadata.

## Docker & Compose

**Standalone** against an existing `kiwix-serve`: set `KIWIX_BASE_URL` in
`.env` (use `http://host.docker.internal:7272` when `kiwix-serve` runs on the
Docker host), then:

```bash
docker compose up -d
```

**Bundled** with `kiwix-serve` in the same Compose project: put your `.zim`
files in `./zims`, then:

```bash
docker compose --profile with-kiwix up -d
```

The bundled profile serves your ZIMs inside the Compose network at
`http://kiwix-serve:8080` and defaults `KIWIX_BASE_URL` to that address.
`kiwix-mcp` listens on port `8788` (`KIWIX_MCP_PORT` overrides the published
port).

## Documentation

The full documentation site is built with [Zudoku](https://zudoku.dev/) from
`docs/` (an isolated package with its own dependencies) and its OpenAPI spec at
`docs/apis/openapi.yaml`.

```bash
npm run docs:install  # install docs dependencies (once)
npm run docs:dev      # local docs dev server
npm run docs:build    # verify the docs build
```

See [`AGENT.md`](AGENT.md) for the contributor/agent guide covering
documentation rules, private-data hygiene, architecture standards and the
pre-commit verification checklist.

## Development & testing

```bash
npm run typecheck   # TypeScript checks
npm test            # unit tests (vitest)
npm run build       # compile to dist/
npm run smoke:live  # live smoke test against a running kiwix-serve
```

`npm run dev:stdio` and `npm run dev:http` run from TypeScript sources with
`tsx`; `npm run test:watch` runs tests in watch mode. `smoke:live` uses the
configured `KIWIX_BASE_URL` and needs a reachable `kiwix-serve` instance.

## Non-goals

- Ingesting ZIM content into an external database or vector store
- Building or rebuilding full-text indexes
- Embedding generation
- Replacing `kiwix-serve`
- Harness-specific integrations

# kiwix-mcp

A lightweight MCP bridge that makes a [kiwix-serve](https://wiki.kiwix.org/wiki/Kiwix-serve)
instance available to any MCP-capable agent harness.

Point it at one running `kiwix-serve` URL and your agent can search the whole
offline library, read articles and cite them. No ingestion pipeline, no
embedding index, no vector database, no state to maintain.

> **Status:** design document. The package layout and implementation are being
> scaffolded; this file is the contract for what the server should do.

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

## Configuration

The only required setting is the base URL of a running `kiwix-serve` instance:

```dotenv
KIWIX_BASE_URL=http://localhost:7272
```

Copy `.env.example` to `.env` and set `KIWIX_BASE_URL`. Everything else has a
sensible default and is optional.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `KIWIX_BASE_URL` | yes | — | Base URL of the `kiwix-serve` instance, no trailing slash required |
| `KIWIX_MCP_HOST` | no | `127.0.0.1` | Bind address for the streamable HTTP transport |
| `KIWIX_MCP_PORT` | no | `8788` | Port for the streamable HTTP transport |
| `KIWIX_SEARCH_DEADLINE_MS` | no | `8000` | Overall deadline for a cross-book search; partial results are returned |
| `KIWIX_RERANK_URL` | no | — | Optional OpenAI-style `/rerank` endpoint to reorder candidates |
| `KIWIX_RERANK_MODEL` | no | — | Model name for the optional reranker |
| `KIWIX_RERANK_API_KEY` | no | — | Bearer token for the optional reranker |

`.env` is git-ignored so a local instance URL never leaks into the repository.

## MCP tool surface

The server exposes a small set of verbs. Tools return compact results and
stable citation links rather than raw HTML.

### `kiwix_books`

List or filter the library catalogue (`catalog/v2/entries`): book name, title,
description, language, category, tags, article count and the internal book id
used by the other tools. Results are cached in memory.

### `kiwix_search`

Search one or more books for a pattern.

- `query` (required)
- `books` (optional): explicit list of book ids; when omitted, fan out across
  the library (optionally filtered by `language`, `category` or a named shelf)
- `language` / `category` / `shelf` (optional filters)
- `limit` (default 10)

`kiwix-serve` searches one book at a time and returns HTML without relevance
scores. The bridge fans requests out concurrently, applies a per-book timeout
and an overall deadline, deduplicates hits and returns what arrived in time
together with partial-result metadata (which books answered, timed out or have
no full-text index). Cross-book ordering uses reciprocal rank by default; if a
reranker is configured, the merged head is reordered by it.

Each hit includes the book id, path, title, snippet, word count and a
`kiwix://<book>/<path>` citation URI.

### `kiwix_read`

Read an article or page from a book.

- `book` + `path`, or a `kiwix://` URI from a search result
- `max_chars` (optional) and `offset` (optional) for long pages

Fetches the page from `/content/<book>/<path>`, strips the Kiwix chrome and
navigation, converts the body to clean Markdown/text and rewrites internal
links to `kiwix://` URIs so follow-up reads stay inside the tool surface.

Some ZIMs contain non-HTML payloads (PDFs, images, data files). The bridge
reports unsupported media types clearly instead of returning binary noise.

### `kiwix_suggest`

Title suggestions for a book (`/suggest?content=<book>&term=...`). Useful for
quick lookups and as a fallback for ZIMs without a full-text index.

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
combination without storing any document embeddings. If `KIWIX_RERANK_URL` and
`KIWIX_RERANK_MODEL` are set, `kiwix_search` sends the merged top candidates to
the reranker and reorders them. If the endpoint is unset or unreachable, the
bridge silently falls back to reciprocal-rank ordering and says so in the
result metadata.

## Non-goals

- Ingesting ZIM content into an external database or vector store
- Building or rebuilding full-text indexes
- Embedding generation
- Replacing `kiwix-serve`
- Harness-specific integrations

## Roadmap

1. Repository scaffold and package metadata
2. MCP server with `kiwix_books`, `kiwix_search`, `kiwix_read`, `kiwix_suggest`
3. Streamable HTTP and stdio transports
4. Optional reranker hook and named shelf presets
5. Container image and example compose file

# AGENT.md

Authoritative working guide for AI agent sessions in this repository.

## Project Overview & Non-Goals

`kiwix-mcp` is a lightweight, stateless MCP bridge over `kiwix-serve`. It
forwards search, suggestion, catalogue and article reads to an existing
`kiwix-serve` instance and returns compact, citation-friendly results.

Non-goals (do not add these):

- Vector databases or embedding generation
- An ingestion/indexing pipeline
- Replacing `kiwix-serve` or rebuilding ZIM indexes
- Harness-specific code or SDKs
- Heavy runtime dependencies — keep root `package.json` dependencies minimal

## Repository Layout

- `src/` — TypeScript ESM sources (entry point `index.ts`, MCP server wiring
  `server.ts`, transports, kiwix-serve clients/parsers, ranking/rerank, shelves,
  config, URI helpers).
- `tests/` — Vitest unit/integration tests; deterministic and offline (use
  injected `fetchFn`, never a live server).
- `scripts/` — developer utilities such as `smoke-live.ts` (`npm run smoke:live`).
- `docs/` — isolated Zudoku documentation portal (`docs/pages/` MDX pages,
  `docs/apis/openapi.yaml`, `docs/zudoku.config.ts`). It has its own
  `package.json`; **never move Zudoku/React dependencies into the root
  `package.json`**.
- `skills/` — agent onboarding skill (`skills/kiwix-mcp/SKILL.md` plus
  `skills/kiwix-mcp/references/client-configs.md`).
- `Dockerfile`, `docker-compose.yml`, `.dockerignore` — container setup
  (standalone and bundled `kiwix-serve` profile).
- `.env.example` — template for local configuration. `.env` is local-only and
  git-ignored.

## Mandatory Documentation Policy (Critical)

Every feature, tool change, parameter change, environment variable, CLI flag,
shelf preset, transport/HTTP route change, or architectural change **must** be
documented in the same change/PR before committing:

1. Update the relevant Zudoku MDX page(s) in `docs/pages/` and update
   `docs/zudoku.config.ts` navigation when adding or renaming pages.
2. Update `docs/apis/openapi.yaml` whenever HTTP transport routes (`/mcp`,
   `/healthz`), status codes, or headers change.
3. Update `README.md` when top-level quick start, tool list, configuration
   table, or scripts change.
4. Update `.env.example` whenever an environment variable is added, renamed, or
   removed.
5. Update `skills/kiwix-mcp/SKILL.md` and
   `skills/kiwix-mcp/references/client-configs.md` whenever connection setup,
   auth headers, environment variables, or MCP tools change.
6. Keep MDX valid: wrap `<placeholder>` and `{braces}` in backticks or code
   blocks so JSX parsing never breaks.
7. Always verify documentation with `npm run docs:build`.

## Zero Private Data & Secrets Policy (Critical)

- `.env` is git-ignored and local-only. **Never read or commit `.env`** and
  never leak private LAN IPs, local hostnames, internal URLs, or API keys into
  any tracked file (`src/`, `tests/`, `scripts/`, `docs/`, `README.md`,
  `Dockerfile`, `docker-compose.yml`, commit messages).
- Always use generic placeholders in docs, examples, and tests:
  `http://localhost:7272`, `http://localhost:4000/v1`, `your-api-key`.
- `KIWIX_MCP_AUTH_KEY` is a secret: never commit or echo its real value. Keep
  `/healthz` unauthenticated and use constant-time comparison for `/mcp` auth
  checks.
- Before every commit/push:
  - Grep tracked/staged files for private data patterns: `192.168.`, `10.`,
    `172.16.`–`172.31.`, `.local`, `sk-`, `Bearer ` (use placeholders like
    `Bearer your-api-key` only where required).
  - Check `git status` and `git diff --cached` to confirm `.env` is untouched
    and untracked.

## Coding & Architecture Standards

- TypeScript ESM with `"module": "NodeNext"`: always use `.js` extensions on
  relative imports (e.g. `./uri.js`). Respect `strict: true` and
  `noUncheckedIndexedAccess: true`.
- Network modules must accept injectable `fetchFn?: FetchFn` so unit tests
  stay deterministic and offline.
- In `stdio` transport mode, **never write logs to `stdout`** — `stdout` belongs
  strictly to MCP JSON-RPC. Log diagnostics to `stderr` only.
- Respect real-world `kiwix-serve` quirks:
  - Never trust `_ftindex:no` tags alone; probe the live server.
  - Handle HTML entities and `kind: "pattern"` in `/suggest`.
  - Track redirects in `kiwix_read`.
  - Never leak raw HTML tables/chrome into Markdown.
  - Cancel binary response bodies for unsupported media types.
- Keep `kiwix_search` bounded by per-book timeouts and overall deadlines.
- Reranker failures must always silently fall back to reciprocal rank fusion
  (RRF) with fallback metadata.

## Required Verification Checklist Before Every Commit

- [ ] `npm run typecheck`
- [ ] `npm run build`
- [ ] `npm test`
- [ ] `npm run docs:build`
- [ ] Secret/private-data audit on staged changes (`git status`, `git diff --cached`)
- [ ] Optional: when a local `.env` exists, run `npm run smoke:live` to verify
      live integration (never commit `.env`)

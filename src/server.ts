import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readArticle } from "./article.js";
import { CatalogCache } from "./catalog.js";
import {
  formatBooksResult,
  formatReadArticleResult,
  formatSearchResult,
  formatSuggestResult,
} from "./formatters.js";
import { searchLibrary } from "./search.js";
import { suggestTitles } from "./suggest.js";
import type { FetchFn, KiwixConfig } from "./types.js";

export interface KiwixServerContext {
  config: KiwixConfig;
  catalog: CatalogCache;
  fetchFn: FetchFn;
}

export function createKiwixServerContext(
  config: KiwixConfig,
  deps?: { fetchFn?: FetchFn; catalog?: CatalogCache },
): KiwixServerContext {
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;
  const catalog =
    deps?.catalog ??
    new CatalogCache({
      baseUrl: config.baseUrl,
      ttlMs: config.catalogTtlMs,
      customShelves: config.customShelves,
      fetchFn,
    });

  return { config, catalog, fetchFn };
}

function formatToolError(err: unknown): {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
} {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: `Error: ${err instanceof Error ? err.message : String(err)}`,
      },
    ],
  };
}

export function createKiwixMcpServer(context: KiwixServerContext): McpServer {
  const server = new McpServer({ name: "kiwix-mcp", version: "0.1.0" });

  server.registerTool(
    "kiwix_books",
    {
      description:
        "List or filter books in the kiwix-serve library catalogue (catalog/v2/entries). Returns book ids (used by other tools), titles, descriptions, languages, categories, tags, article counts, and optional shelf summaries.",
      inputSchema: {
        query: z.string().optional(),
        language: z.string().optional(),
        category: z.string().optional(),
        shelf: z.string().optional(),
        tag: z.string().optional(),
        books: z.array(z.string()).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
        refresh: z.boolean().optional(),
        include_shelves: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({
      query,
      language,
      category,
      shelf,
      tag,
      books,
      limit,
      offset,
      refresh,
      include_shelves,
    }) => {
      try {
        const result = await context.catalog.listBooks({
          query,
          language,
          category,
          shelf,
          tag,
          books,
          limit,
          offset,
          forceRefresh: refresh,
          includeShelves: include_shelves,
        });
        return {
          content: [{ type: "text" as const, text: formatBooksResult(result) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "kiwix_search",
    {
      description:
        "Full-text search across one or more Kiwix books with concurrent fan-out, bounded latency, partial-result metadata, RRF merging, optional reranking, and stable kiwix:// citation URIs.",
      inputSchema: {
        query: z.string().min(1),
        books: z.array(z.string()).optional(),
        language: z.string().optional(),
        category: z.string().optional(),
        shelf: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        deadline_ms: z.number().int().min(100).optional(),
        rerank: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({
      query,
      books,
      language,
      category,
      shelf,
      limit,
      deadline_ms,
      rerank,
    }) => {
      try {
        const result = await searchLibrary(
          {
            query,
            books,
            language,
            category,
            shelf,
            limit,
            deadlineMs: deadline_ms,
            rerank,
          },
          {
            config: context.config,
            catalog: context.catalog,
            fetchFn: context.fetchFn,
          },
        );
        return {
          content: [
            { type: "text" as const, text: formatSearchResult(result) },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "kiwix_read",
    {
      description:
        "Read an article or page from a Kiwix book by kiwix://<book>/<path> URI or book + path. Strips site chrome, converts HTML to clean Markdown, rewrites internal links to kiwix:// URIs, supports pagination via offset and max_chars, and reports non-HTML binary media types clearly.",
      inputSchema: {
        uri: z.string().optional(),
        book: z.string().optional(),
        path: z.string().optional(),
        max_chars: z.number().int().min(1).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ uri, book, path, max_chars, offset }) => {
      try {
        const result = await readArticle(
          context.config.baseUrl,
          { uri, book, path, maxChars: max_chars, offset },
          {
            fetchFn: context.fetchFn,
            defaultMaxChars: context.config.defaultMaxChars,
          },
        );
        return {
          content: [
            { type: "text" as const, text: formatReadArticleResult(result) },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "kiwix_suggest",
    {
      description:
        "Title autocomplete suggestions for a specific Kiwix book (/suggest). Useful for quick title lookup and as a fallback for books without a full-text search index.",
      inputSchema: {
        book: z.string().min(1),
        term: z.string().min(1),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ book, term, limit }) => {
      try {
        const result = await suggestTitles(
          context.config.baseUrl,
          { book, term, limit },
          { fetchFn: context.fetchFn },
        );
        return {
          content: [
            { type: "text" as const, text: formatSuggestResult(result) },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  return server;
}

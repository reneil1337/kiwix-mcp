import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CatalogCache } from "../src/catalog.js";
import { main } from "../src/index.js";
import {
  createKiwixMcpServer,
  createKiwixServerContext,
  type KiwixServerContext,
} from "../src/server.js";
import type { FetchFn, KiwixConfig } from "../src/types.js";

const BASE_URL = "https://kiwix.example.test";

const CATALOG_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <totalResults>2</totalResults>
  <entry>
    <id>urn:uuid:11111111-1111-1111-1111-111111111111</id>
    <title>Wikipedia (English)</title>
    <updated>2026-01-15T00:00:00Z</updated>
    <summary>Offline encyclopedia articles</summary>
    <language>eng</language>
    <name>wikipedia_en_all_maxi</name>
    <flavour>maxi</flavour>
    <category>wikipedia</category>
    <tags>_ftindex:yes;_category:wikipedia</tags>
    <articleCount>6600000</articleCount>
    <mediaCount>12000</mediaCount>
    <link type="text/html" href="/content/wikipedia_en_all_maxi" />
  </entry>
  <entry>
    <id>urn:uuid:22222222-2222-2222-2222-222222222222</id>
    <title>Wiktionary (English)</title>
    <updated>2026-01-15T00:00:00Z</updated>
    <summary>Offline dictionary entries</summary>
    <language>eng</language>
    <name>wiktionary_en_all_maxi</name>
    <flavour>maxi</flavour>
    <category>wiktionary</category>
    <tags>_ftindex:yes;_category:wiktionary</tags>
    <articleCount>1200000</articleCount>
    <mediaCount>500</mediaCount>
    <link type="text/html" href="/content/wiktionary_en_all_maxi" />
  </entry>
</feed>`;

const WATER_ARTICLE_HTML = `<!doctype html>
<html>
  <head>
    <title>Water - Wikipedia</title>
  </head>
  <body>
    <div id="kiwixtoolbar">Kiwix toolbar chrome</div>
    <div class="kiwix">Kiwix banner chrome</div>
    <header><h1 class="pcs-edit-section-title">Water</h1></header>
    <div id="mw-content-text">
      <div class="mw-parser-output">
        <p>Water is an <a href="Inorganic_compound">inorganic compound</a>.</p>
        <p>See also <a href="https://example.org/external">external source</a>.</p>
        <div class="navbox">navigation chrome</div>
      </div>
    </div>
  </body>
</html>`;

function makeConfig(overrides: Partial<KiwixConfig> = {}): KiwixConfig {
  return {
    baseUrl: BASE_URL,
    host: "mcp.example.test",
    port: 8788,
    transport: "stdio",
    searchDeadlineMs: 2000,
    perBookTimeoutMs: 1000,
    searchConcurrency: 4,
    catalogTtlMs: 300000,
    defaultMaxChars: 20000,
    customShelves: [],
    ...overrides,
  };
}

function xmlResponse(
  body: string,
  status = 200,
  statusText = "OK",
): Response {
  return new Response(body, {
    status,
    statusText,
    headers: { "content-type": "application/atom+xml; charset=utf-8" },
  });
}

function htmlResponse(
  body: string,
  status = 200,
  statusText = "OK",
): Response {
  return new Response(body, {
    status,
    statusText,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function jsonResponse(
  body: unknown,
  status = 200,
  statusText = "OK",
): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function renderSearchResultsHtml(
  items: Array<{
    href: string;
    title: string;
    snippet: string;
    bookTitle?: string;
  }>,
): string {
  const listItems = items
    .map(
      (item) => `<li>
        <a href="${item.href}">${item.title}</a>
        ${item.bookTitle !== undefined ? `<span class="book-title">from ${item.bookTitle}</span>` : ""}
        <cite>${item.snippet}</cite>
      </li>`,
    )
    .join("\n");
  return `<!doctype html>
<html>
  <body>
    <div class="results">
      <ul>
        ${listItems}
      </ul>
    </div>
  </body>
</html>`;
}

type MockFetchHandler = (
  url: URL,
  init?: RequestInit,
) => Response | Promise<Response>;

function createMockFetch(handler: MockFetchHandler) {
  const calls: string[] = [];
  const mock = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const url = new URL(rawUrl);
      calls.push(url.toString());
      return handler(url, init);
    },
  );
  return { fetchFn: mock as unknown as FetchFn, calls, mock };
}

interface TestSession {
  client: Client;
  close(): Promise<void>;
}

async function connectClient(
  context: KiwixServerContext,
): Promise<TestSession> {
  const server = createKiwixMcpServer(context);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({
    name: "kiwix-mcp-test-client",
    version: "0.0.0",
  });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    async close(): Promise<void> {
      await client.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    },
  };
}

function extractText(
  result: Awaited<ReturnType<Client["callTool"]>>,
): string {
  for (const item of result.content) {
    if (item.type === "text") {
      return item.text;
    }
  }
  return "";
}

function catalogMock() {
  return createMockFetch((url) => {
    if (url.pathname === "/catalog/v2/entries") {
      return xmlResponse(CATALOG_XML);
    }
    return new Response("Not found", { status: 404, statusText: "Not Found" });
  });
}

describe("MCP tool registration", () => {
  it("exposes exactly the four kiwix tools with read-only annotations", async () => {
    const mock = catalogMock();
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const { tools } = await session.client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "kiwix_books",
        "kiwix_read",
        "kiwix_search",
        "kiwix_suggest",
      ]);

      for (const tool of tools) {
        expect(tool.description).toBeTruthy();
        expect(tool.inputSchema).toBeDefined();
        expect(tool.annotations).toMatchObject({
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        });
      }

      const booksTool = tools.find((tool) => tool.name === "kiwix_books");
      expect(booksTool?.inputSchema.properties).toHaveProperty(
        "include_shelves",
      );
      const searchTool = tools.find((tool) => tool.name === "kiwix_search");
      expect(searchTool?.inputSchema.properties).toHaveProperty(
        "deadline_ms",
      );
      const readTool = tools.find((tool) => tool.name === "kiwix_read");
      expect(readTool?.inputSchema.properties).toHaveProperty("max_chars");
      const suggestTool = tools.find((tool) => tool.name === "kiwix_suggest");
      expect(suggestTool?.inputSchema.properties).toHaveProperty("term");
    } finally {
      await session.close();
    }
  });
});

describe("kiwix_books", () => {
  it("lists and filters books and includes optional shelf summaries", async () => {
    const mock = catalogMock();
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const result = await session.client.callTool({
        name: "kiwix_books",
        arguments: { query: "encyclopedia", include_shelves: true },
      });
      expect(result.isError).not.toBe(true);
      const text = extractText(result);
      expect(text).toContain("Showing 1–1 of 1 books");
      expect(text).toContain("wikipedia_en_all_maxi");
      expect(text).toContain("articles: 6600000");
      expect(text).not.toContain("wiktionary_en_all_maxi");
      expect(text).toContain("### Shelves");
      expect(text).toContain("**encyclopedia** (1 book)");
      expect(mock.calls).toEqual([
        `${BASE_URL}/catalog/v2/entries?count=-1`,
      ]);
    } finally {
      await session.close();
    }
  });
});

describe("kiwix_search", () => {
  it("fans out across books and returns kiwix:// citation URIs", async () => {
    const mock = createMockFetch((url) => {
      if (url.pathname === "/catalog/v2/entries") {
        return xmlResponse(CATALOG_XML);
      }
      if (url.pathname === "/search") {
        const content = url.searchParams.get("content");
        if (content === "wikipedia_en_all_maxi") {
          return htmlResponse(
            renderSearchResultsHtml([
              {
                href: "/content/wikipedia_en_all_maxi/A/Water",
                title: "Water",
                snippet:
                  "Water is a chemical substance that covers most of Earth's surface.",
                bookTitle: "Wikipedia (English)",
              },
            ]),
          );
        }
        if (content === "wiktionary_en_all_maxi") {
          return htmlResponse(renderSearchResultsHtml([]));
        }
      }
      return new Response("Not found", {
        status: 404,
        statusText: "Not Found",
      });
    });
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const result = await session.client.callTool({
        name: "kiwix_search",
        arguments: {
          query: "water",
          language: "en",
          limit: 5,
          rerank: false,
        },
      });
      expect(result.isError).not.toBe(true);
      const text = extractText(result);
      expect(text).toContain('## Search results for "water"');
      expect(text).toContain("books: 2/2 answered (1 with hits)");
      expect(text).toContain("**Water** — `kiwix://wikipedia_en_all_maxi/A/Water`");
      expect(text).toContain("Water is a chemical substance");
      expect(
        mock.calls.some(
          (calledUrl) =>
            calledUrl.includes(
              "/search?content=wikipedia_en_all_maxi",
            ) && calledUrl.includes("pattern=water"),
        ),
      ).toBe(true);
    } finally {
      await session.close();
    }
  });
});

describe("kiwix_read", () => {
  it("reads an article by kiwix:// URI and rewrites internal links", async () => {
    const mock = createMockFetch((url) => {
      if (url.pathname === "/content/wikipedia_en_all_maxi/A/Water") {
        return htmlResponse(WATER_ARTICLE_HTML);
      }
      return new Response("Not found", {
        status: 404,
        statusText: "Not Found",
      });
    });
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const result = await session.client.callTool({
        name: "kiwix_read",
        arguments: { uri: "kiwix://wikipedia_en_all_maxi/A/Water" },
      });
      expect(result.isError).not.toBe(true);
      const text = extractText(result);
      expect(text).toContain("# Water");
      expect(text).toContain("URI: `kiwix://wikipedia_en_all_maxi/A/Water`");
      expect(text).toContain(
        "[inorganic compound](kiwix://wikipedia_en_all_maxi/A/Inorganic_compound)",
      );
      expect(text).toContain("https://example.org/external");
      expect(text).not.toContain("Kiwix toolbar chrome");
      expect(text).not.toContain("navigation chrome");
      expect(mock.calls).toEqual([
        `${BASE_URL}/content/wikipedia_en_all_maxi/A/Water`,
      ]);
    } finally {
      await session.close();
    }
  });

  it("supports pagination via max_chars and offset", async () => {
    const mock = createMockFetch((url) => {
      if (url.pathname === "/content/wikipedia_en_all_maxi/A/Water") {
        return htmlResponse(WATER_ARTICLE_HTML);
      }
      return new Response("Not found", {
        status: 404,
        statusText: "Not Found",
      });
    });
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const first = await session.client.callTool({
        name: "kiwix_read",
        arguments: {
          uri: "kiwix://wikipedia_en_all_maxi/A/Water",
          max_chars: 40,
        },
      });
      expect(first.isError).not.toBe(true);
      const firstText = extractText(first);
      expect(firstText).toContain("Chars: 0–40 of ");
      expect(firstText).toContain("Truncated.");
      const offsetMatch = firstText.match(/offset=(\d+)/);
      expect(offsetMatch).not.toBeNull();
      const nextOffset = Number(offsetMatch?.[1]);

      const second = await session.client.callTool({
        name: "kiwix_read",
        arguments: {
          uri: "kiwix://wikipedia_en_all_maxi/A/Water",
          max_chars: 40,
          offset: nextOffset,
        },
      });
      expect(second.isError).not.toBe(true);
      expect(extractText(second)).toContain(`Chars: ${nextOffset}–`);
    } finally {
      await session.close();
    }
  });

  it("reports non-HTML binary media types clearly", async () => {
    const mock = createMockFetch((url) => {
      if (url.pathname === "/content/files/docs/guide.pdf") {
        return new Response(null, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-length": "2048",
          },
        });
      }
      return new Response("Not found", {
        status: 404,
        statusText: "Not Found",
      });
    });
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const result = await session.client.callTool({
        name: "kiwix_read",
        arguments: { book: "files", path: "docs/guide.pdf" },
      });
      expect(result.isError).not.toBe(true);
      const text = extractText(result);
      expect(text).toContain("# Unsupported media type");
      expect(text).toContain("URI: `kiwix://files/docs/guide.pdf`");
      expect(text).toContain("Content-Type: application/pdf");
      expect(text).toContain("Size: 2.0 KB");
    } finally {
      await session.close();
    }
  });
});

describe("kiwix_suggest", () => {
  it("returns title suggestions with kiwix:// URIs and full-text fallback metadata", async () => {
    const mock = createMockFetch((url) => {
      if (url.pathname === "/suggest") {
        return jsonResponse([
          {
            value: "Water",
            label: "&lt;b&gt;Water&lt;/b&gt;",
            kind: "path",
            path: "A/Water",
          },
          {
            value: "Water Lilies",
            label: "&lt;b&gt;Water&lt;/b&gt; Lilies",
            kind: "path",
            path: "A/Water_Lilies",
          },
          { value: "water ", kind: "pattern" },
        ]);
      }
      return new Response("Not found", {
        status: 404,
        statusText: "Not Found",
      });
    });
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const result = await session.client.callTool({
        name: "kiwix_suggest",
        arguments: {
          book: "wikipedia_en_all_maxi",
          term: "wat",
          limit: 5,
        },
      });
      expect(result.isError).not.toBe(true);
      const text = extractText(result);
      expect(text).toContain(
        '## Suggestions for "wat" in wikipedia_en_all_maxi',
      );
      expect(text).toContain("**Water** — `kiwix://wikipedia_en_all_maxi/A/Water`");
      expect(text).toContain(
        "`kiwix://wikipedia_en_all_maxi/A/Water_Lilies`",
      );
      expect(text).toContain(
        "Full-text search via `kiwix_search` is also available for this book.",
      );
    } finally {
      await session.close();
    }
  });
});

describe("tool error handling", () => {
  it("returns isError when kiwix_read has neither uri nor book", async () => {
    const mock = createMockFetch(() => {
      throw new Error("fetch should not be called");
    });
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const result = await session.client.callTool({
        name: "kiwix_read",
        arguments: {},
      });
      expect(result.isError).toBe(true);
      expect(extractText(result)).toBe(
        "Error: Either uri or book must be provided",
      );
      expect(mock.calls).toHaveLength(0);
    } finally {
      await session.close();
    }
  });

  it("returns isError for an unknown shelf in kiwix_books", async () => {
    const mock = catalogMock();
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const result = await session.client.callTool({
        name: "kiwix_books",
        arguments: { shelf: "does-not-exist" },
      });
      expect(result.isError).toBe(true);
      expect(extractText(result)).toContain(
        'Error: Unknown shelf "does-not-exist"',
      );
    } finally {
      await session.close();
    }
  });

  it("returns isError for a 404 article in kiwix_read", async () => {
    const mock = createMockFetch(() => {
      return new Response("Not found", {
        status: 404,
        statusText: "Not Found",
      });
    });
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const result = await session.client.callTool({
        name: "kiwix_read",
        arguments: { uri: "kiwix://wikipedia_en_all_maxi/A/Missing" },
      });
      expect(result.isError).toBe(true);
      const text = extractText(result);
      expect(text).toContain(
        "Error: Article not found (HTTP 404): kiwix://wikipedia_en_all_maxi/A/Missing",
      );
    } finally {
      await session.close();
    }
  });

  it("returns isError for a 404 book in kiwix_suggest", async () => {
    const mock = createMockFetch(() => {
      return new Response("Not found", {
        status: 404,
        statusText: "Not Found",
      });
    });
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const session = await connectClient(context);
    try {
      const result = await session.client.callTool({
        name: "kiwix_suggest",
        arguments: { book: "missing_book", term: "water" },
      });
      expect(result.isError).toBe(true);
      expect(extractText(result)).toBe(
        "Error: Book not found: missing_book",
      );
    } finally {
      await session.close();
    }
  });
});

describe("shared CatalogCache", () => {
  it("reuses one CatalogCache across multiple server instances", async () => {
    const mock = catalogMock();
    const context = createKiwixServerContext(makeConfig(), {
      fetchFn: mock.fetchFn,
    });
    const firstSession = await connectClient(context);
    const secondSession = await connectClient(context);
    try {
      const firstResult = await firstSession.client.callTool({
        name: "kiwix_books",
        arguments: {},
      });
      const secondResult = await secondSession.client.callTool({
        name: "kiwix_books",
        arguments: {},
      });

      expect(firstResult.isError).not.toBe(true);
      expect(secondResult.isError).not.toBe(true);
      expect(extractText(firstResult)).toContain("wikipedia_en_all_maxi");
      expect(extractText(secondResult)).toContain("wikipedia_en_all_maxi");

      const catalogCalls = mock.calls.filter((calledUrl) =>
        calledUrl.includes("/catalog/v2/entries"),
      );
      expect(catalogCalls).toHaveLength(1);
    } finally {
      await firstSession.close();
      await secondSession.close();
    }
  });

  it("uses an injected CatalogCache when supplied in deps", async () => {
    const config = makeConfig();
    const catalogFetch = catalogMock();
    const otherFetch = createMockFetch(() => {
      return new Response("unexpected", { status: 500 });
    });
    const sharedCatalog = new CatalogCache({
      baseUrl: config.baseUrl,
      ttlMs: config.catalogTtlMs,
      customShelves: config.customShelves,
      fetchFn: catalogFetch.fetchFn,
    });
    const context = createKiwixServerContext(config, {
      catalog: sharedCatalog,
      fetchFn: otherFetch.fetchFn,
    });
    const firstSession = await connectClient(context);
    const secondSession = await connectClient(context);
    try {
      const firstResult = await firstSession.client.callTool({
        name: "kiwix_books",
        arguments: {},
      });
      const secondResult = await secondSession.client.callTool({
        name: "kiwix_books",
        arguments: {},
      });

      expect(extractText(firstResult)).toContain("wikipedia_en_all_maxi");
      expect(extractText(secondResult)).toContain("wikipedia_en_all_maxi");
      expect(
        catalogFetch.calls.filter((calledUrl) =>
          calledUrl.includes("/catalog/v2/entries"),
        ),
      ).toHaveLength(1);
      expect(otherFetch.calls).toHaveLength(0);
    } finally {
      await firstSession.close();
      await secondSession.close();
    }
  });
});

describe("main", () => {
  it("rejects when KIWIX_BASE_URL is missing", async () => {
    await expect(
      main({ env: {}, argv: [], loadDotenv: false }),
    ).rejects.toThrow("KIWIX_BASE_URL is required");
  });
});

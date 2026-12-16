import * as http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createKiwixMcpServer, createKiwixServerContext } from "../src/server.js";
import {
  startHttpTransport,
  type RunningHttpServer,
} from "../src/transports.js";
import type { KiwixConfig } from "../src/types.js";

const TEST_RERANK_API_KEY = "test-secret-key";

const CATALOG_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <totalResults>5</totalResults>
  <entry>
    <id>urn:uuid:11111111-1111-1111-1111-111111111111</id>
    <title>Wikipedia (English)</title>
    <updated>2026-01-15T00:00:00Z</updated>
    <summary>Offline encyclopedia articles</summary>
    <language>eng</language>
    <name>wikipedia_en_2025</name>
    <flavour>maxi</flavour>
    <category>wikipedia</category>
    <tags>_ftindex:yes;_category:wikipedia</tags>
    <articleCount>6500000</articleCount>
    <mediaCount>12000</mediaCount>
    <link type="text/html" href="/content/wiki_en_2025" />
  </entry>
  <entry>
    <id>urn:uuid:22222222-2222-2222-2222-222222222222</id>
    <title>Stack Exchange (English)</title>
    <updated>2026-01-15T00:00:00Z</updated>
    <summary>Questions and answers from Stack Exchange</summary>
    <language>eng</language>
    <name>stackexchange_en_2025</name>
    <flavour>maxi</flavour>
    <category>stack_exchange</category>
    <tags>_ftindex:no;_category:stack_exchange</tags>
    <articleCount>120000</articleCount>
    <mediaCount>100</mediaCount>
    <link type="text/html" href="/content/se_en_2025" />
  </entry>
  <entry>
    <id>urn:uuid:33333333-3333-3333-3333-333333333333</id>
    <title>No-index ZIM</title>
    <updated>2026-01-15T00:00:00Z</updated>
    <summary>A ZIM without a full-text index</summary>
    <language>eng</language>
    <name>noindex_en_2025</name>
    <flavour>maxi</flavour>
    <category>other</category>
    <tags>_ftindex:no;_category:other</tags>
    <articleCount>500</articleCount>
    <mediaCount>20</mediaCount>
    <link type="text/html" href="/content/noindex_en_2025" />
  </entry>
  <entry>
    <id>urn:uuid:44444444-4444-4444-4444-444444444444</id>
    <title>Slow ZIM</title>
    <updated>2026-01-15T00:00:00Z</updated>
    <summary>A ZIM with slow search responses</summary>
    <language>eng</language>
    <name>slow_en_2025</name>
    <flavour>maxi</flavour>
    <category>other</category>
    <tags>_ftindex:yes;_category:other</tags>
    <articleCount>900</articleCount>
    <mediaCount>10</mediaCount>
    <link type="text/html" href="/content/slow_en_2025" />
  </entry>
  <entry>
    <id>urn:uuid:55555555-5555-5555-5555-555555555555</id>
    <title>Multi-lang ZIM</title>
    <updated>2026-01-15T00:00:00Z</updated>
    <summary>A multilingual Stack Exchange ZIM</summary>
    <language>eng,deu</language>
    <name>multi_mul_2025</name>
    <flavour>maxi</flavour>
    <category>stack_exchange</category>
    <tags>_ftindex:yes;_category:stack_exchange</tags>
    <articleCount>3000</articleCount>
    <mediaCount>50</mediaCount>
    <link type="text/html" href="/content/multi_mul_2025" />
  </entry>
</feed>`;

interface SearchFixtureItem {
  href: string;
  title: string;
  snippet: string;
  bookTitle: string;
  words: string;
}

function renderSearchPage(items: SearchFixtureItem[]): string {
  const list = items
    .map(
      (item) => `<li>
        <a href="${item.href}">${item.title}</a>
        <span class="book-title">from ${item.bookTitle}</span>
        <span class="informations">${item.words} words</span>
        <cite>${item.snippet}</cite>
      </li>`,
    )
    .join("\n");
  return `<!doctype html>
<html>
  <head><title>Search results</title></head>
  <body>
    <div class="results">
      <div class="header">Results <b>1-${items.length}</b> of <b>${items.length}</b> for <b>water</b></div>
      <ul>
        ${list}
      </ul>
    </div>
  </body>
</html>`;
}

const WIKI_SEARCH_ITEMS: SearchFixtureItem[] = [
  {
    href: "/content/wiki_en_2025/A/Water",
    title: "Water",
    snippet: "Water is an inorganic compound essential to all known life on Earth.",
    bookTitle: "Wikipedia (English)",
    words: "1200",
  },
  {
    href: "/content/wiki_en_2025/A/H2O",
    title: "H2O",
    snippet: "H2O is the chemical formula for water.",
    bookTitle: "Wikipedia (English)",
    words: "450",
  },
];

const SEARCH_ITEMS: SearchFixtureItem[] = [
  {
    href: "/content/se_en_2025/A/Water_in_space",
    title: "Water in space",
    snippet: "Why does water behave differently in microgravity?",
    bookTitle: "Stack Exchange (English)",
    words: "300",
  },
  {
    href: "/content/se_en_2025/A/Heavy_water",
    title: "Heavy water",
    snippet: "Heavy water contains deuterium instead of ordinary hydrogen.",
    bookTitle: "Stack Exchange (English)",
    words: "800",
  },
];

const SUGGEST_PAYLOAD = [
  {
    value: "Water",
    label: "&lt;b&gt;Water&lt;/b&gt;",
    kind: "path",
    path: "A/Water",
  },
  {
    value: "Water&apos;s &apos;Special&apos; Properties",
    label:
      "&lt;b&gt;Water&lt;/b&gt;&apos;s &apos;Special&apos; Properties",
    kind: "path",
    path: "A/Water&apos;s_properties",
  },
  {
    value: "water ",
    label: "containing &apos;water&apos;...",
    kind: "pattern",
  },
];

const WATER_ARTICLE_HTML = `<!doctype html>
<html>
  <head>
    <title>Water - Wikipedia</title>
    <style>.page-style { color: red; }</style>
  </head>
  <body>
    <div id="kiwixtoolbar">Kiwix toolbar chrome</div>
    <div class="kiwix">Kiwix banner chrome</div>
    <header><h1 class="pcs-edit-section-title">Water</h1></header>
    <div id="mw-content-text">
      <div class="mw-parser-output">
        <p>Water is an <a href="Inorganic_compound">inorganic compound</a>.<style>.inline-style{display:none}</style> It is essential to all known life on Earth.</p>
        <p>See also <a href="https://example.org">external source</a> for more details.</p>
        <p>Water covers about seventy-one percent of Earth's surface and exists in liquid, solid, and gaseous states.</p>
        <p>Paragraph four adds enough text to verify pagination across chunks with offsets and max_chars limits.</p>
        <p>Paragraph five continues the article so the total length is comfortably above two hundred characters.</p>
        <div class="navbox">Navbox navigation chrome should be stripped</div>
      </div>
    </div>
  </body>
</html>`;

const PDF_BYTES = Buffer.concat([
  Buffer.from("%PDF-1.4\n"),
  Buffer.from("PDFBINARYGARBAGE\n"),
  Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x0a]),
  Buffer.from("%%EOF\n"),
]);

interface MockServer {
  server: http.Server;
  baseUrl: string;
  port: number;
  close(): Promise<void>;
}

type RequestHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
) => void | Promise<void>;

async function startMockServer(handler: RequestHandler): Promise<MockServer> {
  const server = http.createServer((req, res) => {
    try {
      const result = handler(req, res);
      if (result instanceof Promise) {
        result.catch(() => {
          if (!res.headersSent) {
            sendJson(res, 500, { error: "mock handler failure" });
          } else if (!res.writableEnded) {
            res.end();
          }
        });
      }
    } catch {
      if (!res.headersSent) {
        sendJson(res, 500, { error: "mock handler failure" });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(0, "127.0.0.1");
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new Error("Mock server did not bind to a TCP address");
  }

  return {
    server,
    port: address.port,
    baseUrl: `http://127.0.0.1:${address.port}`,
    async close(): Promise<void> {
      server.closeAllConnections?.();
      await new Promise<void>((resolve, reject) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    },
  };
}

function sendBody(
  res: http.ServerResponse,
  status: number,
  contentType: string,
  body: string | Buffer,
  extraHeaders: Record<string, string> = {},
): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  const payload =
    typeof body === "string" ? Buffer.from(body, "utf8") : body;
  res.statusCode = status;
  res.setHeader("content-type", contentType);
  res.setHeader("content-length", payload.byteLength);
  for (const [key, value] of Object.entries(extraHeaders)) {
    res.setHeader(key, value);
  }
  res.end(payload);
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
): void {
  sendBody(
    res,
    status,
    "application/json; charset=utf-8",
    JSON.stringify(body),
  );
}

const pendingSlowTimers = new Set<ReturnType<typeof setTimeout>>();

function scheduleDelayedResponse(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  delayMs: number,
  status: number,
  contentType: string,
  body: string,
): void {
  let finished = false;

  const timer = setTimeout(() => {
    pendingSlowTimers.delete(timer);
    if (finished) {
      return;
    }
    finished = true;
    if (res.destroyed || res.writableEnded) {
      return;
    }
    sendBody(res, status, contentType, body);
  }, delayMs);
  pendingSlowTimers.add(timer);

  const cancel = (): void => {
    if (finished) {
      return;
    }
    finished = true;
    clearTimeout(timer);
    pendingSlowTimers.delete(timer);
  };
  req.once("close", cancel);
  res.once("close", cancel);
}

function createKiwixMockHandler(): RequestHandler {
  return (req, res) => {
    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      sendBody(res, 405, "text/plain; charset=utf-8", "Method not allowed");
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      sendBody(res, 400, "text/plain; charset=utf-8", "Bad Request");
      return;
    }

    if (url.pathname === "/catalog/v2/entries") {
      sendBody(
        res,
        200,
        "application/atom+xml; charset=utf-8",
        CATALOG_XML,
      );
      return;
    }

    if (url.pathname === "/search") {
      const content = url.searchParams.get("content") ?? "";
      if (content === "wiki_en_2025") {
        sendBody(
          res,
          200,
          "text/html; charset=utf-8",
          renderSearchPage(WIKI_SEARCH_ITEMS),
        );
        return;
      }
      if (content === "se_en_2025") {
        sendBody(
          res,
          200,
          "text/html; charset=utf-8",
          renderSearchPage(SEARCH_ITEMS),
        );
        return;
      }
      if (content === "noindex_en_2025") {
        sendBody(
          res,
          404,
          "text/html; charset=utf-8",
          "<!doctype html><html><body><h1>Not Found</h1><p>The fulltext search engine is not available for this content.</p></body></html>",
        );
        return;
      }
      if (content === "multi_mul_2025") {
        sendBody(
          res,
          400,
          "text/html; charset=utf-8",
          "<!doctype html><html><body><h1>Bad Request</h1><p>Two or more books in different languages would participate in search</p></body></html>",
        );
        return;
      }
      if (content === "slow_en_2025") {
        scheduleDelayedResponse(
          req,
          res,
          2000,
          200,
          "text/html; charset=utf-8",
          renderSearchPage([
            {
              href: "/content/slow_en_2025/A/Slow_Water",
              title: "Slow Water",
              snippet: "A delayed result from the slow ZIM.",
              bookTitle: "Slow ZIM",
              words: "100",
            },
          ]),
        );
        return;
      }
      sendBody(
        res,
        404,
        "text/html; charset=utf-8",
        "<h1>Not Found</h1><p>No such book</p>",
      );
      return;
    }

    if (url.pathname === "/suggest") {
      const content = url.searchParams.get("content") ?? "";
      if (content.length === 0) {
        sendBody(res, 400, "text/plain; charset=utf-8", "Missing content");
        return;
      }
      if (
        content !== "wiki_en_2025" &&
        content !== "se_en_2025" &&
        content !== "noindex_en_2025"
      ) {
        sendBody(res, 404, "text/plain; charset=utf-8", "Book not found");
        return;
      }
      sendJson(res, 200, SUGGEST_PAYLOAD);
      return;
    }

    if (url.pathname === "/content/wiki_en_2025/A/Water") {
      sendBody(res, 200, "text/html; charset=utf-8", WATER_ARTICLE_HTML);
      return;
    }

    if (url.pathname === "/content/wiki_en_2025/A/H2O") {
      if (res.writableEnded || res.destroyed) {
        return;
      }
      res.writeHead(302, {
        Location: "/content/wiki_en_2025/A/Water",
        "content-length": "0",
      });
      res.end();
      return;
    }

    if (url.pathname === "/content/wiki_en_2025/I/diagram.pdf") {
      sendBody(res, 200, "application/pdf", PDF_BYTES);
      return;
    }

    if (url.pathname === "/content/wiki_en_2025/A/Inorganic_compound") {
      sendBody(
        res,
        200,
        "text/html; charset=utf-8",
        "<!doctype html><html><body><h1>Inorganic compound</h1><div id=\"mw-content-text\"><p>An inorganic compound is typically a chemical compound that lacks carbon-hydrogen bonds.</p></div></body></html>",
      );
      return;
    }

    sendBody(res, 404, "text/plain; charset=utf-8", "Not Found");
  };
}

interface RerankMockState {
  shouldFail: boolean;
  attempts: number;
  received: Array<{
    authorization?: string;
    model?: string;
    query?: string;
    documents: string[];
  }>;
}

const rerankState: RerankMockState = {
  shouldFail: false,
  attempts: 0,
  received: [],
};

function createRerankMockHandler(): RequestHandler {
  return (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method !== "POST" || url.pathname !== "/v1/rerank") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      raw += chunk;
    });
    req.on("end", () => {
      if (req.headers.authorization !== `Bearer ${TEST_RERANK_API_KEY}`) {
        sendJson(res, 401, { error: "Unauthorized" });
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        sendJson(res, 400, { error: "Invalid JSON" });
        return;
      }

      const record =
        parsed !== null && typeof parsed === "object"
          ? (parsed as Record<string, unknown>)
          : {};
      const model = record.model;
      const query = record.query;
      const documents = record.documents;
      if (
        typeof model !== "string" ||
        typeof query !== "string" ||
        !Array.isArray(documents) ||
        !documents.every((doc) => typeof doc === "string")
      ) {
        sendJson(res, 400, { error: "Invalid rerank request" });
        return;
      }

      rerankState.attempts += 1;
      rerankState.received.push({
        authorization: req.headers.authorization,
        model,
        query,
        documents,
      });

      if (rerankState.shouldFail) {
        sendJson(res, 500, { error: "mock reranker failure" });
        return;
      }

      // Reverse the incoming candidate order with strictly descending scores
      // so integration tests can verify rerank reordering deterministically.
      const results = documents.map((_doc, position) => ({
        index: documents.length - 1 - position,
        relevance_score: Number((1 - position * 0.01).toFixed(2)),
      }));
      sendJson(res, 200, { model, results });
    });
  };
}

let kiwixMock: MockServer | undefined;
let rerankMock: MockServer | undefined;
let running: RunningHttpServer | undefined;
let client: Client | undefined;

function makeTestConfig(
  kiwixBaseUrl: string,
  rerankBaseUrl: string,
): KiwixConfig {
  return {
    baseUrl: kiwixBaseUrl,
    host: "127.0.0.1",
    port: 0,
    transport: "http",
    searchDeadlineMs: 2000,
    perBookTimeoutMs: 1500,
    searchConcurrency: 8,
    catalogTtlMs: 300000,
    defaultMaxChars: 20000,
    customShelves: [],
    rerank: {
      url: `${rerankBaseUrl}/v1/rerank`,
      model: "test-reranker",
      apiKey: TEST_RERANK_API_KEY,
      timeoutMs: 2000,
      topK: 10,
    },
  };
}

interface ToolCallResult {
  text: string;
  isError: boolean;
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  if (!client) {
    throw new Error("MCP client is not connected");
  }
  const result = await client.callTool({ name, arguments: args });
  const content = Array.isArray(result.content) ? result.content : [];
  let text = "";
  for (const item of content) {
    if (
      item !== null &&
      typeof item === "object" &&
      "type" in item &&
      item.type === "text" &&
      "text" in item &&
      typeof item.text === "string"
    ) {
      text = item.text;
      break;
    }
  }
  return { text, isError: result.isError === true };
}

beforeAll(async () => {
  rerankState.shouldFail = false;
  rerankState.attempts = 0;
  rerankState.received.length = 0;

  kiwixMock = await startMockServer(createKiwixMockHandler());
  rerankMock = await startMockServer(createRerankMockHandler());

  const config = makeTestConfig(kiwixMock.baseUrl, rerankMock.baseUrl);
  const context = createKiwixServerContext(config);
  running = await startHttpTransport(
    () => createKiwixMcpServer(context),
    { host: "127.0.0.1", port: 0 },
  );

  const transport = new StreamableHTTPClientTransport(new URL(running.url));
  client = new Client({
    name: "kiwix-mcp-integration-test",
    version: "0.0.0",
  });
  await client.connect(transport);
});

afterAll(async () => {
  if (client) {
    const activeClient = client;
    client = undefined;
    await activeClient.close().catch(() => undefined);
  }
  if (running) {
    const activeServer = running;
    running = undefined;
    await activeServer.close().catch(() => undefined);
  }
  for (const timer of pendingSlowTimers) {
    clearTimeout(timer);
  }
  pendingSlowTimers.clear();
  if (kiwixMock) {
    const activeMock = kiwixMock;
    kiwixMock = undefined;
    await activeMock.close().catch(() => undefined);
  }
  if (rerankMock) {
    const activeMock = rerankMock;
    rerankMock = undefined;
    await activeMock.close().catch(() => undefined);
  }
});

describe("kiwix-mcp end-to-end over Streamable HTTP", () => {
  it("serves 200 OK on /healthz", async () => {
    expect(running).toBeDefined();
    const response = await fetch(running!.healthUrl);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      service: "kiwix-mcp",
    });
  });

  it("lists the four kiwix tools over MCP", async () => {
    expect(client).toBeDefined();
    const result = await client!.listTools();
    expect(result.tools.map((tool) => tool.name).sort()).toEqual([
      "kiwix_books",
      "kiwix_read",
      "kiwix_search",
      "kiwix_suggest",
    ]);
  });

  it("protects /mcp with KIWIX_MCP_AUTH_KEY while keeping /healthz public", async () => {
    const authKey = "test-mcp-auth-key";
    const config: KiwixConfig = {
      ...makeTestConfig(kiwixMock!.baseUrl, rerankMock!.baseUrl),
      authKey,
    };
    const context = createKiwixServerContext(config);
    const protectedServer = await startHttpTransport(
      () => createKiwixMcpServer(context),
      { host: "127.0.0.1", port: 0, authKey },
    );
    let protectedClient: Client | undefined;
    try {
      const health = await fetch(protectedServer.healthUrl);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({
        status: "ok",
        service: "kiwix-mcp",
      });

      const unauthorized = await fetch(protectedServer.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: {
              name: "kiwix-mcp-unauth-integration-test",
              version: "0.0.0",
            },
          },
        }),
      });
      expect(unauthorized.status).toBe(401);
      expect(unauthorized.headers.get("www-authenticate")).toBe(
        'Bearer realm="kiwix-mcp"',
      );
      expect(await unauthorized.json()).toEqual({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized" },
        id: null,
      });

      const transport = new StreamableHTTPClientTransport(
        new URL(protectedServer.url),
        {
          requestInit: {
            headers: { Authorization: `Bearer ${authKey}` },
          },
        },
      );
      protectedClient = new Client({
        name: "kiwix-mcp-auth-integration-test",
        version: "0.0.0",
      });
      await protectedClient.connect(transport);

      const result = await protectedClient.callTool({
        name: "kiwix_books",
        arguments: { include_shelves: true, limit: 50 },
      });
      expect(result.isError === true).toBe(false);
      const content = Array.isArray(result.content) ? result.content : [];
      let text = "";
      for (const item of content) {
        if (
          item !== null &&
          typeof item === "object" &&
          "type" in item &&
          item.type === "text" &&
          "text" in item &&
          typeof item.text === "string"
        ) {
          text = item.text;
          break;
        }
      }
      expect(text).toContain("Showing 1–5 of 5 books");
      expect(text).toContain("wiki_en_2025");
      expect(text).toContain("se_en_2025");
    } finally {
      if (protectedClient) {
        await protectedClient.close().catch(() => undefined);
      }
      await protectedServer.close().catch(() => undefined);
    }
  });

  it("lists books with shelves, shelf filters, and language filters", async () => {
    const all = await callTool("kiwix_books", {
      include_shelves: true,
      limit: 50,
    });
    expect(all.isError).toBe(false);
    expect(all.text).toContain("Showing 1–5 of 5 books");
    expect(all.text).toContain("wiki_en_2025");
    expect(all.text).toContain("se_en_2025");
    expect(all.text).toContain("noindex_en_2025");
    expect(all.text).toContain("slow_en_2025");
    expect(all.text).toContain("multi_mul_2025");
    expect(all.text).toContain("### Shelves");
    expect(all.text).toContain("**qa** (2 books)");
    expect(all.text).toContain("**encyclopedia** (1 book)");

    const qa = await callTool("kiwix_books", {
      shelf: "qa",
      include_shelves: true,
    });
    expect(qa.isError).toBe(false);
    expect(qa.text).toContain("Showing 1–2 of 2 books");
    expect(qa.text).toContain("se_en_2025");
    expect(qa.text).toContain("multi_mul_2025");
    expect(qa.text).not.toContain("wiki_en_2025");
    expect(qa.text).not.toContain("noindex_en_2025");
    expect(qa.text).not.toContain("slow_en_2025");

    const english = await callTool("kiwix_books", { language: "en" });
    expect(english.isError).toBe(false);
    expect(english.text).toContain("Showing 1–5 of 5 books");
    expect(english.text).toContain("wiki_en_2025");

    const german = await callTool("kiwix_books", { language: "de" });
    expect(german.isError).toBe(false);
    expect(german.text).toContain("Showing 1–1 of 1 books");
    expect(german.text).toContain("multi_mul_2025");
    expect(german.text).not.toContain("wiki_en_2025");
  });

  it("searches across the library with partial deadline results, live capability probes, and reranking", async () => {
    const result = await callTool("kiwix_search", {
      query: "water",
      deadline_ms: 500,
      limit: 10,
    });
    expect(result.isError).toBe(false);
    const text = result.text;

    expect(text).toContain('## Search results for "water"');
    expect(text).toContain("Partial results");
    expect(text).toContain("timed out: 1 (slow_en_2025)");
    expect(text).toContain("no full-text index: noindex_en_2025");
    expect(text).toContain("multi-language/unsupported search: multi_mul_2025");
    expect(text).toContain("books: 2/5 answered (2 with hits)");

    // Stale _ftindex:no book is probed live and does return hits.
    expect(text).toContain("kiwix://wiki_en_2025/A/Water");
    expect(text).toContain("kiwix://se_en_2025/A/Water_in_space");
    expect(text).toContain("kiwix://se_en_2025/A/Heavy_water");

    // Reranker ran and reversed the RRF order.
    expect(text).toContain(
      "ranking: reranked (test-reranker, 4 candidates)",
    );
    expect(text).toContain("rerank:");
    const h2oIndex = text.indexOf("kiwix://wiki_en_2025/A/H2O");
    const waterIndex = text.indexOf("kiwix://wiki_en_2025/A/Water");
    expect(h2oIndex).toBeGreaterThanOrEqual(0);
    expect(waterIndex).toBeGreaterThanOrEqual(0);
    expect(h2oIndex).toBeLessThan(waterIndex);

    const lastRerank = rerankState.received[rerankState.received.length - 1];
    expect(lastRerank?.authorization).toBe(`Bearer ${TEST_RERANK_API_KEY}`);
    expect(lastRerank?.model).toBe("test-reranker");
    expect(lastRerank?.query).toBe("water");
    expect(lastRerank?.documents).toHaveLength(4);
  });

  it("falls back to RRF when the reranker returns HTTP 500", async () => {
    rerankState.shouldFail = true;
    const attemptsBefore = rerankState.attempts;
    try {
      const result = await callTool("kiwix_search", {
        query: "water",
        deadline_ms: 500,
        limit: 10,
      });
      expect(result.isError).toBe(false);
      const text = result.text;

      expect(text).toContain(
        "ranking: rrf (reranker fallback: reranker HTTP 500)",
      );
      expect(text).not.toContain("rerank:");
      expect(rerankState.attempts).toBeGreaterThan(attemptsBefore);

      expect(text).toContain("kiwix://wiki_en_2025/A/Water");
      expect(text).toContain("kiwix://se_en_2025/A/Water_in_space");
      const waterIndex = text.indexOf("kiwix://wiki_en_2025/A/Water");
      const h2oIndex = text.indexOf("kiwix://wiki_en_2025/A/H2O");
      expect(waterIndex).toBeGreaterThanOrEqual(0);
      expect(h2oIndex).toBeGreaterThan(waterIndex);
    } finally {
      rerankState.shouldFail = false;
    }
  });

  it("reads articles, follows redirects, cleans HTML, rewrites links, and paginates", async () => {
    const redirect = await callTool("kiwix_read", {
      uri: "kiwix://wiki_en_2025/A/H2O",
    });
    expect(redirect.isError).toBe(false);
    expect(redirect.text).toContain("# Water");
    expect(redirect.text).toContain("URI: `kiwix://wiki_en_2025/A/Water`");
    expect(redirect.text).toContain(
      "Redirected from: `kiwix://wiki_en_2025/A/H2O`",
    );
    expect(redirect.text).toContain(
      "kiwix://wiki_en_2025/A/Inorganic_compound",
    );
    expect(redirect.text).toContain("https://example.org");
    expect(redirect.text).not.toContain("<style");
    expect(redirect.text).not.toContain(".inline-style");
    expect(redirect.text).not.toContain("display:none");
    expect(redirect.text).not.toContain("Navbox navigation chrome");
    expect(redirect.text).not.toContain("Kiwix toolbar chrome");

    const page1 = await callTool("kiwix_read", {
      uri: "kiwix://wiki_en_2025/A/Water",
      max_chars: 100,
      offset: 0,
    });
    expect(page1.isError).toBe(false);
    expect(page1.text).toMatch(/Chars: 0–100 of \d+/);
    const totalMatch = /Chars: 0–100 of (\d+)/.exec(page1.text);
    expect(Number(totalMatch?.[1] ?? 0)).toBeGreaterThan(200);
    expect(page1.text).toContain(
      'Truncated. Call kiwix_read with uri="kiwix://wiki_en_2025/A/Water" and offset=100 to continue reading.',
    );

    const page2 = await callTool("kiwix_read", {
      uri: "kiwix://wiki_en_2025/A/Water",
      max_chars: 100,
      offset: 100,
    });
    expect(page2.isError).toBe(false);
    expect(page2.text).toMatch(/Chars: 100–200 of \d+/);
    expect(page2.text).not.toEqual(page1.text);
  });

  it("reports PDF media as unsupported without binary garbage", async () => {
    const result = await callTool("kiwix_read", {
      uri: "kiwix://wiki_en_2025/I/diagram.pdf",
    });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("# Unsupported media type");
    expect(result.text).toContain("Content-Type: application/pdf");
    expect(result.text).toContain("kiwix://wiki_en_2025/I/diagram.pdf");
    expect(result.text).toContain("Direct URL:");
    expect(result.text).not.toContain("%PDF");
    expect(result.text).not.toContain("PDFBINARYGARBAGE");
    expect(result.text).not.toContain("\u0000");
  });

  it("returns suggestions with decoded entities and excludes kind=pattern entries", async () => {
    const result = await callTool("kiwix_suggest", {
      book: "wiki_en_2025",
      term: "water",
      limit: 5,
    });
    expect(result.isError).toBe(false);
    expect(result.text).toContain(
      '## Suggestions for "water" in wiki_en_2025',
    );
    expect(result.text).toContain("suggestions: 2");
    expect(result.text).toContain("kiwix://wiki_en_2025/A/Water");
    expect(result.text).toContain(
      "Water's 'Special' Properties",
    );
    expect(result.text).toContain(
      "kiwix://wiki_en_2025/A/Water's_properties",
    );
    expect(result.text).toContain(
      "Full-text search via `kiwix_search` is also available for this book.",
    );
    expect(result.text).not.toContain("&apos;");
    expect(result.text).not.toContain("&lt;");
    expect(result.text).not.toContain("containing 'water'");
  });
});

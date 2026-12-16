import { describe, expect, it, vi } from "vitest";
import { CatalogCache } from "../src/catalog.js";
import {
  SearchError,
  searchLibrary,
  type SearchDeps,
} from "../src/search.js";
import type { FetchFn, RerankConfig } from "../src/types.js";

const BASE_URL = "https://kiwix.example.test";
const RERANK_URL = "https://reranker.example.test/rerank";

interface TestBookSpec {
  id: string;
  name?: string;
  title?: string;
  language?: string;
  category?: string;
  tags?: string;
}

interface TestSearchItem {
  href: string;
  title: string;
  snippet?: string;
  bookTitle?: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderCatalog(books: TestBookSpec[]): string {
  const entries = books
    .map((book) => {
      const name = book.name ?? book.id;
      const title = book.title ?? name;
      const language = book.language ?? "en";
      const category = book.category ?? "wiki";
      const tags = book.tags ?? "_ftindex:yes";
      return `<entry>
        <title>${escapeXml(title)}</title>
        <name>${escapeXml(name)}</name>
        <summary>Description for ${escapeXml(title)}</summary>
        <language>${escapeXml(language)}</language>
        <category>${escapeXml(category)}</category>
        <tags>${escapeXml(tags)}</tags>
        <link type="text/html" href="/content/${escapeXml(book.id)}" />
        <articleCount>1000</articleCount>
        <mediaCount>10</mediaCount>
      </entry>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <totalResults>${books.length}</totalResults>
  ${entries}
</feed>`;
}

function renderSearch(items: TestSearchItem[]): string {
  const listItems = items
    .map((item) => {
      const bookTitle =
        item.bookTitle !== undefined
          ? `<span class="book-title">from ${escapeHtml(item.bookTitle)}</span>`
          : "";
      return `<li>
        <a href="${escapeHtml(item.href)}">${escapeHtml(item.title)}</a>
        ${bookTitle}
        <cite>${escapeHtml(item.snippet ?? "")}</cite>
      </li>`;
    })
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function hangingResponse(init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (!signal) {
      return;
    }
    const rejectOnAbort = (): void => {
      const reason = signal.reason;
      if (reason instanceof Error) {
        reject(reason);
      } else {
        reject(new DOMException("The operation was aborted", "AbortError"));
      }
    };
    if (signal.aborted) {
      rejectOnAbort();
    } else {
      signal.addEventListener("abort", rejectOnAbort, { once: true });
    }
  });
}

function makeConfig(
  overrides: Partial<SearchDeps["config"]> = {},
): SearchDeps["config"] {
  return {
    baseUrl: BASE_URL,
    searchDeadlineMs: 5000,
    perBookTimeoutMs: 2000,
    searchConcurrency: 4,
    ...overrides,
  };
}

function makeRerankConfig(
  overrides: Partial<RerankConfig> = {},
): RerankConfig {
  return {
    url: RERANK_URL,
    model: "test-reranker",
    timeoutMs: 1000,
    topK: 5,
    ...overrides,
  };
}

interface CreateDepsParams {
  books: TestBookSpec[];
  searchHandler: (
    bookId: string,
    url: URL,
    init?: RequestInit,
  ) => Response | Promise<Response>;
  rerankHandler?: (url: URL, init?: RequestInit) => Response | Promise<Response>;
  config?: Partial<SearchDeps["config"]>;
}

function createDeps(params: CreateDepsParams) {
  const searchCalls: URL[] = [];
  const rerankCalls: Array<{ url: URL; init?: RequestInit }> = [];

  const fetchFn = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));

      if (url.pathname.startsWith("/catalog/v2/entries")) {
        return htmlResponse(renderCatalog(params.books));
      }

      if (url.pathname === "/search") {
        searchCalls.push(url);
        const bookId = url.searchParams.get("content") ?? "";
        return params.searchHandler(bookId, url, init);
      }

      if (url.pathname === "/rerank" && params.rerankHandler) {
        rerankCalls.push({ url, init });
        return params.rerankHandler(url, init);
      }

      return htmlResponse(`Unexpected request to ${url.pathname}`, 500);
    },
  );

  const catalog = new CatalogCache({
    baseUrl: BASE_URL,
    fetchFn: fetchFn as unknown as FetchFn,
  });

  const deps: SearchDeps = {
    config: makeConfig(params.config),
    catalog,
    fetchFn: fetchFn as unknown as FetchFn,
  };

  return {
    deps,
    catalog,
    fetchFn,
    searchCalls,
    rerankCalls,
  };
}

describe("searchLibrary", () => {
  it("fans out across books and probes books with _ftindex:no live", async () => {
    const { deps, catalog, searchCalls } = createDeps({
      books: [
        { id: "book-a", title: "Book A", tags: "_ftindex:yes" },
        { id: "book-b", title: "Book B", tags: "_ftindex:no" },
      ],
      searchHandler: (bookId) => {
        if (bookId === "book-a") {
          return htmlResponse(
            renderSearch([
              {
                href: "/content/book-a/Alpha",
                title: "Alpha",
                snippet: "Alpha snippet",
              },
            ]),
          );
        }
        if (bookId === "book-b") {
          return htmlResponse(
            renderSearch([
              {
                href: "/content/book-b/Beta",
                title: "Beta",
                snippet: "Beta snippet",
              },
            ]),
          );
        }
        return htmlResponse("No such book", 404);
      },
    });

    const result = await searchLibrary({ query: "  alpha beta  " }, deps);

    expect(result.query).toBe("alpha beta");
    expect(
      searchCalls.map((url) => url.searchParams.get("content")).sort(),
    ).toEqual(["book-a", "book-b"]);

    for (const url of searchCalls) {
      expect(url.searchParams.get("pattern")).toBe("alpha beta");
      const pageLength = Number(url.searchParams.get("pageLength"));
      expect(pageLength).toBeGreaterThanOrEqual(5);
      expect(pageLength).toBeLessThanOrEqual(15);
    }

    expect(result.metadata.totalTargetBooks).toBe(2);
    expect(result.metadata.answeredBooks.slice().sort()).toEqual([
      "book-a",
      "book-b",
    ]);
    expect(result.metadata.hitBooks.slice().sort()).toEqual([
      "book-a",
      "book-b",
    ]);
    expect(result.metadata.partial).toBe(false);
    expect(result.metadata.timedOutBooks).toEqual([]);
    expect(result.metadata.skippedDueToDeadlineBooks).toEqual([]);
    expect(result.metadata.ranking).toEqual({ mode: "rrf" });
    expect(result.metadata.totalRawHits).toBe(2);
    expect(result.metadata.deduplicatedHits).toBe(2);
    expect(result.metadata.deadlineMs).toBe(5000);

    expect(result.hits.map((hit) => hit.uri).sort()).toEqual([
      "kiwix://book-a/Alpha",
      "kiwix://book-b/Beta",
    ]);

    const byBook = new Map(result.hits.map((hit) => [hit.book, hit]));
    expect(byBook.get("book-a")?.bookTitle).toBe("Book A");
    expect(byBook.get("book-b")?.bookTitle).toBe("Book B");

    expect(catalog.getSearchCapability("book-b")).toBe("searchable");
  });

  it("deduplicates shared hits and orders cross-book results with RRF", async () => {
    const { deps } = createDeps({
      books: [
        { id: "book-a", title: "Book A" },
        { id: "book-b", title: "Book B" },
      ],
      searchHandler: (bookId) => {
        if (bookId === "book-a") {
          return htmlResponse(
            renderSearch([
              {
                href: "/content/shared/Shared_Page",
                title: "Shared Page",
                snippet: "short",
              },
              {
                href: "/content/book-a/A_Only",
                title: "A Only",
                snippet: "A only snippet",
              },
            ]),
          );
        }
        return htmlResponse(
          renderSearch([
            {
              href: "/content/book-b/B_Only",
              title: "B Only",
              snippet: "B only snippet",
            },
            {
              href: "/content/shared/Shared_Page",
              title: "Shared Page",
              snippet: "a longer shared snippet",
            },
          ]),
        );
      },
    });

    const result = await searchLibrary({ query: "page" }, deps);

    expect(result.metadata.totalRawHits).toBe(4);
    expect(result.metadata.deduplicatedHits).toBe(3);
    expect(result.hits).toHaveLength(3);
    expect(result.hits.map((hit) => hit.uri)).toEqual([
      "kiwix://shared/Shared_Page",
      "kiwix://book-b/B_Only",
      "kiwix://book-a/A_Only",
    ]);

    const shared = result.hits[0]!;
    expect(shared.snippet).toBe("a longer shared snippet");
    expect(shared.rrfScore).toBeCloseTo(1 / 61 + 1 / 62, 10);

    expect(result.hits[1]!.rrfScore).toBeCloseTo(1 / 61, 10);
    expect(result.hits[2]!.rrfScore).toBeCloseTo(1 / 62, 10);
  });

  it("demotes Stack Exchange tag pages behind article hits even when reranked higher", async () => {
    let rerankDocuments: string[] = [];
    const { deps } = createDeps({
      books: [
        { id: "wiki", title: "Wiki", tags: "_ftindex:yes" },
        { id: "se", title: "Stack Exchange", tags: "_ftindex:yes" },
      ],
      config: { rerank: makeRerankConfig() },
      searchHandler: (bookId) => {
        if (bookId === "wiki") {
          return htmlResponse(
            renderSearch([
              {
                href: "/content/wiki/Berlin",
                title: "Berlin",
                snippet: "Berlin article",
              },
            ]),
          );
        }
        return htmlResponse(
          renderSearch([
            {
              href: "/content/se/questions/tagged/berlin_page=2",
              title: "questions/tagged/berlin_page=2",
              snippet: "Tagged berlin questions",
            },
            {
              href: "/content/se/questions/123/best-berlin-tips",
              title: "Best Berlin tips",
              snippet: "Question about Berlin",
            },
          ]),
        );
      },
      rerankHandler: (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          documents?: string[];
        };
        rerankDocuments = body.documents ?? [];
        const tagIndex = rerankDocuments.findIndex((doc) =>
          doc.includes("questions/tagged/berlin_page=2"),
        );
        const questionIndex = rerankDocuments.findIndex((doc) =>
          doc.includes("Best Berlin tips"),
        );
        const articleIndex = rerankDocuments.findIndex((doc) =>
          doc.includes("Berlin article"),
        );
        return jsonResponse({
          results: [
            { index: tagIndex, relevance_score: 0.99 },
            { index: questionIndex, relevance_score: 0.8 },
            { index: articleIndex, relevance_score: 0.2 },
          ],
        });
      },
    });

    const result = await searchLibrary({ query: "Berlin" }, deps);

    expect(result.metadata.ranking.mode).toBe("reranked");
    expect(rerankDocuments.length).toBe(3);
    expect(result.hits.map((hit) => hit.path)).toEqual([
      "questions/123/best-berlin-tips",
      "Berlin",
      "questions/tagged/berlin_page=2",
    ]);
  });

  it("resolves explicit book identifiers and reports unknown ones in notFoundBooks", async () => {
    const { deps, searchCalls } = createDeps({
      books: [
        { id: "book-a", name: "book-a", title: "Book A" },
        { id: "book-b", name: "Book B Name", title: "Book B Title" },
      ],
      searchHandler: (bookId) =>
        htmlResponse(
          renderSearch([
            {
              href: `/content/${bookId}/Hit`,
              title: `Hit ${bookId}`,
              snippet: "hit snippet",
            },
          ]),
        ),
    });

    const result = await searchLibrary(
      {
        query: "hit",
        books: ["BOOK-A", "Book B Name", "missing-book", "book-a"],
      },
      deps,
    );

    expect(
      searchCalls.map((url) => url.searchParams.get("content")).sort(),
    ).toEqual(["book-a", "book-b"]);
    expect(result.metadata.notFoundBooks).toEqual(["missing-book"]);
    expect(result.metadata.totalTargetBooks).toBe(2);
    expect(result.metadata.answeredBooks.slice().sort()).toEqual([
      "book-a",
      "book-b",
    ]);
    expect(result.hits.map((hit) => hit.uri).sort()).toEqual([
      "kiwix://book-a/Hit",
      "kiwix://book-b/Hit",
    ]);
  });

  it("classifies no-index and multilang failures, caches capability, and skips them in later fan-outs while probing explicit requests", async () => {
    let noIndexRecovered = false;

    const { deps, catalog, searchCalls } = createDeps({
      books: [
        { id: "book-ok", title: "Ok Book", tags: "_ftindex:yes" },
        { id: "book-noindex", title: "No Index Book", tags: "_ftindex:no" },
        { id: "book-multilang", title: "Multilang Book", tags: "_ftindex:yes" },
      ],
      searchHandler: (bookId) => {
        if (bookId === "book-ok") {
          return htmlResponse(
            renderSearch([
              {
                href: "/content/book-ok/Ok",
                title: "Ok",
                snippet: "ok snippet",
              },
            ]),
          );
        }
        if (bookId === "book-noindex") {
          if (noIndexRecovered) {
            return htmlResponse(
              renderSearch([
                {
                  href: "/content/book-noindex/Live",
                  title: "Live Now",
                  snippet: "live snippet",
                },
              ]),
            );
          }
          return htmlResponse(
            "<html><body><h1>Fulltext search engine is not available</h1></body></html>",
            404,
            "Not Found",
          );
        }
        if (bookId === "book-multilang") {
          return htmlResponse(
            "<html><body><p>Books in different languages would participate in the search</p></body></html>",
            400,
            "Bad Request",
          );
        }
        return htmlResponse("<html><body>No such book</body></html>", 404);
      },
    });

    const first = await searchLibrary({ query: "ok" }, deps);

    expect(searchCalls).toHaveLength(3);
    expect(first.metadata.noIndexBooks).toEqual(["book-noindex"]);
    expect(first.metadata.unsupportedBooks).toEqual(["book-multilang"]);
    expect(first.metadata.answeredBooks).toEqual(["book-ok"]);
    expect(first.metadata.errorBooks).toEqual([]);
    expect(first.metadata.notFoundBooks).toEqual([]);
    expect(first.hits.map((hit) => hit.uri)).toEqual(["kiwix://book-ok/Ok"]);
    expect(catalog.getSearchCapability("book-noindex")).toBe("no_index");
    expect(catalog.getSearchCapability("book-multilang")).toBe(
      "multilang_unsupported",
    );

    searchCalls.length = 0;

    const second = await searchLibrary({ query: "ok" }, deps);

    expect(searchCalls.map((url) => url.searchParams.get("content"))).toEqual([
      "book-ok",
    ]);
    expect(second.metadata.noIndexBooks).toEqual(["book-noindex"]);
    expect(second.metadata.unsupportedBooks).toEqual(["book-multilang"]);
    expect(second.metadata.answeredBooks).toEqual(["book-ok"]);
    expect(second.metadata.totalTargetBooks).toBe(3);
    expect(second.metadata.errorBooks).toEqual([]);

    searchCalls.length = 0;
    noIndexRecovered = true;

    const explicit = await searchLibrary(
      { query: "live", books: ["book-noindex", "book-multilang"] },
      deps,
    );

    expect(
      searchCalls.map((url) => url.searchParams.get("content")).sort(),
    ).toEqual(["book-multilang", "book-noindex"]);
    expect(explicit.metadata.answeredBooks).toEqual(["book-noindex"]);
    expect(explicit.metadata.noIndexBooks).toEqual([]);
    expect(explicit.metadata.unsupportedBooks).toEqual(["book-multilang"]);
    expect(explicit.hits.map((hit) => hit.uri)).toEqual([
      "kiwix://book-noindex/Live",
    ]);
    expect(catalog.getSearchCapability("book-noindex")).toBe("searchable");
  });

  it("returns partial results when one book times out but another answers", async () => {
    const { deps } = createDeps({
      books: [
        { id: "book-fast", title: "Fast Book" },
        { id: "book-slow", title: "Slow Book" },
      ],
      config: {
        perBookTimeoutMs: 100,
        searchDeadlineMs: 2000,
        searchConcurrency: 2,
      },
      searchHandler: (bookId, _url, init) => {
        if (bookId === "book-fast") {
          return htmlResponse(
            renderSearch([
              {
                href: "/content/book-fast/Fast",
                title: "Fast Hit",
                snippet: "fast snippet",
              },
            ]),
          );
        }
        return hangingResponse(init);
      },
    });

    const started = Date.now();
    const result = await searchLibrary({ query: "fast" }, deps);
    const elapsed = Date.now() - started;

    expect(result.metadata.partial).toBe(true);
    expect(result.metadata.timedOutBooks).toEqual(["book-slow"]);
    expect(result.metadata.skippedDueToDeadlineBooks).toEqual([]);
    expect(result.metadata.answeredBooks).toEqual(["book-fast"]);
    expect(result.hits.map((hit) => hit.uri)).toEqual([
      "kiwix://book-fast/Fast",
    ]);
    expect(elapsed).toBeGreaterThanOrEqual(80);
    expect(elapsed).toBeLessThan(1500);
  });

  it("marks unstarted books skipped and in-flight books timed out when the overall deadline expires", async () => {
    const { deps, searchCalls } = createDeps({
      books: [
        { id: "book-1", title: "Book 1" },
        { id: "book-2", title: "Book 2" },
        { id: "book-3", title: "Book 3" },
      ],
      config: {
        searchDeadlineMs: 100,
        perBookTimeoutMs: 2000,
        searchConcurrency: 1,
      },
      searchHandler: (_bookId, _url, init) => hangingResponse(init),
    });

    const result = await searchLibrary({ query: "anything" }, deps);

    expect(result.hits).toEqual([]);
    expect(result.metadata.partial).toBe(true);
    expect(result.metadata.timedOutBooks).toEqual(["book-1"]);
    expect(
      result.metadata.skippedDueToDeadlineBooks.slice().sort(),
    ).toEqual(["book-2", "book-3"]);
    expect(searchCalls).toHaveLength(1);
    expect(result.metadata.durationMs).toBeGreaterThanOrEqual(80);
    expect(result.metadata.deadlineMs).toBe(100);
  });

  it("clears its overall deadline timer after searching", async () => {
    const { deps, catalog } = createDeps({
      books: [{ id: "book-a", title: "Book A" }],
      searchHandler: () =>
        htmlResponse(
          renderSearch([
            {
              href: "/content/book-a/Cleanup",
              title: "Cleanup",
              snippet: "cleanup snippet",
            },
          ]),
        ),
    });

    // Warm the catalog before spying so only searchLibrary sets timers.
    await catalog.getBooks();

    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    try {
      await searchLibrary({ query: "cleanup", deadlineMs: 3456 }, deps);

      const deadlineCallIndex = setTimeoutSpy.mock.calls.findIndex(
        (call) => call[1] === 3456,
      );
      expect(deadlineCallIndex).toBeGreaterThanOrEqual(0);
      const timerResult = setTimeoutSpy.mock.results[deadlineCallIndex];
      expect(timerResult?.type).toBe("return");
      if (timerResult?.type === "return") {
        expect(clearTimeoutSpy).toHaveBeenCalledWith(timerResult.value);
      }
    } finally {
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
    }
  });

  it("reranks results when a reranker is configured", async () => {
    const rerankPayloads: unknown[] = [];

    const { deps, searchCalls, rerankCalls } = createDeps({
      books: [{ id: "book-a", title: "Book A" }],
      config: {
        rerank: makeRerankConfig(),
      },
      searchHandler: () =>
        htmlResponse(
          renderSearch([
            {
              href: "/content/book-a/Alpha",
              title: "Alpha",
              snippet: "Alpha snippet",
            },
            {
              href: "/content/book-a/Beta",
              title: "Beta",
              snippet: "Beta snippet",
            },
          ]),
        ),
      rerankHandler: (_url, init) => {
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : null;
        rerankPayloads.push(body);
        return jsonResponse({
          results: [
            { index: 1, relevance_score: 0.95 },
            { index: 0, relevance_score: 0.1 },
          ],
        });
      },
    });

    const result = await searchLibrary({ query: "beta" }, deps);

    expect(rerankCalls).toHaveLength(1);
    expect(rerankPayloads[0]).toMatchObject({
      model: "test-reranker",
      query: "beta",
    });

    expect(result.hits.map((hit) => hit.uri)).toEqual([
      "kiwix://book-a/Beta",
      "kiwix://book-a/Alpha",
    ]);
    expect(result.hits[0]!.rerankScore).toBe(0.95);
    expect(result.hits[1]!.rerankScore).toBe(0.1);
    expect(result.metadata.ranking).toEqual({
      mode: "reranked",
      rerankModel: "test-reranker",
      rerankCandidates: 2,
    });

    // Single target book requests an enlarged page length (max(limit, 15)).
    expect(searchCalls[0]!.searchParams.get("pageLength")).toBe("15");
  });

  it("falls back to RRF silently when the reranker is unreachable", async () => {
    const { deps, rerankCalls } = createDeps({
      books: [{ id: "book-a", title: "Book A" }],
      config: {
        rerank: makeRerankConfig({ timeoutMs: 500 }),
      },
      searchHandler: () =>
        htmlResponse(
          renderSearch([
            {
              href: "/content/book-a/First",
              title: "First",
              snippet: "First snippet",
            },
            {
              href: "/content/book-a/Second",
              title: "Second",
              snippet: "Second snippet",
            },
          ]),
        ),
      rerankHandler: () => {
        throw new TypeError("fetch failed");
      },
    });

    const result = await searchLibrary({ query: "first" }, deps);

    expect(rerankCalls).toHaveLength(1);
    expect(result.hits.map((hit) => hit.uri)).toEqual([
      "kiwix://book-a/First",
      "kiwix://book-a/Second",
    ]);
    expect(result.hits.every((hit) => hit.rerankScore === undefined)).toBe(true);
    expect(result.metadata.ranking.mode).toBe("rrf");
    expect(result.metadata.ranking.rerankModel).toBe("test-reranker");
    expect(result.metadata.ranking.rerankCandidates).toBe(2);
    expect(result.metadata.ranking.rerankFallbackReason).toContain(
      "fetch failed",
    );
    expect(result.metadata.errorBooks).toEqual([]);
  });

  it("skips the reranker when rerank is disabled by the request", async () => {
    const { deps, rerankCalls } = createDeps({
      books: [{ id: "book-a", title: "Book A" }],
      config: {
        rerank: makeRerankConfig({ timeoutMs: 500 }),
      },
      searchHandler: () =>
        htmlResponse(
          renderSearch([
            {
              href: "/content/book-a/First",
              title: "First",
              snippet: "First snippet",
            },
            {
              href: "/content/book-a/Second",
              title: "Second",
              snippet: "Second snippet",
            },
          ]),
        ),
      rerankHandler: () =>
        jsonResponse({ results: [{ index: 1, relevance_score: 1 }] }),
    });

    const result = await searchLibrary(
      { query: "first", rerank: false },
      deps,
    );

    expect(rerankCalls).toHaveLength(0);
    expect(result.hits.map((hit) => hit.uri)).toEqual([
      "kiwix://book-a/First",
      "kiwix://book-a/Second",
    ]);
    expect(result.metadata.ranking).toEqual({
      mode: "rrf",
      rerankFallbackReason: "disabled by request",
    });
  });

  it("throws SearchError for empty queries", async () => {
    const { deps, fetchFn } = createDeps({
      books: [{ id: "book-a", title: "Book A" }],
      searchHandler: () => htmlResponse(renderSearch([])),
    });

    await expect(
      searchLibrary({ query: "   " }, deps),
    ).rejects.toBeInstanceOf(SearchError);
    await expect(searchLibrary({ query: "" }, deps)).rejects.toThrow(
      SearchError,
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("slices merged hits to the requested limit and clamps fan-out page length", async () => {
    const { deps, searchCalls } = createDeps({
      books: [
        { id: "book-a", title: "Book A" },
        { id: "book-b", title: "Book B" },
      ],
      searchHandler: (bookId) =>
        htmlResponse(
          renderSearch([
            {
              href: `/content/${bookId}/One`,
              title: "One",
              snippet: "One snippet",
            },
            {
              href: `/content/${bookId}/Two`,
              title: "Two",
              snippet: "Two snippet",
            },
          ]),
        ),
    });

    const result = await searchLibrary({ query: "one", limit: 1 }, deps);

    expect(result.hits).toHaveLength(1);
    expect(result.metadata.deduplicatedHits).toBe(4);
    expect(result.metadata.totalRawHits).toBe(4);
    for (const url of searchCalls) {
      expect(url.searchParams.get("pageLength")).toBe("5");
    }
  });
});

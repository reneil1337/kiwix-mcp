import { describe, expect, it, vi } from "vitest";
import { formatHitForRerank, rerankHits } from "../src/rerank.js";
import type { FetchFn, RerankConfig, SearchHit } from "../src/types.js";

function makeHit(index: number, overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    book: `book-${index}`,
    bookTitle: `Book ${index}`,
    path: `Article_${index}`,
    title: `Hit ${index}`,
    snippet: `Snippet for hit ${index}`,
    uri: `kiwix://book-${index}/Article_${index}`,
    rankInBook: 1,
    rrfScore: 1 / (index + 1),
    ...overrides,
  };
}

function makeConfig(overrides: Partial<RerankConfig> = {}): RerankConfig {
  return {
    url: "https://reranker.example.test/rerank",
    model: "test-reranker",
    apiKey: "unit-test-key",
    timeoutMs: 1000,
    topK: 3,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("formatHitForRerank", () => {
  it("includes title, book title, and trimmed snippet", () => {
    const hit = makeHit(1, {
      title: "  Entropy  ",
      bookTitle: "Physics Book",
      snippet: "  Heat flows from hot to cold.  ",
    });

    const passage = formatHitForRerank(hit);

    expect(passage).toContain("Entropy");
    expect(passage).toContain("Physics Book");
    expect(passage).toContain("Heat flows from hot to cold.");
    expect(passage).not.toContain("  Heat flows");
  });

  it("falls back to hit.book when bookTitle is absent", () => {
    const hit = makeHit(1, {
      book: "wikipedia_en_all",
      bookTitle: undefined,
      title: "Article",
      snippet: "Some content",
    });

    const passage = formatHitForRerank(hit);

    expect(passage).toContain("wikipedia_en_all");
    expect(passage).toContain("Article");
    expect(passage).toContain("Some content");
  });

  it("truncates huge snippets and keeps the passage bounded", () => {
    const hit = makeHit(1, {
      snippet: `START-${"x".repeat(5000)}-END`,
    });

    const passage = formatHitForRerank(hit);

    expect(passage).toContain("START-");
    expect(passage).not.toContain("-END");
    expect(passage.length).toBeLessThanOrEqual(1200);
  });

  it("handles empty fields without throwing", () => {
    const hit = makeHit(1, {
      title: "",
      bookTitle: "",
      book: "",
      snippet: "",
    });

    expect(() => formatHitForRerank(hit)).not.toThrow();
    expect(typeof formatHitForRerank(hit)).toBe("string");
  });
});

describe("rerankHits", () => {
  it("returns original hits without fetching when reranker is not configured", async () => {
    const hits = [makeHit(0), makeHit(1)];
    const fetchFn = vi.fn(async () => jsonResponse({ results: [] }));

    const outcome = await rerankHits("test query", hits, undefined, {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.hits).toEqual(hits);
    expect(outcome.hits).not.toBe(hits);
    expect(outcome.reranked).toBe(false);
    expect(outcome.candidatesCount).toBe(0);
    expect(outcome.fallbackReason).toBe("reranker not configured");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("skips fetching for zero hits", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ results: [] }));

    const outcome = await rerankHits("test query", [], makeConfig(), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.hits).toEqual([]);
    expect(outcome.reranked).toBe(false);
    expect(outcome.candidatesCount).toBe(0);
    expect(outcome.fallbackReason).toBeUndefined();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("skips fetching for a single hit", async () => {
    const hits = [makeHit(0)];
    const fetchFn = vi.fn(async () => jsonResponse({ results: [] }));

    const outcome = await rerankHits("test query", hits, makeConfig(), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.hits).toEqual(hits);
    expect(outcome.reranked).toBe(false);
    expect(outcome.candidatesCount).toBe(0);
    expect(outcome.fallbackReason).toBeUndefined();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("reranks the head using Cohere/LiteLLM results and preserves the tail", async () => {
    const hits = [0, 1, 2, 3, 4].map((i) => makeHit(i));
    const originalSnapshot = structuredClone(hits);
    const config = makeConfig();
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({
        results: [
          { index: 2, relevance_score: 0.95 },
          { index: 0, relevance_score: 0.5 },
          { index: 1, relevance_score: 0.1 },
        ],
      }),
    );

    const outcome = await rerankHits("quantum gravity", hits, config, {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.reranked).toBe(true);
    expect(outcome.model).toBe("test-reranker");
    expect(outcome.candidatesCount).toBe(3);
    expect(outcome.fallbackReason).toBeUndefined();
    expect(outcome.hits.map((h) => h.path)).toEqual([
      "Article_2",
      "Article_0",
      "Article_1",
      "Article_3",
      "Article_4",
    ]);
    expect(outcome.hits.map((h) => h.rerankScore)).toEqual([
      0.95, 0.5, 0.1, undefined, undefined,
    ]);
    // Originals are never mutated.
    expect(hits).toEqual(originalSnapshot);
    expect(hits[0]?.rerankScore).toBeUndefined();

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(config.url);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      "content-type": "application/json",
      authorization: "Bearer unit-test-key",
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    const body = JSON.parse(String(init?.body)) as {
      model: string;
      query: string;
      documents: string[];
      top_n: number;
    };
    expect(body).toEqual({
      model: "test-reranker",
      query: "quantum gravity",
      documents: [
        formatHitForRerank(hits[0]!),
        formatHitForRerank(hits[1]!),
        formatHitForRerank(hits[2]!),
      ],
      top_n: 3,
    });
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
  ])("omits the authorization header when apiKey is %s", async (_label, apiKey) => {
    const hits = [makeHit(0), makeHit(1)];
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({
        results: [
          { index: 0, relevance_score: 0.8 },
          { index: 1, relevance_score: 0.2 },
        ],
      }),
    );

    const outcome = await rerankHits("query", hits, makeConfig({ apiKey }), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.reranked).toBe(true);
    const [, init] = fetchFn.mock.calls[0]!;
    expect(init?.headers).toEqual({ "content-type": "application/json" });
    expect(init?.headers).not.toHaveProperty("authorization");
  });

  it("supports the alternative data array and score field shape", async () => {
    const hits = [makeHit(0), makeHit(1)];
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: [
          { index: 1, score: 0.9 },
          { index: 0, score: 0.2 },
        ],
      }),
    );

    const outcome = await rerankHits("query", hits, makeConfig({ topK: 2 }), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.reranked).toBe(true);
    expect(outcome.hits.map((h) => h.path)).toEqual(["Article_1", "Article_0"]);
    expect(outcome.hits.map((h) => h.rerankScore)).toEqual([0.9, 0.2]);
  });

  it("supports score inside a results array", async () => {
    const hits = [makeHit(0), makeHit(1)];
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        results: [
          { index: 1, score: 0.7 },
          { index: 0, score: 0.3 },
        ],
      }),
    );

    const outcome = await rerankHits("query", hits, makeConfig({ topK: 2 }), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.reranked).toBe(true);
    expect(outcome.hits.map((h) => h.path)).toEqual(["Article_1", "Article_0"]);
    expect(outcome.hits.map((h) => h.rerankScore)).toEqual([0.7, 0.3]);
  });

  it("falls back to RRF order on HTTP 500", async () => {
    const hits = [makeHit(0), makeHit(1), makeHit(2), makeHit(3)];
    const fetchFn = vi.fn(async () => new Response("server error", { status: 500 }));

    const outcome = await rerankHits("query", hits, makeConfig(), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.hits).toEqual(hits);
    expect(outcome.reranked).toBe(false);
    expect(outcome.model).toBe("test-reranker");
    expect(outcome.candidatesCount).toBe(3);
    expect(outcome.fallbackReason).toMatch(/500/);
  });

  it("falls back to RRF order on network failure", async () => {
    const hits = [makeHit(0), makeHit(1)];
    const fetchFn = vi.fn(async () => {
      throw new Error("connection refused");
    });

    const outcome = await rerankHits("query", hits, makeConfig(), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.hits).toEqual(hits);
    expect(outcome.reranked).toBe(false);
    expect(outcome.model).toBe("test-reranker");
    expect(outcome.candidatesCount).toBe(2);
    expect(outcome.fallbackReason).toContain("connection refused");
  });

  it("falls back to RRF order when the request times out", async () => {
    const hits = [makeHit(0), makeHit(1)];
    let seenSignal: AbortSignal | null | undefined;

    const fetchFn: FetchFn = (_input, init) => {
      seenSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error("missing abort signal"));
          return;
        }
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            reject(signal.reason);
          },
          { once: true },
        );
      });
    };

    const outcome = await rerankHits(
      "query",
      hits,
      makeConfig({ timeoutMs: 5000 }),
      { fetchFn, timeoutMs: 10 },
    );

    expect(seenSignal).toBeInstanceOf(AbortSignal);
    expect(outcome.hits).toEqual(hits);
    expect(outcome.reranked).toBe(false);
    expect(outcome.model).toBe("test-reranker");
    expect(outcome.candidatesCount).toBe(2);
    expect(outcome.fallbackReason).toMatch(/timed out|timeout|abort/i);
  });

  it("falls back to RRF order on malformed JSON", async () => {
    const hits = [makeHit(0), makeHit(1)];
    const fetchFn = vi.fn(async () =>
      new Response("not-json", {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const outcome = await rerankHits("query", hits, makeConfig(), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.hits).toEqual(hits);
    expect(outcome.reranked).toBe(false);
    expect(outcome.model).toBe("test-reranker");
    expect(outcome.candidatesCount).toBe(2);
    expect(outcome.fallbackReason).toMatch(/invalid JSON/i);
  });

  it.each([
    ["missing results", {}],
    ["null payload", null],
    ["empty results array", { results: [] }],
    ["non-array results", { results: "nope" }],
    [
      "only invalid indices",
      {
        results: [
          { index: 99, relevance_score: 1 },
          { index: -1, relevance_score: 1 },
          { index: "0", relevance_score: 1 },
          { index: 0 },
        ],
      },
    ],
  ])("falls back on malformed results payload: %s", async (_label, payload) => {
    const hits = [makeHit(0), makeHit(1)];
    const fetchFn = vi.fn(async () => jsonResponse(payload));

    const outcome = await rerankHits("query", hits, makeConfig({ topK: 2 }), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.hits).toEqual(hits);
    expect(outcome.reranked).toBe(false);
    expect(outcome.model).toBe("test-reranker");
    expect(outcome.candidatesCount).toBe(2);
    expect(typeof outcome.fallbackReason).toBe("string");
    expect(outcome.fallbackReason?.length).toBeGreaterThan(0);
  });

  it("ignores out-of-range, duplicate, and malformed entries while preserving unranked head and tail", async () => {
    const hits = [0, 1, 2, 3].map((i) => makeHit(i));
    const originalSnapshot = structuredClone(hits);
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        results: [
          { index: 99, relevance_score: 1 },
          { index: 2, relevance_score: 0.4 },
          { index: 0, relevance_score: 0.7 },
          { index: -1, relevance_score: 0.6 },
          { index: 0, relevance_score: 0.1 },
          { index: "2", relevance_score: 0.9 },
          { index: 1, relevance_score: "bad" },
          null,
        ],
      }),
    );

    const outcome = await rerankHits("query", hits, makeConfig({ topK: 3 }), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.reranked).toBe(true);
    expect(outcome.candidatesCount).toBe(3);
    expect(outcome.hits.map((h) => h.path)).toEqual([
      "Article_0",
      "Article_2",
      "Article_1",
      "Article_3",
    ]);
    expect(outcome.hits.map((h) => h.rerankScore)).toEqual([
      0.7, 0.4, undefined, undefined,
    ]);
    expect(hits).toEqual(originalSnapshot);
  });

  it("limits candidates to topK and sends only the head to the reranker", async () => {
    const hits = [0, 1, 2].map((i) => makeHit(i));
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({
        results: [{ index: 0, relevance_score: 0.8 }],
      }),
    );

    const outcome = await rerankHits("query", hits, makeConfig({ topK: 1 }), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.reranked).toBe(true);
    expect(outcome.candidatesCount).toBe(1);
    expect(outcome.hits.map((h) => h.path)).toEqual([
      "Article_0",
      "Article_1",
      "Article_2",
    ]);
    expect(outcome.hits[0]?.rerankScore).toBe(0.8);

    const [, init] = fetchFn.mock.calls[0]!;
    const body = JSON.parse(String(init?.body)) as {
      documents: string[];
      top_n: number;
    };
    expect(body.top_n).toBe(1);
    expect(body.documents).toEqual([formatHitForRerank(hits[0]!)]);
  });

  it("clamps the candidate count when topK exceeds the number of hits", async () => {
    const hits = [0, 1].map((i) => makeHit(i));
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({
        results: [
          { index: 1, relevance_score: 0.9 },
          { index: 0, relevance_score: 0.1 },
        ],
      }),
    );

    const outcome = await rerankHits("query", hits, makeConfig({ topK: 10 }), {
      fetchFn: fetchFn as unknown as FetchFn,
    });

    expect(outcome.reranked).toBe(true);
    expect(outcome.candidatesCount).toBe(2);
    expect(outcome.hits.map((h) => h.path)).toEqual(["Article_1", "Article_0"]);

    const [, init] = fetchFn.mock.calls[0]!;
    const body = JSON.parse(String(init?.body)) as {
      documents: string[];
      top_n: number;
    };
    expect(body.top_n).toBe(2);
    expect(body.documents).toHaveLength(2);
  });

  it("never throws even if fetchFn itself throws synchronously", async () => {
    const hits = [makeHit(0), makeHit(1)];
    const fetchFn = (() => {
      throw new Error("sync failure");
    }) as unknown as FetchFn;

    const outcome = await rerankHits("query", hits, makeConfig(), { fetchFn });

    expect(outcome.hits).toEqual(hits);
    expect(outcome.reranked).toBe(false);
    expect(outcome.candidatesCount).toBe(2);
    expect(outcome.fallbackReason).toContain("sync failure");
  });
});

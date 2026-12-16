import { describe, expect, it, vi } from "vitest";
import {
  SuggestError,
  parseSuggestPayload,
  suggestTitles,
} from "../src/suggest.js";
import type { FetchFn, SuggestOptions } from "../src/types.js";

const REALISTIC_PAYLOAD = [
  {
    value: "Water",
    label: "&lt;b&gt;Water&lt;/b&gt;",
    kind: "path",
    path: "A/Water",
  },
  {
    value: "&apos;Water Lilies&apos;",
    label: "&apos;&lt;b&gt;Water&lt;/b&gt; Lilies&apos;",
    kind: "path",
    path: "A/&apos;Water_Lilies&apos;",
  },
  {
    value: "water ",
    label: "containing &apos;water&apos;...",
    kind: "pattern",
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockFetch(response: Response | (() => Response)) {
  return vi.fn(async () => (typeof response === "function" ? response() : response));
}

describe("parseSuggestPayload", () => {
  it("parses a realistic kiwix-serve response with entities and pattern fallback", () => {
    const result = parseSuggestPayload(
      "wikipedia_en_all_maxi",
      "water",
      REALISTIC_PAYLOAD,
      10,
    );

    expect(result.book).toBe("wikipedia_en_all_maxi");
    expect(result.term).toBe("water");
    expect(result.hasFullTextFallback).toBe(true);
    expect(result.suggestions).toEqual([
      {
        title: "Water",
        path: "A/Water",
        uri: "kiwix://wikipedia_en_all_maxi/A/Water",
        label: "Water",
      },
      {
        title: "'Water Lilies'",
        path: "A/'Water_Lilies'",
        uri: "kiwix://wikipedia_en_all_maxi/A/'Water_Lilies'",
        label: "'Water Lilies'",
      },
    ]);
  });

  it("excludes kind=pattern entries from suggestions", () => {
    const result = parseSuggestPayload(
      "book",
      "water",
      [{ kind: "pattern", value: "water " }, { kind: "pattern" }],
      10,
    );

    expect(result.suggestions).toEqual([]);
    expect(result.hasFullTextFallback).toBe(true);
  });

  it("handles an empty array response", () => {
    const result = parseSuggestPayload("book", "nothing", [], 10);

    expect(result).toEqual({
      book: "book",
      term: "nothing",
      suggestions: [],
      hasFullTextFallback: false,
    });
  });

  it("enforces limit and clamps negative or zero limits", () => {
    const entries = [
      { value: "A", path: "A", kind: "path" },
      { value: "B", path: "B", kind: "path" },
      { value: "C", path: "C", kind: "path" },
      { value: "p", kind: "pattern" },
    ];

    expect(
      parseSuggestPayload("book", "t", entries, 2).suggestions.map((s) => s.title),
    ).toEqual(["A", "B"]);
    expect(parseSuggestPayload("book", "t", entries, 0).suggestions).toEqual([]);
    expect(parseSuggestPayload("book", "t", entries, -5).suggestions).toEqual([]);
    expect(parseSuggestPayload("book", "t", entries, 0).hasFullTextFallback).toBe(
      true,
    );
  });

  it("deduplicates duplicate paths by uri", () => {
    const result = parseSuggestPayload(
      "book",
      "t",
      [
        { value: "First", label: "&lt;b&gt;First&lt;/b&gt;", kind: "path", path: "A/Same" },
        { value: "Second", label: "Second", kind: "path", path: "A/Same" },
        { value: "Other", label: "Other", kind: "path", path: "/A//Other" },
      ],
      10,
    );

    expect(result.suggestions).toHaveLength(2);
    expect(result.suggestions[0]).toMatchObject({
      title: "First",
      path: "A/Same",
      uri: "kiwix://book/A/Same",
    });
    expect(result.suggestions[1]).toMatchObject({
      title: "Other",
      path: "A/Other",
      uri: "kiwix://book/A/Other",
    });
  });

  it("falls back to label or path when value is missing", () => {
    const result = parseSuggestPayload(
      "book",
      "t",
      [
        { label: "&lt;b&gt;Only Label&lt;/b&gt;", path: "A/One" },
        { path: "A/Two" },
      ],
      10,
    );

    expect(result.suggestions[0]?.title).toBe("Only Label");
    expect(result.suggestions[0]?.uri).toBe("kiwix://book/A/One");
    expect(result.suggestions[1]?.title).toBe("A/Two");
    expect(result.suggestions[1]?.label).toBeUndefined();
  });

  it("throws SuggestError when raw payload is not an array", () => {
    expect(() => parseSuggestPayload("book", "t", { foo: "bar" }, 10)).toThrow(
      SuggestError,
    );
    expect(() => parseSuggestPayload("book", "t", null, 10)).toThrow(SuggestError);
    expect(() => parseSuggestPayload("book", "t", "oops", 10)).toThrow(SuggestError);
  });
});

describe("suggestTitles", () => {
  it("requests count = limit + 2 and parses the response", async () => {
    let requestedUrl = "";
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return jsonResponse(REALISTIC_PAYLOAD);
    });

    const options: SuggestOptions = {
      book: "wikipedia_en_all_maxi",
      term: "water",
      limit: 5,
    };
    const result = await suggestTitles(
      "http://kiwix.example.test:8080/",
      options,
      { fetchFn: fetchFn as unknown as FetchFn },
    );

    expect(requestedUrl).toBe(
      "http://kiwix.example.test:8080/suggest?content=wikipedia_en_all_maxi&term=water&count=7",
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result.suggestions).toHaveLength(2);
    expect(result.suggestions[1]?.title).toBe("'Water Lilies'");
    expect(result.hasFullTextFallback).toBe(true);
  });

  it("URL-encodes book and term and uses default limit 10", async () => {
    let requestedUrl = "";
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return jsonResponse([]);
    });

    const result = await suggestTitles(
      "http://kiwix.example.test:8080",
      { book: "my book", term: "café & tea" },
      { fetchFn: fetchFn as unknown as FetchFn },
    );

    expect(requestedUrl).toBe(
      "http://kiwix.example.test:8080/suggest?content=my%20book&term=caf%C3%A9%20%26%20tea&count=12",
    );
    expect(result).toEqual({
      book: "my book",
      term: "café & tea",
      suggestions: [],
      hasFullTextFallback: false,
    });
  });

  it("clamps limit to the 1..100 range when computing count", async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return jsonResponse([]);
    });

    await suggestTitles(
      "http://kiwix.example.test:8080",
      { book: "book", term: "term", limit: 500 },
      { fetchFn: fetchFn as unknown as FetchFn },
    );
    await suggestTitles(
      "http://kiwix.example.test:8080",
      { book: "book", term: "term", limit: 0 },
      { fetchFn: fetchFn as unknown as FetchFn },
    );

    expect(urls[0]).toContain("count=102");
    expect(urls[1]).toContain("count=3");
  });

  it("slices results to limit even when server returns more", async () => {
    const entries = Array.from({ length: 8 }, (_, i) => ({
      value: `Title ${i}`,
      label: `Title ${i}`,
      kind: "path",
      path: `A/Title_${i}`,
    }));
    const fetchFn = mockFetch(jsonResponse(entries));

    const result = await suggestTitles(
      "http://kiwix.example.test:8080",
      { book: "book", term: "t", limit: 3 },
      { fetchFn: fetchFn as unknown as FetchFn },
    );

    expect(result.suggestions).toHaveLength(3);
    expect(result.suggestions.map((s) => s.title)).toEqual([
      "Title 0",
      "Title 1",
      "Title 2",
    ]);
  });

  it("throws SuggestError with statusCode 404 when book is not found", async () => {
    const fetchFn = mockFetch(
      new Response("<html><body>404 Not Found</body></html>", {
        status: 404,
        headers: { "content-type": "text/html" },
      }),
    );

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "missing_book", term: "water" },
        { fetchFn: fetchFn as unknown as FetchFn },
      ),
    ).rejects.toMatchObject({
      name: "SuggestError",
      statusCode: 404,
      message: expect.stringMatching(/book not found/i),
    });
  });

  it("throws SuggestError with status code on non-2xx responses", async () => {
    const fetchFn = mockFetch(new Response("server error", { status: 500 }));

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "book", term: "water" },
        { fetchFn: fetchFn as unknown as FetchFn },
      ),
    ).rejects.toMatchObject({
      name: "SuggestError",
      statusCode: 500,
    });
  });

  it("throws a concise SuggestError when the response is HTML or invalid JSON", async () => {
    const htmlFetch = mockFetch(
      new Response("<!DOCTYPE html><html><body>Oops</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    const badJsonFetch = mockFetch(
      new Response("{not json", {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "book", term: "water" },
        { fetchFn: htmlFetch as unknown as FetchFn },
      ),
    ).rejects.toBeInstanceOf(SuggestError);

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "book", term: "water" },
        { fetchFn: badJsonFetch as unknown as FetchFn },
      ),
    ).rejects.toThrow(/non-JSON|invalid JSON/i);
  });

  it("throws SuggestError when payload is not an array", async () => {
    const fetchFn = mockFetch(jsonResponse({ suggestions: [] }));

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "book", term: "water" },
        { fetchFn: fetchFn as unknown as FetchFn },
      ),
    ).rejects.toBeInstanceOf(SuggestError);
  });

  it("validates non-empty book and term before fetching", async () => {
    const fetchFn = vi.fn(async () => jsonResponse([]));
    const typedFetch = fetchFn as unknown as FetchFn;

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "", term: "water" },
        { fetchFn: typedFetch },
      ),
    ).rejects.toBeInstanceOf(SuggestError);

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "   ", term: "water" },
        { fetchFn: typedFetch },
      ),
    ).rejects.toBeInstanceOf(SuggestError);

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "book", term: "" },
        { fetchFn: typedFetch },
      ),
    ).rejects.toBeInstanceOf(SuggestError);

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "book", term: "   " },
        { fetchFn: typedFetch },
      ),
    ).rejects.toBeInstanceOf(SuggestError);

    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("wraps network failures in SuggestError", async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error("connection refused");
    });

    await expect(
      suggestTitles(
        "http://kiwix.example.test:8080",
        { book: "book", term: "water" },
        { fetchFn: fetchFn as unknown as FetchFn, timeoutMs: 100 },
      ),
    ).rejects.toMatchObject({
      name: "SuggestError",
      message: expect.stringMatching(/connection refused/),
    });
  });
});

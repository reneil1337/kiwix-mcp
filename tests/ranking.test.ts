import { describe, expect, it } from "vitest";
import {
  DEFAULT_RRF_K,
  canonicalHitKey,
  demoteListingHits,
  isListingLikeHit,
  mergeAndRankHits,
} from "../src/ranking.js";
import type { SearchHit } from "../src/types.js";

function makeHit(overrides: Partial<SearchHit> & { rankInBook: number }): SearchHit {
  const book = overrides.book ?? "book-a";
  const path = overrides.path ?? `Article_${overrides.rankInBook}`;
  return {
    book,
    path,
    title: overrides.title ?? `Title ${overrides.rankInBook}`,
    snippet: overrides.snippet ?? `Snippet ${overrides.rankInBook}`,
    uri: overrides.uri ?? `kiwix://${book}/${path}`,
    ...overrides,
  };
}

describe("canonicalHitKey", () => {
  it("normalizes book casing, leading slashes, encoding, and trailing whitespace", () => {
    const key = canonicalHitKey({
      book: "Wikipedia_Book",
      path: "///Caf%C3%A9%20Article   ",
    });
    expect(key).toBe("wikipedia_book::Café Article");
  });

  it("produces the same key for encoded and decoded paths", () => {
    const encoded = canonicalHitKey({
      book: "Book",
      path: "/A%20B/Some%20Page",
    });
    const decoded = canonicalHitKey({
      book: "book",
      path: "A B/Some Page",
    });
    expect(encoded).toBe(decoded);
  });

  it("leaves invalid percent sequences intact", () => {
    expect(
      canonicalHitKey({ book: "b", path: "100%_done%20ok" }),
    ).toBe("b::100%_done ok");
    expect(canonicalHitKey({ book: "b", path: "bad%C3%28" })).toBe(
      "b::bad%C3%28",
    );
  });
});

describe("mergeAndRankHits", () => {
  it("returns empty results for empty input", () => {
    expect(mergeAndRankHits([])).toEqual({
      hits: [],
      totalRawHits: 0,
      deduplicatedHits: 0,
    });
    expect(mergeAndRankHits([[], []])).toEqual({
      hits: [],
      totalRawHits: 0,
      deduplicatedHits: 0,
    });
  });

  it("preserves single-book ordering by rank and computes RRF scores", () => {
    const hits = [
      makeHit({ rankInBook: 1, path: "One", uri: "kiwix://book-a/One" }),
      makeHit({ rankInBook: 2, path: "Two", uri: "kiwix://book-a/Two" }),
      makeHit({ rankInBook: 3, path: "Three", uri: "kiwix://book-a/Three" }),
    ];

    const result = mergeAndRankHits([hits]);

    expect(result.totalRawHits).toBe(3);
    expect(result.deduplicatedHits).toBe(3);
    expect(result.hits.map((h) => h.uri)).toEqual([
      "kiwix://book-a/One",
      "kiwix://book-a/Two",
      "kiwix://book-a/Three",
    ]);
    expect(result.hits[0]!.rrfScore).toBeCloseTo(
      1 / (DEFAULT_RRF_K + 1),
      12,
    );
    expect(result.hits[1]!.rrfScore).toBeCloseTo(
      1 / (DEFAULT_RRF_K + 2),
      12,
    );
    expect(result.hits[2]!.rrfScore).toBeCloseTo(
      1 / (DEFAULT_RRF_K + 3),
      12,
    );
  });

  it("interleaves hits across books using RRF (rank 1 across books beats rank 2)", () => {
    const bookA = [
      makeHit({ book: "a", rankInBook: 1, path: "A1", uri: "kiwix://a/A1" }),
      makeHit({ book: "a", rankInBook: 2, path: "A2", uri: "kiwix://a/A2" }),
    ];
    const bookB = [
      makeHit({ book: "b", rankInBook: 1, path: "B1", uri: "kiwix://b/B1" }),
      makeHit({ book: "b", rankInBook: 2, path: "B2", uri: "kiwix://b/B2" }),
    ];

    const result = mergeAndRankHits([bookA, bookB]);

    // Rank 1 from both books should come before rank 2 from either book.
    expect(result.hits.slice(0, 2).map((h) => h.rankInBook)).toEqual([1, 1]);
    expect(result.hits.slice(2).map((h) => h.rankInBook)).toEqual([2, 2]);
    // Equal-score tie broken by uri ascending.
    expect(result.hits.map((h) => h.uri)).toEqual([
      "kiwix://a/A1",
      "kiwix://b/B1",
      "kiwix://a/A2",
      "kiwix://b/B2",
    ]);
  });

  it("respects a custom rrfK value", () => {
    const result = mergeAndRankHits(
      [[makeHit({ rankInBook: 1, path: "One" })]],
      { rrfK: 10 },
    );
    expect(result.hits[0]!.rrfScore).toBeCloseTo(1 / 11, 12);
  });

  it("demotes Stack Exchange tag listing pages behind article-shaped hits", () => {
    const tagPage = makeHit({
      book: "travel",
      path: "questions/tagged/berlin_page=2",
      rankInBook: 1,
      uri: "kiwix://travel/questions/tagged/berlin_page=2",
    });
    const article = makeHit({
      book: "wiki",
      path: "Berlin",
      rankInBook: 1,
      uri: "kiwix://wiki/Berlin",
    });
    const question = makeHit({
      book: "travel",
      path: "questions/123/best-berlin-tips",
      rankInBook: 2,
      uri: "kiwix://travel/questions/123/best-berlin-tips",
    });

    expect(isListingLikeHit(tagPage)).toBe(true);
    expect(isListingLikeHit({ path: "/Questions/Tagged/Berlin" })).toBe(true);
    expect(isListingLikeHit(question)).toBe(false);
    expect(isListingLikeHit({ path: "A/Tagged_Page" })).toBe(false);

    // Even when the tag page sorts by URI before the article on an RRF tie,
    // non-listing hits come first.
    const result = mergeAndRankHits([[tagPage], [article]]);
    expect(result.hits.map((hit) => hit.uri)).toEqual([
      "kiwix://wiki/Berlin",
      "kiwix://travel/questions/tagged/berlin_page=2",
    ]);

    const ordered = demoteListingHits([tagPage, article, question]);
    expect(ordered.map((hit) => hit.uri)).toEqual([
      "kiwix://wiki/Berlin",
      "kiwix://travel/questions/123/best-berlin-tips",
      "kiwix://travel/questions/tagged/berlin_page=2",
    ]);
  });

  it("deduplicates hits across lists, accumulates RRF score, and merges richer fields", () => {
    const sparse = makeHit({
      book: "Book",
      path: "/Some%20Page",
      title: "",
      bookTitle: "",
      snippet: "",
      rankInBook: 2,
      uri: "kiwix://Book/Some%20Page",
    });
    const rich = makeHit({
      book: "book",
      path: "Some Page",
      title: "Real Title",
      bookTitle: "Real Book Title",
      snippet: "A much longer and richer snippet",
      wordCount: 1234,
      rankInBook: 1,
      uri: "kiwix://book/Some Page",
    });

    const result = mergeAndRankHits([[sparse], [rich]]);

    expect(result.totalRawHits).toBe(2);
    expect(result.deduplicatedHits).toBe(1);
    expect(result.hits).toHaveLength(1);

    const merged = result.hits[0]!;
    expect(merged.rrfScore).toBeCloseTo(1 / (DEFAULT_RRF_K + 1) + 1 / (DEFAULT_RRF_K + 2), 12);
    expect(merged.rankInBook).toBe(1);
    expect(merged.snippet).toBe("A much longer and richer snippet");
    expect(merged.wordCount).toBe(1234);
    expect(merged.title).toBe("Real Title");
    expect(merged.bookTitle).toBe("Real Book Title");
  });

  it("deduplicates URL-encoded and decoded paths", () => {
    const encoded = makeHit({
      book: "wiki",
      path: "/Caf%C3%A9%20au%20lait",
      rankInBook: 4,
      uri: "kiwix://wiki/Caf%C3%A9%20au%20lait",
    });
    const decoded = makeHit({
      book: "WIKI",
      path: "Café au lait",
      rankInBook: 1,
      uri: "kiwix://wiki/Café au lait",
    });

    const result = mergeAndRankHits([[encoded], [decoded]]);

    expect(result.totalRawHits).toBe(2);
    expect(result.deduplicatedHits).toBe(1);
    expect(result.hits[0]!.rankInBook).toBe(1);
    expect(result.hits[0]!.rrfScore).toBeCloseTo(
      1 / (DEFAULT_RRF_K + 4) + 1 / (DEFAULT_RRF_K + 1),
      12,
    );
  });

  it("prefers longer snippets and defined wordCount when merging", () => {
    const a = makeHit({
      book: "b",
      path: "P",
      snippet: "short",
      wordCount: 50,
      rankInBook: 1,
    });
    const b = makeHit({
      book: "b",
      path: "P",
      snippet: "a much longer snippet",
      wordCount: 120,
      rankInBook: 3,
    });
    const c = makeHit({
      book: "b",
      path: "P",
      snippet: "",
      wordCount: undefined,
      rankInBook: 2,
    });

    const result = mergeAndRankHits([[a, b, c]]);
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]!.snippet).toBe("a much longer snippet");
    expect(result.hits[0]!.wordCount).toBe(120);
    expect(result.hits[0]!.rankInBook).toBe(1);
  });

  describe("tie-breaking", () => {
    it("prefers title relevance when query is provided", () => {
      const exact = makeHit({
        book: "b",
        path: "p1",
        title: "Quantum Computing",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/p4",
      });
      const prefix = makeHit({
        book: "b",
        path: "p2",
        title: "Quantum Computing Basics",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/p3",
      });
      const allTokens = makeHit({
        book: "b",
        path: "p3",
        title: "Intro to quantum systems and computing",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/p2",
      });
      const anyToken = makeHit({
        book: "b",
        path: "p4",
        title: "Quantum Mechanics",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/p1",
      });
      const none = makeHit({
        book: "b",
        path: "p5",
        title: "Classical Mechanics",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/p0",
      });

      const result = mergeAndRankHits([[exact, prefix, allTokens, anyToken, none]], {
        query: "quantum computing",
      });

      expect(result.hits.map((h) => h.title)).toEqual([
        "Quantum Computing",
        "Quantum Computing Basics",
        "Intro to quantum systems and computing",
        "Quantum Mechanics",
        "Classical Mechanics",
      ]);
    });

    it("breaks equal-score ties by higher wordCount, then uri, and ranks by RRF score", () => {
      const rank1 = makeHit({
        book: "b",
        path: "p1",
        rankInBook: 1,
        wordCount: 5,
        uri: "kiwix://b/z",
      });
      const rank2 = makeHit({
        book: "b",
        path: "p2",
        rankInBook: 2,
        wordCount: 999,
        uri: "kiwix://b/a",
      });
      const higherWords = makeHit({
        book: "b",
        path: "p3",
        rankInBook: 1,
        wordCount: 100,
        uri: "kiwix://b/y",
      });
      const lowerWords = makeHit({
        book: "b",
        path: "p4",
        rankInBook: 1,
        wordCount: 5,
        uri: "kiwix://b/a",
      });

      const result = mergeAndRankHits([
        [rank1, rank2, higherWords, lowerWords],
      ]);

      // Among rankInBook 1: higherWords (100) first, then wordCount 5 by uri a, then z.
      // The rank-2 hit has a lower RRF score, so it comes last despite wordCount 999.
      expect(result.hits.map((h) => h.uri)).toEqual([
        "kiwix://b/y",
        "kiwix://b/a",
        "kiwix://b/z",
        "kiwix://b/a",
      ]);
      expect(result.hits[0]!.wordCount).toBe(100);
      expect(result.hits[3]!.rankInBook).toBe(2);
    });

    it("does not apply title relevance tie-breaking when query is omitted", () => {
      const relevantTitle = makeHit({
        book: "b",
        path: "p1",
        title: "Quantum Computing",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/z",
      });
      const irrelevantTitle = makeHit({
        book: "b",
        path: "p2",
        title: "Classical Mechanics",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/a",
      });

      const result = mergeAndRankHits([[relevantTitle, irrelevantTitle]]);
      expect(result.hits.map((h) => h.uri)).toEqual([
        "kiwix://b/a",
        "kiwix://b/z",
      ]);
    });

    it("prefers higher wordCount over uri and lower rank for equal RRF scores", () => {
      const a = makeHit({
        book: "b",
        path: "p1",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/a",
      });
      const b = makeHit({
        book: "b",
        path: "p2",
        rankInBook: 1,
        wordCount: 50,
        uri: "kiwix://b/z",
      });
      const c = makeHit({
        book: "b",
        path: "p3",
        rankInBook: 1,
        wordCount: undefined,
        uri: "kiwix://b/0",
      });

      const result = mergeAndRankHits([[a, b, c]]);
      expect(result.hits.map((h) => h.path)).toEqual(["p2", "p1", "p3"]);
    });

    it("uses uri ascending as the final deterministic tie-breaker", () => {
      const z = makeHit({
        book: "b",
        path: "z",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/z",
      });
      const a = makeHit({
        book: "b",
        path: "a",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/a",
      });
      const m = makeHit({
        book: "b",
        path: "m",
        rankInBook: 1,
        wordCount: 10,
        uri: "kiwix://b/m",
      });

      const result = mergeAndRankHits([[z, a, m]]);
      expect(result.hits.map((h) => h.uri)).toEqual([
        "kiwix://b/a",
        "kiwix://b/m",
        "kiwix://b/z",
      ]);
    });
  });

  it("does not mutate input hit objects or arrays", () => {
    const original: SearchHit = {
      book: "book-a",
      path: "One",
      title: "Title One",
      snippet: "Snippet One",
      uri: "kiwix://book-a/One",
      rankInBook: 2,
    };
    const duplicate: SearchHit = {
      book: "book-a",
      path: "/One",
      title: "Title One",
      snippet: "A longer snippet",
      wordCount: 42,
      uri: "kiwix://book-a/One",
      rankInBook: 1,
    };
    const input = [[original], [duplicate]];
    const snapshot = JSON.parse(JSON.stringify(input));

    const result = mergeAndRankHits(input);

    expect(input).toEqual(snapshot);
    expect(original).not.toHaveProperty("rrfScore");
    expect(original.snippet).toBe("Snippet One");
    expect(duplicate).not.toHaveProperty("rrfScore");
    expect(result.hits[0]).not.toBe(original);
    expect(result.hits[0]).not.toBe(duplicate);
    expect(result.hits[0]!.rrfScore).toBeGreaterThan(0);
    expect(result.hits[0]!.snippet).toBe("A longer snippet");
  });
});

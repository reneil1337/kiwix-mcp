import { describe, expect, it } from "vitest";
import {
  formatBooksResult,
  formatReadArticleResult,
  formatSearchResult,
  formatSuggestResult,
} from "../src/formatters.js";
import type {
  BooksResult,
  KiwixBook,
  ReadArticleSuccess,
  ReadArticleUnsupportedMedia,
  SearchHit,
  SearchMetadata,
  SearchResult,
  SuggestResult,
} from "../src/types.js";

function makeBook(overrides: Partial<KiwixBook> = {}): KiwixBook {
  return {
    id: "wikipedia_en_medicine",
    name: "wikipedia_en_medicine",
    title: "Wikipedia Medicine",
    description: "Medical encyclopedia",
    language: "eng",
    languages: ["en"],
    category: "wikipedia",
    flavour: "maxi",
    tags: ["medicine"],
    hasFtIndexTag: true,
    articleCount: 12345,
    mediaCount: 100,
    ...overrides,
  };
}

function makeBooksResult(
  books: KiwixBook[],
  overrides: Partial<BooksResult> = {}
): BooksResult {
  return {
    total: books.length,
    offset: 0,
    limit: 20,
    books,
    cachedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeHit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    book: "wikipedia_en_medicine",
    bookTitle: "Wikipedia Medicine",
    path: "A/Cardiology",
    title: "Cardiology",
    snippet: "Cardiology is the study of the heart.",
    uri: "kiwix://wikipedia_en_medicine/A/Cardiology",
    rankInBook: 1,
    rrfScore: 0.0164,
    ...overrides,
  };
}

function makeMetadata(
  overrides: Partial<SearchMetadata> = {}
): SearchMetadata {
  return {
    totalTargetBooks: 1,
    answeredBooks: ["wikipedia_en_medicine"],
    hitBooks: ["wikipedia_en_medicine"],
    timedOutBooks: [],
    skippedDueToDeadlineBooks: [],
    noIndexBooks: [],
    unsupportedBooks: [],
    notFoundBooks: [],
    errorBooks: [],
    partial: false,
    durationMs: 42,
    deadlineMs: 5000,
    totalRawHits: 1,
    deduplicatedHits: 1,
    ranking: { mode: "rrf" },
    ...overrides,
  };
}

function makeSearchResult(
  hits: SearchHit[],
  metadataOverrides: Partial<SearchMetadata> = {},
  query = "heart"
): SearchResult {
  return {
    query,
    hits,
    metadata: makeMetadata({
      totalRawHits: hits.length,
      deduplicatedHits: hits.length,
      ...metadataOverrides,
    }),
  };
}

function makeContentArticle(
  overrides: Partial<ReadArticleSuccess> = {}
): ReadArticleSuccess {
  return {
    kind: "content",
    uri: "kiwix://wikipedia_en_medicine/A/Cardiology",
    book: "wikipedia_en_medicine",
    path: "A/Cardiology",
    title: "Cardiology",
    contentType: "text/html",
    content: "# Cardiology\n\nThe heart is a muscle.",
    totalChars: 39,
    offset: 0,
    returnedChars: 39,
    truncated: false,
    redirected: false,
    ...overrides,
  };
}

function makeUnsupportedMedia(
  overrides: Partial<ReadArticleUnsupportedMedia> = {}
): ReadArticleUnsupportedMedia {
  return {
    kind: "unsupported_media",
    uri: "kiwix://wikipedia_en_medicine/I/diagram.pdf",
    book: "wikipedia_en_medicine",
    path: "I/diagram.pdf",
    contentType: "application/pdf",
    contentLength: 5242880,
    url: "https://kiwix.example/content/wikipedia_en_medicine/I/diagram.pdf",
    message: "PDF content cannot be rendered as text.",
    ...overrides,
  };
}

describe("formatBooksResult", () => {
  it("formats a paginated list of books with metadata and descriptions", () => {
    const result = makeBooksResult(
      [
        makeBook(),
        makeBook({
          id: "wiktionary_en_all",
          title: "Wiktionary English",
          languages: ["en", "fr"],
          language: "eng,fra",
          category: "wiktionary",
          articleCount: 987654,
          description: "English dictionary with   extra   spaces",
        }),
      ],
      { total: 2, offset: 0, limit: 20 }
    );

    const output = formatBooksResult(result);

    expect(output).toContain("Showing 1–2 of 2 books");
    expect(output).toContain(
      "- **Wikipedia Medicine** (`wikipedia_en_medicine`) — lang: en, category: wikipedia, articles: 12345"
    );
    expect(output).toContain("  Medical encyclopedia");
    expect(output).toContain(
      "- **Wiktionary English** (`wiktionary_en_all`) — lang: en, fr, category: wiktionary, articles: 987654"
    );
    expect(output).toContain("  English dictionary with extra spaces");
    expect(output).not.toContain("### Shelves");
  });

  it("shows the correct offset range for later pages", () => {
    const result = makeBooksResult([makeBook()], {
      total: 42,
      offset: 10,
      limit: 1,
    });

    const output = formatBooksResult(result);

    expect(output).toContain("Showing 11–11 of 42 books");
    expect(output).not.toContain("Showing 1–");
  });

  it("includes observed searchCapability warnings only when relevant", () => {
    const result = makeBooksResult([
      makeBook({ id: "no_index_book", searchCapability: "no_index" }),
      makeBook({
        id: "multi_book",
        searchCapability: "multilang_unsupported",
      }),
      makeBook({ id: "searchable_book", searchCapability: "searchable" }),
      makeBook({ id: "unknown_book", searchCapability: "unknown" }),
    ]);

    const output = formatBooksResult(result);

    expect(output).toContain(
      "(`no_index_book`) — lang: en, category: wikipedia, articles: 12345, searchCapability: no_index"
    );
    expect(output).toContain(
      "(`multi_book`) — lang: en, category: wikipedia, articles: 12345, searchCapability: multilang_unsupported"
    );
    expect(output).not.toContain("searchable_book`) — lang: en, category: wikipedia, articles: 12345, searchCapability");
    expect(output).not.toContain("searchCapability: searchable");
    expect(output).not.toContain("searchCapability: unknown");
  });

  it("truncates long descriptions cleanly at about 180 characters", () => {
    const longDescription = `${"Cardiology is a branch of medicine. ".repeat(20)}End.`;
    const result = makeBooksResult([
      makeBook({ description: longDescription }),
    ]);

    const output = formatBooksResult(result);
    const descriptionLine = output
      .split("\n")
      .find((line) => line.startsWith("  Cardiology"));

    expect(descriptionLine).toBeDefined();
    expect(descriptionLine!.endsWith("…")).toBe(true);
    expect(descriptionLine!.length).toBeLessThanOrEqual(182);
    expect(descriptionLine).not.toContain(longDescription);
  });

  it("reports when no books match", () => {
    const output = formatBooksResult(makeBooksResult([], { total: 0 }));

    expect(output).toContain("No matching books found.");
    expect(output).not.toContain("Showing");
  });

  it("renders shelves with name, book count, and description", () => {
    const result = makeBooksResult([makeBook()], {
      shelves: [
        {
          name: "Medical",
          description: "Medical reference shelf",
          bookCount: 3,
          bookIds: ["a", "b", "c"],
          custom: true,
        },
        {
          name: "Single",
          description: "Only one book",
          bookCount: 1,
          bookIds: ["a"],
          custom: false,
        },
      ],
    });

    const output = formatBooksResult(result);

    expect(output).toContain("### Shelves");
    expect(output).toContain("- **Medical** (3 books) — Medical reference shelf");
    expect(output).toContain("- **Single** (1 book) — Only one book");
  });

  it("omits the shelves section when shelves is empty", () => {
    const output = formatBooksResult(makeBooksResult([makeBook()], { shelves: [] }));

    expect(output).not.toContain("### Shelves");
  });
});

describe("formatSearchResult", () => {
  it("formats reranked hits with scores and coverage metadata", () => {
    const hit = makeHit({
      rerankScore: 0.91234,
      wordCount: 245,
    });
    const result = makeSearchResult([hit], {
      totalTargetBooks: 3,
      answeredBooks: ["wikipedia_en_medicine", "wikivoyage_en"],
      hitBooks: ["wikipedia_en_medicine"],
      durationMs: 125,
      ranking: {
        mode: "reranked",
        rerankModel: "bge-reranker-v2",
        rerankCandidates: 25,
      },
    });

    const output = formatSearchResult(result);

    expect(output).toContain('## Search results for "heart"');
    expect(output).toContain("hits: 1 · duration: 125ms");
    expect(output).toContain(
      "ranking: reranked (bge-reranker-v2, 25 candidates)"
    );
    expect(output).toContain("books: 2/3 answered (1 with hits)");
    expect(output).toContain(
      "1. **Cardiology** — `kiwix://wikipedia_en_medicine/A/Cardiology`"
    );
    expect(output).toContain(
      "   book: Wikipedia Medicine · 245 words · rerank: 0.9123"
    );
    expect(output).toContain("   Cardiology is the study of the heart.");
    expect(output).not.toContain("rrf:");
  });

  it("formats plain RRF rankings without a fallback note", () => {
    const result = makeSearchResult([makeHit()], {
      ranking: { mode: "rrf" },
    });

    const output = formatSearchResult(result);

    expect(output).toContain("ranking: rrf\n");
    expect(output).not.toContain("reranker fallback");
    expect(output).toContain("rrf: 0.0164");
    expect(output).not.toContain("rerank:");
  });

  it("notes the fallback reason when a reranker falls back to RRF", () => {
    const result = makeSearchResult([makeHit()], {
      ranking: {
        mode: "rrf",
        rerankFallbackReason: "rerank request timed out after 2000ms",
      },
    });

    const output = formatSearchResult(result);

    expect(output).toContain(
      "ranking: rrf (reranker fallback: rerank request timed out after 2000ms)"
    );
  });

  it("marks partial results and lists timed-out and skipped books with sampling", () => {
    const skipped = Array.from({ length: 10 }, (_, index) => `skipped_${index + 1}`);
    const result = makeSearchResult([makeHit()], {
      partial: true,
      deadlineMs: 4000,
      timedOutBooks: ["slow_book", "slower_book"],
      skippedDueToDeadlineBooks: skipped,
      answeredBooks: ["wikipedia_en_medicine"],
      totalTargetBooks: 14,
    });

    const output = formatSearchResult(result);

    expect(output).toContain("**Partial results (deadline 4000ms reached)**");
    expect(output).toContain("- timed out: 2 (slow_book, slower_book)");
    expect(output).toContain(
      "- skipped due to deadline: 10 (skipped_1, skipped_2, skipped_3, skipped_4, skipped_5, skipped_6, skipped_7, skipped_8, +2 more)"
    );
    expect(output).not.toContain("skipped_9");
    expect(output).toContain("books: 1/14 answered (1 with hits)");
  });

  it("lists books without a full-text index and points to suggest/read", () => {
    const result = makeSearchResult([makeHit()], {
      noIndexBooks: ["no_index_a", "no_index_b"],
    });

    const output = formatSearchResult(result);

    expect(output).toContain(
      "- no full-text index: no_index_a, no_index_b"
    );
    expect(output).toContain("kiwix_suggest");
    expect(output).toContain("kiwix_read");
  });

  it("lists unsupported, not-found, and errored books", () => {
    const result = makeSearchResult([makeHit()], {
      unsupportedBooks: ["multi_lang_book"],
      notFoundBooks: ["ghost_book"],
      errorBooks: [
        { book: "broken_book", error: "HTTP 500 Internal Server Error" },
        { book: "bad_xml", error: "Could not parse search results" },
      ],
    });

    const output = formatSearchResult(result);

    expect(output).toContain(
      "- multi-language/unsupported search: multi_lang_book"
    );
    expect(output).toContain(
      "- unknown book ids: ghost_book — book ids must come from `kiwix_books`."
    );
    expect(output).toContain(
      "- failed books: broken_book (HTTP 500 Internal Server Error); bad_xml (Could not parse search results)"
    );
  });

  it("explains when all requested book ids were unknown", () => {
    const result = makeSearchResult([], {
      totalTargetBooks: 0,
      answeredBooks: [],
      hitBooks: [],
      notFoundBooks: ["nonexistent_book_id"],
    });

    const output = formatSearchResult(result);

    expect(output).toContain(
      "- unknown book ids: nonexistent_book_id — book ids must come from `kiwix_books`."
    );
    expect(output).toContain(
      "No valid books matched the requested book ids; use exact ids from `kiwix_books`."
    );
  });

  it("falls back to the book id when bookTitle is missing", () => {
    const result = makeSearchResult([
      makeHit({ bookTitle: undefined, rrfScore: undefined }),
    ]);

    const output = formatSearchResult(result);

    expect(output).toContain("   book: wikipedia_en_medicine");
    expect(output).not.toContain("words");
    expect(output).not.toContain("rrf:");
    expect(output).not.toContain("rerank:");
  });

  it("clearly reports when there are no results", () => {
    const result = makeSearchResult([], {
      answeredBooks: ["wikipedia_en_medicine"],
      hitBooks: [],
    });

    const output = formatSearchResult(result);

    expect(output).toContain("hits: 0");
    expect(output).toContain("No results found.");
    expect(output).toContain("kiwix_suggest");
    expect(output).toContain("broaden your filters");
    expect(output).not.toContain("### Hits");
  });
});

describe("formatReadArticleResult", () => {
  it("formats full article content with title, URI, and character range", () => {
    const output = formatReadArticleResult(makeContentArticle());

    expect(output).toContain("# Cardiology");
    expect(output).toContain(
      "URI: `kiwix://wikipedia_en_medicine/A/Cardiology`"
    );
    expect(output).toContain("Chars: 0–39 of 39");
    expect(output).toContain("# Cardiology\n\nThe heart is a muscle.");
    expect(output).not.toContain("Redirected from:");
    expect(output).not.toContain("Truncated.");
    expect(output).not.toContain("\n---\n");
  });

  it("adds a continuation hint when content is truncated with nextOffset", () => {
    const output = formatReadArticleResult(
      makeContentArticle({
        offset: 0,
        returnedChars: 100,
        totalChars: 350,
        content: "Partial article text...",
        truncated: true,
        nextOffset: 100,
      })
    );

    expect(output).toContain("Chars: 0–100 of 350");
    expect(output).toContain("Partial article text...");
    expect(output).toContain("\n---\n");
    expect(output).toContain(
      'Truncated. Call kiwix_read with uri="kiwix://wikipedia_en_medicine/A/Cardiology" and offset=100 to continue reading.'
    );
  });

  it("shows a redirect notice with the requested URI", () => {
    const output = formatReadArticleResult(
      makeContentArticle({
        uri: "kiwix://wikipedia_en_medicine/A/Heart",
        requestedUri: "kiwix://wikipedia_en_medicine/A/Cardiology",
        redirected: true,
      })
    );

    expect(output).toContain("URI: `kiwix://wikipedia_en_medicine/A/Heart`");
    expect(output).toContain(
      "Redirected from: `kiwix://wikipedia_en_medicine/A/Cardiology`"
    );
  });

  it("omits the heading when no title is present", () => {
    const output = formatReadArticleResult(
      makeContentArticle({ title: "", content: "Body text only." })
    );

    expect(output.startsWith("URI: `kiwix://")).toBe(true);
    expect(output).not.toMatch(/^# /);
  });

  it("formats unsupported media payloads without binary noise", () => {
    const output = formatReadArticleResult(makeUnsupportedMedia());

    expect(output).toContain("# Unsupported media type");
    expect(output).toContain(
      "- URI: `kiwix://wikipedia_en_medicine/I/diagram.pdf`"
    );
    expect(output).toContain("- Book: wikipedia_en_medicine");
    expect(output).toContain("- Path: I/diagram.pdf");
    expect(output).toContain("- Content-Type: application/pdf");
    expect(output).toContain("- Size: 5.0 MB");
    expect(output).toContain(
      "- Direct URL: https://kiwix.example/content/wikipedia_en_medicine/I/diagram.pdf"
    );
    expect(output).toContain("PDF content cannot be rendered as text.");
  });

  it("formats sizes in bytes and KB and omits size when contentLength is absent", () => {
    const bytesOutput = formatReadArticleResult(
      makeUnsupportedMedia({ contentLength: 512 })
    );
    expect(bytesOutput).toContain("- Size: 512 bytes");

    const kbOutput = formatReadArticleResult(
      makeUnsupportedMedia({ contentLength: 2048 })
    );
    expect(kbOutput).toContain("- Size: 2.0 KB");

    const noSizeOutput = formatReadArticleResult(
      makeUnsupportedMedia({ contentLength: undefined })
    );
    expect(noSizeOutput).not.toContain("- Size:");
  });

  it("includes the requested URI on unsupported media when it differs", () => {
    const output = formatReadArticleResult(
      makeUnsupportedMedia({
        uri: "kiwix://wikipedia_en_medicine/I/Image:Heart.svg",
        requestedUri: "kiwix://wikipedia_en_medicine/I/Heart.svg",
      })
    );

    expect(output).toContain(
      "- Requested URI: `kiwix://wikipedia_en_medicine/I/Heart.svg`"
    );
  });
});

describe("formatSuggestResult", () => {
  it("formats suggestions as a numbered list with citation URIs", () => {
    const result: SuggestResult = {
      book: "wikipedia_en_medicine",
      term: "cardio",
      suggestions: [
        {
          title: "Cardiology",
          path: "A/Cardiology",
          uri: "kiwix://wikipedia_en_medicine/A/Cardiology",
        },
        {
          title: "Cardiomyopathy",
          path: "A/Cardiomyopathy",
          uri: "kiwix://wikipedia_en_medicine/A/Cardiomyopathy",
        },
      ],
      hasFullTextFallback: false,
    };

    const output = formatSuggestResult(result);

    expect(output).toContain(
      '## Suggestions for "cardio" in wikipedia_en_medicine'
    );
    expect(output).toContain("suggestions: 2");
    expect(output).toContain(
      "1. **Cardiology** — `kiwix://wikipedia_en_medicine/A/Cardiology`"
    );
    expect(output).toContain(
      "2. **Cardiomyopathy** — `kiwix://wikipedia_en_medicine/A/Cardiomyopathy`"
    );
    expect(output).not.toContain("kiwix_search");
  });

  it("handles empty suggestions with a clear message", () => {
    const result: SuggestResult = {
      book: "wikipedia_en_medicine",
      term: "zzzz",
      suggestions: [],
      hasFullTextFallback: false,
    };

    const output = formatSuggestResult(result);

    expect(output).toContain("suggestions: 0");
    expect(output).toContain(
      'No title suggestions found in wikipedia_en_medicine for "zzzz".'
    );
  });

  it("adds a full-text fallback hint when available", () => {
    const result: SuggestResult = {
      book: "wikipedia_en_medicine",
      term: "zzzz",
      suggestions: [],
      hasFullTextFallback: true,
    };

    const output = formatSuggestResult(result);

    expect(output).toContain(
      "Full-text search via `kiwix_search` is also available for this book."
    );
  });
});

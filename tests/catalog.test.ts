import { afterEach, describe, expect, it, vi } from "vitest";
import { CatalogCache, parseCatalogXml } from "../src/catalog.js";
import type { FetchFn, ShelfDefinition } from "../src/types.js";

afterEach(() => {
  vi.useRealTimers();
});

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface EntrySpec {
  id?: string;
  href?: string | null;
  name?: string;
  title?: string;
  summary?: string;
  language?: string;
  flavour?: string;
  category?: string;
  tags?: string;
  articleCount?: number | string;
  mediaCount?: number | string;
  uuid?: string;
  updated?: string;
  author?: string;
  publisher?: string;
}

function renderEntry(spec: EntrySpec): string {
  const parts: string[] = [];
  if (spec.uuid !== undefined) {
    parts.push(`<id>${escapeXml(spec.uuid)}</id>`);
  }
  if (spec.title !== undefined) {
    parts.push(`<title>${escapeXml(spec.title)}</title>`);
  }
  if (spec.updated !== undefined) {
    parts.push(`<updated>${escapeXml(spec.updated)}</updated>`);
  }
  if (spec.summary !== undefined) {
    parts.push(`<summary>${escapeXml(spec.summary)}</summary>`);
  }
  if (spec.language !== undefined) {
    parts.push(`<language>${escapeXml(spec.language)}</language>`);
  }
  if (spec.name !== undefined) {
    parts.push(`<name>${escapeXml(spec.name)}</name>`);
  }
  if (spec.flavour !== undefined) {
    parts.push(`<flavour>${escapeXml(spec.flavour)}</flavour>`);
  }
  if (spec.category !== undefined) {
    parts.push(`<category>${escapeXml(spec.category)}</category>`);
  }
  if (spec.tags !== undefined) {
    parts.push(`<tags>${escapeXml(spec.tags)}</tags>`);
  }
  if (spec.articleCount !== undefined) {
    parts.push(`<articleCount>${escapeXml(String(spec.articleCount))}</articleCount>`);
  }
  if (spec.mediaCount !== undefined) {
    parts.push(`<mediaCount>${escapeXml(String(spec.mediaCount))}</mediaCount>`);
  }
  if (spec.href !== null) {
    const href = spec.href ?? (spec.id ? `/content/${spec.id}` : undefined);
    if (href !== undefined) {
      parts.push(`<link type="text/html" href="${escapeXml(href)}" />`);
    }
  }
  if (spec.author !== undefined) {
    parts.push(`<author><name>${escapeXml(spec.author)}</name></author>`);
  }
  if (spec.publisher !== undefined) {
    parts.push(`<publisher><name>${escapeXml(spec.publisher)}</name></publisher>`);
  }
  return `<entry>${parts.join("")}</entry>`;
}

function makeFeed(specs: EntrySpec[], totalResults?: number): string {
  const total = totalResults ?? specs.length;
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">
  <totalResults>${total}</totalResults>
  ${specs.map(renderEntry).join("\n")}
</feed>`;
}

function mockResponse(body: string, status = 200, statusText = "OK"): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    text: async () => body,
  } as unknown as Response;
}

function makeFetch(handler: (url: URL) => { body: string; status?: number }) {
  const calls: string[] = [];
  const fetchFn = vi.fn(
    async (input: string | URL | Request, _init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(url.toString());
      const result = handler(url);
      return mockResponse(result.body, result.status ?? 200);
    },
  );
  return { fetchFn: fetchFn as unknown as FetchFn, calls, mock: fetchFn };
}

const CATALOG_SPECS: EntrySpec[] = [
  {
    id: "wikipedia_en_all_2025-01",
    uuid: "urn:uuid:11111111-1111-1111-1111-111111111111",
    name: "wikipedia_en_all",
    title: "Wikipedia",
    summary: "The free encyclopedia anyone can edit",
    language: "eng",
    flavour: "maxi",
    category: "wikipedia",
    tags: "_ftindex:yes;_pictures:yes",
    articleCount: 6_500_000,
    mediaCount: 250_000,
    updated: "2025-01-10T00:00:00Z",
    author: "Wikipedia contributors",
    publisher: "openZIM",
  },
  {
    id: "wikipedia_de_all_2025-01",
    uuid: "urn:uuid:22222222-2222-2222-2222-222222222222",
    name: "wikipedia_de_all",
    title: "Wikipedia (Deutsch)",
    summary: "Die freie Enzyklopädie",
    language: "deu",
    flavour: "maxi",
    category: "wikipedia",
    tags: "_ftindex:yes",
    articleCount: 3_000_000,
    mediaCount: 100_000,
  },
  {
    id: "gis_stackexchange_en_2025-07",
    uuid: "urn:uuid:33333333-3333-3333-3333-333333333333",
    name: "gis.stackexchange.com_en_all",
    title: "Geographic Information Systems",
    summary: "Q&A for cartographers & GIS users",
    language: "eng",
    flavour: "",
    category: "stack_exchange",
    tags: "_category:stack_exchange;stack_exchange;_ftindex:no;featured",
    articleCount: 248_380,
    mediaCount: 122_633,
    updated: "2025-07-24T00:00:00Z",
  },
  {
    id: "gutenberg_fr_2024",
    uuid: "urn:uuid:44444444-4444-4444-4444-444444444444",
    name: "gutenberg_fr_all",
    title: "Livres Gutenberg",
    summary: "Livres du domaine public",
    language: "fra",
    flavour: "maxi",
    category: "gutenberg",
    tags: "books;_ftindex:yes",
    articleCount: 70_000,
    mediaCount: 0,
  },
];

const CUSTOM_SHELVES: ShelfDefinition[] = [
  {
    name: "french-picks",
    description: "Selected French works",
    books: ["gutenberg_fr_all"],
  },
  {
    name: "featured",
    description: "Featured books without full text index",
    tags: ["featured"],
  },
];

describe("parseCatalogXml", () => {
  it("parses realistic catalog entries including decoded entities", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">
  <totalResults>124</totalResults>
  <startIndex>0</startIndex>
  <itemsPerPage>124</itemsPerPage>
  <entry>
    <id>urn:uuid:0064d94b-4edd-e226-fcff-1a479c399fad</id>
    <title>Geographic &amp; Information Systems</title>
    <updated>2025-07-24T00:00:00Z</updated>
    <summary>Stack Exchange Q&amp;A for cartographers &lt;and&gt; others</summary>
    <language>eng</language>
    <name>gis.stackexchange.com_en_all</name>
    <flavour></flavour>
    <category>stack_exchange</category>
    <tags>_videos:no;_category:stack_exchange;_details:no;stack_exchange;_ftindex:no;_pictures:yes</tags>
    <articleCount>248380</articleCount>
    <mediaCount>122633</mediaCount>
    <link rel="http://opds-spec.org/image/thumbnail" href="/catalog/v2/illustration/0064d94b/?size=48" type="image/png"/>
    <link type="text/html" href="/content/gis.stackexchange.com_en_all_2025-07" />
    <author><name>Stack Exchange</name></author>
    <publisher><name>openZIM</name></publisher>
  </entry>
</feed>`;

    const result = parseCatalogXml(xml);
    expect(result.totalResults).toBe(124);
    expect(result.books).toHaveLength(1);
    expect(result.books[0]).toEqual({
      id: "gis.stackexchange.com_en_all_2025-07",
      uuid: "0064d94b-4edd-e226-fcff-1a479c399fad",
      name: "gis.stackexchange.com_en_all",
      title: "Geographic & Information Systems",
      description: "Stack Exchange Q&A for cartographers <and> others",
      language: "eng",
      languages: ["eng"],
      category: "stack_exchange",
      flavour: "",
      tags: [
        "_videos:no",
        "_category:stack_exchange",
        "_details:no",
        "stack_exchange",
        "_ftindex:no",
        "_pictures:yes",
      ],
      hasFtIndexTag: false,
      articleCount: 248380,
      mediaCount: 122633,
      updated: "2025-07-24T00:00:00Z",
      author: "Stack Exchange",
      publisher: "openZIM",
    });
  });

  it("uses the _category tag when the category element is empty", () => {
    const xml = `<feed>
      <entry>
        <name>caf&#233; &amp; co</name>
        <category></category>
        <tags>_videos:no; _category:gutenberg ; ;books</tags>
      </entry>
    </feed>`;

    const result = parseCatalogXml(xml);
    const book = result.books[0];
    expect(book).toBeDefined();
    expect(result.totalResults).toBeUndefined();
    expect(book?.id).toBe("café & co");
    expect(book?.name).toBe("café & co");
    expect(book?.title).toBe("café & co");
    expect(book?.uuid).toBeUndefined();
    expect(book?.category).toBe("gutenberg");
    expect(book?.tags).toEqual([
      "_videos:no",
      "_category:gutenberg",
      "books",
    ]);
    expect(book?.flavour).toBe("");
    expect(book?.hasFtIndexTag).toBe(false);
    expect(book?.articleCount).toBe(0);
    expect(book?.mediaCount).toBe(0);
    expect(book?.languages).toEqual([]);
    expect(book).not.toHaveProperty("updated");
    expect(book).not.toHaveProperty("author");
    expect(book).not.toHaveProperty("publisher");
  });

  it("prefers the explicit category over the _category tag", () => {
    const xml = `<feed><entry>
      <name>book_one</name>
      <category>explicit_category</category>
      <tags>_category:tag_category;_ftindex:yes;other</tags>
    </entry></feed>`;

    const result = parseCatalogXml(xml);
    const book = result.books[0];
    expect(book?.category).toBe("explicit_category");
    expect(book?.hasFtIndexTag).toBe(true);
  });

  it("normalizes multi-language strings and preserves first-seen order", () => {
    const xml = `<feed>
      <entry>
        <name>book_comma</name>
        <language>eng,deu</language>
      </entry>
      <entry>
        <name>book_dupes</name>
        <language>eng,eng</language>
      </entry>
      <entry>
        <name>book_mixed</name>
        <language> eng, DEU ; eng  fra </language>
      </entry>
    </feed>`;

    const { books } = parseCatalogXml(xml);
    expect(books[0]?.language).toBe("eng,deu");
    expect(books[0]?.languages).toEqual(["eng", "deu"]);
    expect(books[1]?.languages).toEqual(["eng"]);
    expect(books[2]?.language).toBe("eng, DEU ; eng  fra");
    expect(books[2]?.languages).toEqual(["eng", "deu", "fra"]);
  });

  it("handles _ftindex tags case-insensitively", () => {
    const xml = `<feed>
      <entry><name>yes_book</name><tags>_ftindex:yes</tags></entry>
      <entry><name>no_book</name><tags>_ftindex:no</tags></entry>
      <entry><name>upper_book</name><tags>_FTINDEX:YES</tags></entry>
      <entry><name>missing_book</name></entry>
    </feed>`;

    const { books } = parseCatalogXml(xml);
    expect(books[0]?.hasFtIndexTag).toBe(true);
    expect(books[1]?.hasFtIndexTag).toBe(false);
    expect(books[2]?.hasFtIndexTag).toBe(true);
    expect(books[3]?.hasFtIndexTag).toBe(false);
    expect(books[3]?.tags).toEqual([]);
  });

  it("fills defaults for missing optional fields and skips entries without ids", () => {
    const xml = `<feed>
      <totalResults>not-a-number</totalResults>
      <entry>
        <link type="text/html" href="/content/minimal_book" />
      </entry>
      <entry>
        <link type="text/html" href="/not-content/somewhere" />
        <name>fallback_book</name>
      </entry>
      <entry>
        <title>Orphan entry without id or name</title>
      </entry>
    </feed>`;

    const result = parseCatalogXml(xml);
    expect(result.totalResults).toBeUndefined();
    expect(result).not.toHaveProperty("totalResults");
    expect(result.books).toHaveLength(2);

    expect(result.books[0]).toEqual({
      id: "minimal_book",
      name: "minimal_book",
      title: "minimal_book",
      description: "",
      language: "",
      languages: [],
      category: "",
      flavour: "",
      tags: [],
      hasFtIndexTag: false,
      articleCount: 0,
      mediaCount: 0,
    });

    expect(result.books[1]?.id).toBe("fallback_book");
    expect(result.books[1]?.name).toBe("fallback_book");
    expect(result.books[1]?.title).toBe("fallback_book");
  });
});

describe("CatalogCache", () => {
  it("paginates when the server caps the initial page size", async () => {
    const specs = Array.from({ length: 5 }, (_value, index) => ({
      id: `book_${index + 1}`,
      name: `book_${index + 1}`,
      title: `Book ${index + 1}`,
      language: "eng",
      category: "test",
      tags: "_ftindex:yes",
    }));

    const requested: URL[] = [];
    const fetchFn = vi.fn(
      async (input: string | URL | Request, _init?: RequestInit) => {
        const url = new URL(String(input));
        requested.push(url);
        const start = Number(url.searchParams.get("start") ?? "0");
        const requestedCount = Number(url.searchParams.get("count"));
        const count = requestedCount === -1 ? 2 : requestedCount;
        const slice = specs.slice(start, start + count);
        return mockResponse(makeFeed(slice, specs.length));
      },
    ) as unknown as FetchFn;

    const cache = new CatalogCache({
      baseUrl: "http://kiwix.test/",
      fetchFn,
      ttlMs: 60_000,
    });

    const { books } = await cache.getBooks();
    expect(books.map((book) => book.id)).toEqual([
      "book_1",
      "book_2",
      "book_3",
      "book_4",
      "book_5",
    ]);
    expect(new Set(books.map((book) => book.id)).size).toBe(5);
    expect(requested).toHaveLength(3);
    expect(requested[0]?.pathname).toBe("/catalog/v2/entries");
    expect(requested[0]?.searchParams.get("count")).toBe("-1");
    expect(requested[1]?.searchParams.get("start")).toBe("2");
    expect(requested[1]?.searchParams.get("count")).toBe("2");
    expect(requested[2]?.searchParams.get("start")).toBe("4");
    expect(requested[2]?.searchParams.get("count")).toBe("2");
  });

  it("deduplicates entries across paginated pages", async () => {
    const fetchFn = vi.fn(
      async (input: string | URL | Request, _init?: RequestInit) => {
        const url = new URL(String(input));
        const start = Number(url.searchParams.get("start") ?? "0");
        if (start === 0) {
          return mockResponse(
            makeFeed(
              [
                { id: "book_a", name: "book_a", title: "A" },
                { id: "book_b", name: "book_b", title: "B" },
              ],
              3,
            ),
          );
        }
        return mockResponse(
          makeFeed(
            [
              { id: "book_b", name: "book_b", title: "B" },
              { id: "book_c", name: "book_c", title: "C" },
            ],
            3,
          ),
        );
      },
    ) as unknown as FetchFn;

    const cache = new CatalogCache({
      baseUrl: "http://kiwix.test",
      fetchFn,
    });
    const { books } = await cache.getBooks();
    expect(books.map((book) => book.id)).toEqual([
      "book_a",
      "book_b",
      "book_c",
    ]);
  });

  it("caches for the TTL, honors forceRefresh and clears the cache", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));

    let generation = 0;
    const { fetchFn, calls } = makeFetch(() => {
      generation += 1;
      return {
        body: makeFeed([
          {
            id: `book_${generation}`,
            name: `book_${generation}`,
            title: `Generation ${generation}`,
            language: "eng",
          },
        ]),
      };
    });

    const cache = new CatalogCache({
      baseUrl: "http://kiwix.test",
      fetchFn,
      ttlMs: 1_000,
    });

    const first = await cache.getBooks();
    expect(calls).toHaveLength(1);
    expect(first.books[0]?.id).toBe("book_1");
    expect(first.cachedAt).toBe("2026-01-01T00:00:00.000Z");

    vi.advanceTimersByTime(500);
    const second = await cache.getBooks();
    expect(calls).toHaveLength(1);
    expect(second.books[0]?.id).toBe("book_1");
    expect(second.cachedAt).toBe(first.cachedAt);

    vi.advanceTimersByTime(600);
    const third = await cache.getBooks();
    expect(calls).toHaveLength(2);
    expect(third.books[0]?.id).toBe("book_2");
    expect(third.cachedAt).toBe("2026-01-01T00:00:01.100Z");

    const forced = await cache.getBooks({ forceRefresh: true });
    expect(calls).toHaveLength(3);
    expect(forced.books[0]?.id).toBe("book_3");

    cache.clear();
    const afterClear = await cache.getBooks();
    expect(calls).toHaveLength(4);
    expect(afterClear.books[0]?.id).toBe("book_4");
  });

  it("coalesces concurrent refresh requests", async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    const fetchFn = vi.fn(async () => pending);

    const cache = new CatalogCache({
      baseUrl: "http://kiwix.test",
      fetchFn: fetchFn as unknown as FetchFn,
      ttlMs: 60_000,
    });

    const requestOne = cache.getBooks();
    const requestTwo = cache.getBooks();
    const requestThree = cache.listBooks({ includeShelves: false });

    expect(fetchFn).toHaveBeenCalledTimes(1);

    resolveFetch?.(
      mockResponse(
        makeFeed([
          { id: "coalesced_book", name: "coalesced_book", title: "Coalesced" },
        ]),
      ),
    );

    const [one, two, three] = await Promise.all([
      requestOne,
      requestTwo,
      requestThree,
    ]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(one.books.map((book) => book.id)).toEqual(["coalesced_book"]);
    expect(two.books.map((book) => book.id)).toEqual(["coalesced_book"]);
    expect(three.total).toBe(1);
    expect(three.books.map((book) => book.id)).toEqual(["coalesced_book"]);
  });

  it("persists recorded search capabilities onto cached and refreshed reads", async () => {
    const { fetchFn, calls } = makeFetch(() => ({
      body: makeFeed(CATALOG_SPECS),
    }));

    const cache = new CatalogCache({
      baseUrl: "http://kiwix.test",
      fetchFn,
      ttlMs: 60_000,
    });

    expect(cache.getSearchCapability("gis_stackexchange_en_2025-07")).toBe(
      "unknown",
    );

    const initial = await cache.getBooks();
    expect(
      initial.books.find((book) => book.id === "gis_stackexchange_en_2025-07")
        ?.searchCapability,
    ).toBeUndefined();

    cache.recordSearchCapability("gis_stackexchange_en_2025-07", "searchable");
    cache.recordSearchCapability("wikipedia_de_all_2025-01", "no_index");

    expect(cache.getSearchCapability("gis_stackexchange_en_2025-07")).toBe(
      "searchable",
    );
    expect(cache.getSearchCapability("wikipedia_de_all_2025-01")).toBe(
      "no_index",
    );
    expect(cache.getSearchCapability("unknown_book")).toBe("unknown");

    const cached = await cache.getBooks();
    expect(calls).toHaveLength(1);
    expect(
      cached.books.find((book) => book.id === "gis_stackexchange_en_2025-07")
        ?.searchCapability,
    ).toBe("searchable");
    expect(
      cached.books.find((book) => book.id === "wikipedia_de_all_2025-01")
        ?.searchCapability,
    ).toBe("no_index");
    expect(
      cached.books.find((book) => book.id === "wikipedia_en_all_2025-01")
        ?.searchCapability,
    ).toBeUndefined();

    const lookedUp = await cache.getBook("gis_stackexchange_en_2025-07");
    expect(lookedUp?.searchCapability).toBe("searchable");

    cache.recordSearchCapability(
      "gis_stackexchange_en_2025-07",
      "multilang_unsupported",
    );
    const refreshed = await cache.getBooks({ forceRefresh: true });
    expect(calls).toHaveLength(2);
    expect(
      refreshed.books.find((book) => book.id === "gis_stackexchange_en_2025-07")
        ?.searchCapability,
    ).toBe("multilang_unsupported");
  });

  it("applies recorded capabilities to a first fetch", async () => {
    const { fetchFn } = makeFetch(() => ({
      body: makeFeed(CATALOG_SPECS),
    }));
    const cache = new CatalogCache({
      baseUrl: "http://kiwix.test",
      fetchFn,
    });
    cache.recordSearchCapability("wikipedia_en_all_2025-01", "no_index");
    const { books } = await cache.getBooks();
    expect(
      books.find((book) => book.id === "wikipedia_en_all_2025-01")
        ?.searchCapability,
    ).toBe("no_index");
  });

  it("looks up books by exact id, case-insensitive id, and name", async () => {
    const { fetchFn } = makeFetch(() => ({
      body: makeFeed(CATALOG_SPECS),
    }));
    const cache = new CatalogCache({
      baseUrl: "http://kiwix.test",
      fetchFn,
    });

    expect(
      (await cache.getBook("wikipedia_en_all_2025-01"))?.title,
    ).toBe("Wikipedia");
    expect(
      (await cache.getBook("WIKIPEDIA_EN_ALL_2025-01"))?.title,
    ).toBe("Wikipedia");
    expect((await cache.getBook("wikipedia_de_all"))?.title).toBe(
      "Wikipedia (Deutsch)",
    );
    expect((await cache.getBook("GUTENBERG_FR_ALL"))?.title).toBe(
      "Livres Gutenberg",
    );
    expect(await cache.getBook("does_not_exist")).toBeUndefined();
    expect(await cache.getBook("   ")).toBeUndefined();
  });
});

describe("CatalogCache.listBooks", () => {
  async function createCache(): Promise<CatalogCache> {
    const { fetchFn } = makeFetch(() => ({
      body: makeFeed(CATALOG_SPECS),
    }));
    const cache = new CatalogCache({
      baseUrl: "http://kiwix.test",
      fetchFn,
      ttlMs: 60_000,
      customShelves: CUSTOM_SHELVES,
    });
    await cache.getBooks();
    return cache;
  }

  it("filters by case-insensitive query across searchable fields", async () => {
    const cache = await createCache();

    const byDescription = await cache.listBooks({ query: "CARTOGRAPHERS" });
    expect(byDescription.total).toBe(1);
    expect(byDescription.books[0]?.id).toBe("gis_stackexchange_en_2025-07");

    const byEntityDescription = await cache.listBooks({ query: "q&a" });
    expect(byEntityDescription.books.map((book) => book.id)).toEqual([
      "gis_stackexchange_en_2025-07",
    ]);

    const byId = await cache.listBooks({ query: "gutenberg_fr_2024" });
    expect(byId.books.map((book) => book.id)).toEqual(["gutenberg_fr_2024"]);

    const byName = await cache.listBooks({ query: "wikipedia_de_all" });
    expect(byName.books.map((book) => book.id)).toEqual([
      "wikipedia_de_all_2025-01",
    ]);

    const byCategory = await cache.listBooks({ query: "stack_exchange" });
    expect(byCategory.books.map((book) => book.id)).toEqual([
      "gis_stackexchange_en_2025-07",
    ]);

    const byTag = await cache.listBooks({ query: "_ftindex:no" });
    expect(byTag.books.map((book) => book.id)).toEqual([
      "gis_stackexchange_en_2025-07",
    ]);

    const byTitle = await cache.listBooks({ query: "livres" });
    expect(byTitle.books.map((book) => book.id)).toEqual(["gutenberg_fr_2024"]);

    const noMatch = await cache.listBooks({ query: "no-such-term-anywhere" });
    expect(noMatch.total).toBe(0);
    expect(noMatch.books).toEqual([]);
  });

  it("filters by language using ISO code equivalence", async () => {
    const cache = await createCache();

    const english = await cache.listBooks({ language: "en" });
    expect(english.total).toBe(2);
    expect(english.books.map((book) => book.id).sort()).toEqual([
      "gis_stackexchange_en_2025-07",
      "wikipedia_en_all_2025-01",
    ]);

    const german = await cache.listBooks({ language: "de" });
    expect(german.books.map((book) => book.id)).toEqual([
      "wikipedia_de_all_2025-01",
    ]);

    const englishRegion = await cache.listBooks({ language: "en-US" });
    expect(englishRegion.total).toBe(2);

    const french = await cache.listBooks({ language: "fra" });
    expect(french.books.map((book) => book.id)).toEqual(["gutenberg_fr_2024"]);
  });

  it("filters by category with case-insensitive exact matching", async () => {
    const cache = await createCache();

    const stackExchange = await cache.listBooks({
      category: "STACK_EXCHANGE",
    });
    expect(stackExchange.total).toBe(1);
    expect(stackExchange.books[0]?.id).toBe("gis_stackexchange_en_2025-07");

    const partial = await cache.listBooks({ category: "wiki" });
    expect(partial.total).toBe(0);
  });

  it("filters by tag with case-insensitive exact matching", async () => {
    const cache = await createCache();

    const noIndex = await cache.listBooks({ tag: "_FTINDEX:NO" });
    expect(noIndex.total).toBe(1);
    expect(noIndex.books[0]?.id).toBe("gis_stackexchange_en_2025-07");

    const partial = await cache.listBooks({ tag: "_ftindex" });
    expect(partial.total).toBe(0);
  });

  it("filters by built-in and custom shelves", async () => {
    const cache = await createCache();

    const encyclopedia = await cache.listBooks({ shelf: "encyclopedia" });
    expect(encyclopedia.total).toBe(2);
    expect(encyclopedia.books.map((book) => book.id).sort()).toEqual([
      "wikipedia_de_all_2025-01",
      "wikipedia_en_all_2025-01",
    ]);

    const frenchPicks = await cache.listBooks({ shelf: "FRENCH-PICKS" });
    expect(frenchPicks.total).toBe(1);
    expect(frenchPicks.books[0]?.id).toBe("gutenberg_fr_2024");

    const featured = await cache.listBooks({ shelf: "featured" });
    expect(featured.total).toBe(1);
    expect(featured.books[0]?.id).toBe("gis_stackexchange_en_2025-07");

    await expect(cache.listBooks({ shelf: "nope" })).rejects.toThrow(
      /Unknown shelf/,
    );
  });

  it("filters by explicit book ids or catalog names case-insensitively", async () => {
    const cache = await createCache();

    const result = await cache.listBooks({
      books: ["WIKIPEDIA_EN_ALL", "gis_stackexchange_en_2025-07"],
    });
    expect(result.total).toBe(2);
    expect(result.books.map((book) => book.id).sort()).toEqual([
      "gis_stackexchange_en_2025-07",
      "wikipedia_en_all_2025-01",
    ]);

    const byFullId = await cache.listBooks({
      books: ["GUTENBERG_FR_2024"],
    });
    expect(byFullId.books.map((book) => book.id)).toEqual(["gutenberg_fr_2024"]);
  });

  it("combines filters in sequence", async () => {
    const cache = await createCache();

    const result = await cache.listBooks({
      language: "en",
      category: "stack_exchange",
      query: "cartographers",
    });
    expect(result.total).toBe(1);
    expect(result.books[0]?.id).toBe("gis_stackexchange_en_2025-07");

    const none = await cache.listBooks({
      language: "en",
      category: "gutenberg",
    });
    expect(none.total).toBe(0);
  });

  it("computes total before pagination and applies limit and offset", async () => {
    const cache = await createCache();

    const firstPage = await cache.listBooks({ limit: 2 });
    expect(firstPage.total).toBe(4);
    expect(firstPage.offset).toBe(0);
    expect(firstPage.limit).toBe(2);
    expect(firstPage.books.map((book) => book.id)).toEqual([
      "wikipedia_en_all_2025-01",
      "wikipedia_de_all_2025-01",
    ]);
    expect(typeof firstPage.cachedAt).toBe("string");
    expect(Number.isNaN(Date.parse(firstPage.cachedAt))).toBe(false);

    const secondPage = await cache.listBooks({ limit: 2, offset: 2 });
    expect(secondPage.total).toBe(4);
    expect(secondPage.offset).toBe(2);
    expect(secondPage.limit).toBe(2);
    expect(secondPage.books.map((book) => book.id)).toEqual([
      "gis_stackexchange_en_2025-07",
      "gutenberg_fr_2024",
    ]);

    const beyond = await cache.listBooks({ limit: 2, offset: 10 });
    expect(beyond.total).toBe(4);
    expect(beyond.books).toEqual([]);

    const defaultLimit = await cache.listBooks();
    expect(defaultLimit.total).toBe(4);
    expect(defaultLimit.offset).toBe(0);
    expect(defaultLimit.limit).toBe(50);
    expect(defaultLimit.books).toHaveLength(4);

    const zeroLimit = await cache.listBooks({ limit: 0 });
    expect(zeroLimit.total).toBe(4);
    expect(zeroLimit.limit).toBe(0);
    expect(zeroLimit.books).toEqual([]);

    const negative = await cache.listBooks({ limit: -5, offset: -3 });
    expect(negative.total).toBe(4);
    expect(negative.offset).toBe(0);
    expect(negative.limit).toBe(0);
    expect(negative.books).toEqual([]);
  });

  it("attaches shelf summaries over the full catalog when includeShelves is true", async () => {
    const cache = await createCache();

    const withoutShelves = await cache.listBooks({ language: "de" });
    expect(withoutShelves.books.map((book) => book.id)).toEqual([
      "wikipedia_de_all_2025-01",
    ]);
    expect(withoutShelves).not.toHaveProperty("shelves");

    const withShelves = await cache.listBooks({
      language: "de",
      includeShelves: true,
    });
    expect(withShelves.books.map((book) => book.id)).toEqual([
      "wikipedia_de_all_2025-01",
    ]);
    expect(withShelves.shelves).toBeDefined();
    const shelves = withShelves.shelves ?? [];
    const encyclopedia = shelves.find((shelf) => shelf.name === "encyclopedia");
    expect(encyclopedia).toBeDefined();
    expect(encyclopedia?.bookCount).toBe(2);
    expect(encyclopedia?.custom).toBe(false);
    expect(encyclopedia?.bookIds.sort()).toEqual([
      "wikipedia_de_all_2025-01",
      "wikipedia_en_all_2025-01",
    ]);

    const frenchPicks = shelves.find((shelf) => shelf.name === "french-picks");
    expect(frenchPicks).toBeDefined();
    expect(frenchPicks?.custom).toBe(true);
    expect(frenchPicks?.bookCount).toBe(1);
    expect(frenchPicks?.bookIds).toEqual(["gutenberg_fr_2024"]);

    const featured = shelves.find((shelf) => shelf.name === "featured");
    expect(featured?.custom).toBe(true);
    expect(featured?.bookIds).toEqual(["gis_stackexchange_en_2025-07"]);
  });

  it("honors forceRefresh in listBooks", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    let generation = 0;
    const { fetchFn, calls } = makeFetch(() => {
      generation += 1;
      return {
        body: makeFeed([
          {
            id: `gen_${generation}`,
            name: `gen_${generation}`,
            title: `Gen ${generation}`,
            language: "eng",
            category: "test",
            tags: "",
          },
        ]),
      };
    });
    const cache = new CatalogCache({
      baseUrl: "http://kiwix.test",
      fetchFn,
      ttlMs: 60_000,
    });

    const first = await cache.listBooks();
    expect(calls).toHaveLength(1);
    expect(first.books[0]?.id).toBe("gen_1");

    const second = await cache.listBooks();
    expect(calls).toHaveLength(1);
    expect(second.books[0]?.id).toBe("gen_1");

    const refreshed = await cache.listBooks({ forceRefresh: true });
    expect(calls).toHaveLength(2);
    expect(refreshed.books[0]?.id).toBe("gen_2");
  });
});

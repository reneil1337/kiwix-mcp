import { describe, expect, it } from "vitest";
import {
  BUILTIN_SHELVES,
  bookMatchesShelf,
  listShelves,
  matchesLanguage,
  mergeShelves,
  normalizeLanguageCode,
  resolveShelfBooks,
} from "../src/shelves.js";
import type { KiwixBook, ShelfDefinition } from "../src/types.js";

function makeBook(overrides: Partial<KiwixBook>): KiwixBook {
  const id = overrides.id ?? "test_book";
  return {
    id,
    name: overrides.name ?? id,
    title: overrides.title ?? id,
    description: overrides.description ?? "",
    language: overrides.language ?? "eng",
    languages: overrides.languages ?? ["eng"],
    category: overrides.category ?? "other",
    flavour: overrides.flavour ?? "maxi",
    tags: overrides.tags ?? [],
    hasFtIndexTag: overrides.hasFtIndexTag ?? true,
    articleCount: overrides.articleCount ?? 1000,
    mediaCount: overrides.mediaCount ?? 0,
    ...overrides,
  };
}

const wikipediaEn = makeBook({
  id: "wikipedia_en_all_maxi",
  name: "wikipedia_en_all_maxi",
  title: "Wikipedia",
  language: "eng",
  languages: ["eng"],
  category: "wikipedia",
});

const wikipediaFr = makeBook({
  id: "wikipedia_fr_all_maxi",
  name: "wikipedia_fr_all_maxi",
  title: "Wikipédia",
  language: "fra",
  languages: ["fra"],
  category: "wikipedia",
});

const wikipediaDe = makeBook({
  id: "wikipedia_de_all_maxi",
  name: "wikipedia_de_all_maxi",
  title: "Wikipedia (Deutsch)",
  language: "deu",
  languages: ["deu"],
  category: "wikipedia",
});

const vikidiaFr = makeBook({
  id: "vikidia_fr_all_maxi",
  name: "vikidia_fr_all_maxi",
  title: "Vikidia",
  language: "fra",
  languages: ["fra"],
  category: "vikidia",
});

const stackExchange = makeBook({
  id: "stackexchange_com_en_all",
  name: "stackexchange_com_en_all",
  title: "Stack Exchange",
  language: "eng",
  languages: ["eng"],
  category: "stack_exchange",
  tags: ["stack_exchange"],
});

const stackOverflow = makeBook({
  id: "stackoverflow.com_en_all",
  name: "stackoverflow.com_en_all",
  title: "Stack Overflow",
  language: "eng",
  languages: ["eng"],
  category: "other",
});

const archWiki = makeBook({
  id: "archwiki_en_all",
  name: "archwiki_en_all",
  title: "ArchWiki",
  language: "eng",
  languages: ["eng"],
  category: "other",
});

const libreTexts = makeBook({
  id: "libretexts_math_en_all",
  name: "libretexts_math_en_all",
  title: "LibreTexts Mathematics",
  language: "eng",
  languages: ["eng"],
  category: "other",
});

const phet = makeBook({
  id: "phet_en_all",
  name: "phet_en_all",
  title: "PhET Simulations",
  language: "eng",
  languages: ["eng"],
  category: "phet",
});

const ifixit = makeBook({
  id: "ifixit_en_all",
  name: "ifixit_en_all",
  title: "iFixit Repair Guides",
  language: "eng",
  languages: ["eng"],
  category: "ifixit",
  tags: ["ifixit"],
});

const gutenberg = makeBook({
  id: "gutenberg_en_all",
  name: "gutenberg_en_all",
  title: "Project Gutenberg",
  language: "eng",
  languages: ["eng"],
  category: "gutenberg",
  tags: ["gutenberg"],
});

const wikivoyage = makeBook({
  id: "wikivoyage_en_all",
  name: "wikivoyage_en_all",
  title: "Wikivoyage",
  language: "eng",
  languages: ["eng"],
  category: "wikivoyage",
});

const multilingual = makeBook({
  id: "wiktionary_mul_all",
  name: "wiktionary_mul_all",
  title: "Wiktionary",
  language: "mul",
  languages: ["eng", "fra", "deu"],
  category: "wiktionary",
});

const fixtures: KiwixBook[] = [
  wikipediaEn,
  wikipediaFr,
  wikipediaDe,
  vikidiaFr,
  stackExchange,
  stackOverflow,
  archWiki,
  libreTexts,
  phet,
  ifixit,
  gutenberg,
  wikivoyage,
  multilingual,
];

describe("normalizeLanguageCode", () => {
  it("maps ISO 639-1 codes to their 639-2/3 and bibliographic aliases", () => {
    expect(normalizeLanguageCode("de")).toEqual(
      expect.arrayContaining(["de", "deu", "ger"]),
    );
    expect(normalizeLanguageCode("fr")).toEqual(
      expect.arrayContaining(["fr", "fra", "fre"]),
    );
    expect(normalizeLanguageCode("zh")).toEqual(
      expect.arrayContaining(["zh", "zho", "chi"]),
    );
    expect(normalizeLanguageCode("nl")).toEqual(
      expect.arrayContaining(["nl", "nld", "dut"]),
    );
    expect(normalizeLanguageCode("fa")).toEqual(
      expect.arrayContaining(["fa", "fas", "per"]),
    );
  });

  it("is case-insensitive and trims whitespace", () => {
    expect(normalizeLanguageCode("  EN ")).toEqual(
      normalizeLanguageCode("en"),
    );
    expect(normalizeLanguageCode("GER")).toEqual(
      normalizeLanguageCode("deu"),
    );
  });

  it("returns the normalized code for unknown languages", () => {
    expect(normalizeLanguageCode("xyz")).toEqual(["xyz"]);
    expect(normalizeLanguageCode("")).toEqual([]);
  });

  it("handles region subtags by falling back to the base language", () => {
    expect(normalizeLanguageCode("pt-BR")).toEqual(
      expect.arrayContaining(["pt", "por"]),
    );
    expect(normalizeLanguageCode("en_US")).toEqual(
      expect.arrayContaining(["en", "eng"]),
    );
  });
});

describe("matchesLanguage", () => {
  it("matches ISO 639-1 filters against ISO 639-2/3 book languages", () => {
    expect(matchesLanguage(["eng", "deu"], "en")).toBe(true);
    expect(matchesLanguage(["fra"], "fr")).toBe(true);
    expect(matchesLanguage(["zho"], "zh")).toBe(true);
    expect(matchesLanguage(["jpn"], "ja")).toBe(true);
    expect(matchesLanguage(["spa"], "es")).toBe(true);
    expect(matchesLanguage(["rus"], "ru")).toBe(true);
    expect(matchesLanguage(["ara"], "ar")).toBe(true);
    expect(matchesLanguage(["por"], "pt")).toBe(true);
  });

  it("matches ISO 639-1 filters against ISO 639-2/3 and vice versa", () => {
    expect(matchesLanguage(["eng"], "eng")).toBe(true);
    expect(matchesLanguage(["en"], "eng")).toBe(true);
    expect(matchesLanguage(["eng"], "en")).toBe(true);
    expect(matchesLanguage(["deu"], "de")).toBe(true);
    expect(matchesLanguage(["de"], "deu")).toBe(true);
  });

  it("matches bibliographic aliases", () => {
    expect(matchesLanguage(["deu"], "ger")).toBe(true);
    expect(matchesLanguage(["ger"], "de")).toBe(true);
    expect(matchesLanguage(["fra"], "fre")).toBe(true);
    expect(matchesLanguage(["zho"], "chi")).toBe(true);
    expect(matchesLanguage(["nld"], "dut")).toBe(true);
    expect(matchesLanguage(["ces"], "cze")).toBe(true);
    expect(matchesLanguage(["ell"], "gre")).toBe(true);
    expect(matchesLanguage(["fas"], "per")).toBe(true);
    expect(matchesLanguage(["ron"], "rum")).toBe(true);
  });

  it("treats Norwegian variants as equivalent", () => {
    expect(matchesLanguage(["nob"], "no")).toBe(true);
    expect(matchesLanguage(["nno"], "nb")).toBe(true);
    expect(matchesLanguage(["nor"], "nn")).toBe(true);
    expect(matchesLanguage(["no"], "nob")).toBe(true);
  });

  it("does not match unrelated languages", () => {
    expect(matchesLanguage(["deu"], "en")).toBe(false);
    expect(matchesLanguage(["eng"], "fr")).toBe(false);
    expect(matchesLanguage(["jpn"], "zh")).toBe(false);
    expect(matchesLanguage(["deu"], "fr")).toBe(false);
  });

  it("supports multi-language books", () => {
    expect(matchesLanguage(["eng", "fra", "deu"], "fr")).toBe(true);
    expect(matchesLanguage(["eng", "deu"], "de")).toBe(true);
    expect(matchesLanguage(["eng", "deu"], "es")).toBe(false);
    expect(matchesLanguage([], "en")).toBe(false);
    expect(matchesLanguage(["mul"], "en")).toBe(false);
  });

  it("handles case and whitespace in filter and book codes", () => {
    expect(matchesLanguage(["ENG"], "en")).toBe(true);
    expect(matchesLanguage(["deu"], " EN ")).toBe(false);
    expect(matchesLanguage(["deu"], " DE ")).toBe(true);
    expect(matchesLanguage(["deu"], "")).toBe(false);
  });
});

describe("BUILTIN_SHELVES", () => {
  it("defines the expected built-in shelf names and selectors", () => {
    const names = BUILTIN_SHELVES.map((shelf) => shelf.name);
    expect(names).toEqual([
      "encyclopedia",
      "reference",
      "qa",
      "tech",
      "books",
      "science",
      "diy",
      "travel",
    ]);

    const encyclopedia = BUILTIN_SHELVES.find(
      (shelf) => shelf.name === "encyclopedia",
    );
    expect(encyclopedia?.categories).toEqual(["wikipedia", "vikidia"]);
    expect(encyclopedia?.namePatterns).toEqual(["wikipedia", "vikidia"]);

    const diy = BUILTIN_SHELVES.find((shelf) => shelf.name === "diy");
    expect(diy?.categories).toEqual(["iFixit", "ifixit"]);
    expect(diy?.categories).toContain("ifixit");
  });
});

describe("built-in shelf matching", () => {
  it("encyclopedia matches Wikipedia and Vikidia fixtures", () => {
    const { books } = resolveShelfBooks("encyclopedia", fixtures);
    const ids = books.map((book) => book.id);
    expect(ids).toContain(wikipediaEn.id);
    expect(ids).toContain(wikipediaFr.id);
    expect(ids).toContain(vikidiaFr.id);
    expect(ids).not.toContain(gutenberg.id);
    expect(ids).not.toContain(stackExchange.id);
    expect(ids).not.toContain(wikivoyage.id);
  });

  it("reference matches encyclopedias, dictionaries and wiki projects", () => {
    const { books } = resolveShelfBooks("reference", fixtures);
    const ids = books.map((book) => book.id);
    expect(ids).toContain(wikipediaEn.id);
    expect(ids).toContain(vikidiaFr.id);
    expect(ids).toContain(multilingual.id);
    expect(ids).not.toContain(gutenberg.id);
    expect(ids).not.toContain(phet.id);
  });

  it("qa matches Stack Exchange category and name patterns", () => {
    const { books } = resolveShelfBooks("qa", fixtures);
    const ids = books.map((book) => book.id);
    expect(ids).toContain(stackExchange.id);
    expect(ids).toContain(stackOverflow.id);
    expect(ids).not.toContain(archWiki.id);
    expect(ids).not.toContain(wikipediaEn.id);
  });

  it("tech matches developer and Linux documentation fixtures", () => {
    const { books } = resolveShelfBooks("tech", fixtures);
    const ids = books.map((book) => book.id);
    expect(ids).toContain(stackOverflow.id);
    expect(ids).toContain(archWiki.id);
    expect(ids).not.toContain(wikivoyage.id);
    expect(ids).not.toContain(ifixit.id);
  });

  it("books matches Gutenberg and LibreTexts fixtures", () => {
    const { books } = resolveShelfBooks("books", fixtures);
    const ids = books.map((book) => book.id);
    expect(ids).toContain(gutenberg.id);
    expect(ids).toContain(libreTexts.id);
    expect(ids).not.toContain(wikipediaEn.id);
    expect(ids).not.toContain(wikivoyage.id);
  });

  it("science matches PhET and LibreTexts fixtures", () => {
    const { books } = resolveShelfBooks("science", fixtures);
    const ids = books.map((book) => book.id);
    expect(ids).toContain(phet.id);
    expect(ids).toContain(libreTexts.id);
    expect(ids).not.toContain(wikipediaEn.id);
  });

  it("diy matches iFixit fixtures and is case-insensitive on category", () => {
    const { books } = resolveShelfBooks("diy", fixtures);
    const ids = books.map((book) => book.id);
    expect(ids).toContain(ifixit.id);
    expect(ids).not.toContain(wikipediaEn.id);
    expect(ids).not.toContain(phet.id);

    const upperCaseCategory = makeBook({
      id: "ifixit_upper",
      name: "ifixit_upper",
      category: "IFIXIT",
    });
    expect(
      bookMatchesShelf(
        upperCaseCategory,
        BUILTIN_SHELVES.find((shelf) => shelf.name === "diy")!,
      ),
    ).toBe(true);
  });

  it("travel matches Wikivoyage fixtures", () => {
    const { books } = resolveShelfBooks("travel", fixtures);
    const ids = books.map((book) => book.id);
    expect(ids).toContain(wikivoyage.id);
    expect(ids).not.toContain(wikipediaEn.id);
    expect(ids).not.toContain(gutenberg.id);
  });

  it("resolves shelf names case-insensitively", () => {
    const { shelf, books } = resolveShelfBooks("TRAVEL", fixtures);
    expect(shelf.name).toBe("travel");
    expect(books.map((book) => book.id)).toContain(wikivoyage.id);
  });
});

describe("bookMatchesShelf selector behavior", () => {
  it("matches explicit book IDs and names case-insensitively", () => {
    const shelf: ShelfDefinition = {
      name: "custom-books",
      description: "Explicit books",
      books: ["Wikipedia_EN_all_maxi"],
    };
    expect(bookMatchesShelf(wikipediaEn, shelf)).toBe(true);
    expect(bookMatchesShelf(wikipediaFr, shelf)).toBe(false);

    const byName: ShelfDefinition = {
      name: "by-name",
      description: "Explicit name",
      books: ["GUTENBERG_EN_ALL"],
    };
    expect(bookMatchesShelf(gutenberg, byName)).toBe(true);
  });

  it("matches categories and tags exactly, case-insensitively", () => {
    const categoryShelf: ShelfDefinition = {
      name: "cat",
      description: "Category",
      categories: ["WIKIPEDIA"],
    };
    expect(bookMatchesShelf(wikipediaEn, categoryShelf)).toBe(true);
    expect(bookMatchesShelf(stackExchange, categoryShelf)).toBe(false);

    const tagShelf: ShelfDefinition = {
      name: "tag",
      description: "Tag",
      tags: ["STACK_EXCHANGE"],
    };
    expect(bookMatchesShelf(stackExchange, tagShelf)).toBe(true);
    expect(bookMatchesShelf(wikipediaEn, tagShelf)).toBe(false);

    // Tags are exact, not substring matches.
    const partialTagShelf: ShelfDefinition = {
      name: "partial-tag",
      description: "Partial tag",
      tags: ["stack"],
    };
    expect(bookMatchesShelf(stackExchange, partialTagShelf)).toBe(false);
  });

  it("matches namePatterns as case-insensitive substrings against id, name and title", () => {
    const titleShelf: ShelfDefinition = {
      name: "by-title",
      description: "Title pattern",
      namePatterns: ["REPAIR GUIDES"],
    };
    expect(bookMatchesShelf(ifixit, titleShelf)).toBe(true);

    const idShelf: ShelfDefinition = {
      name: "by-id",
      description: "Id pattern",
      namePatterns: ["wikivoyage"],
    };
    expect(bookMatchesShelf(wikivoyage, idShelf)).toBe(true);
    expect(bookMatchesShelf(gutenberg, idShelf)).toBe(false);
  });

  it("returns true for language-only shelves when no positive selectors are set", () => {
    const shelf: ShelfDefinition = {
      name: "english-only",
      description: "All English books",
      languages: ["en"],
    };
    expect(bookMatchesShelf(wikipediaEn, shelf)).toBe(true);
    expect(bookMatchesShelf(wikipediaFr, shelf)).toBe(false);
  });

  it("treats empty selector arrays as absent", () => {
    const shelf: ShelfDefinition = {
      name: "empty-selectors",
      description: "Empty arrays",
      books: [],
      categories: [],
      tags: [],
      namePatterns: [],
      languages: ["eng"],
    };
    expect(bookMatchesShelf(wikipediaEn, shelf)).toBe(true);
    expect(bookMatchesShelf(wikipediaFr, shelf)).toBe(false);
  });

  it("requires language match even when other selectors match", () => {
    const shelf: ShelfDefinition = {
      name: "french-reference",
      description: "French reference",
      categories: ["wikipedia"],
      languages: ["fr"],
    };
    expect(bookMatchesShelf(wikipediaFr, shelf)).toBe(true);
    expect(bookMatchesShelf(wikipediaEn, shelf)).toBe(false);
    expect(bookMatchesShelf(wikipediaDe, shelf)).toBe(false);
  });

  it("supports ISO 639-2 filters against ISO 639-1 book languages", () => {
    const shelf: ShelfDefinition = {
      name: "german",
      description: "German books",
      languages: ["ger"],
    };
    expect(bookMatchesShelf(wikipediaDe, shelf)).toBe(true);
    expect(bookMatchesShelf(wikipediaEn, shelf)).toBe(false);
  });
});

describe("mergeShelves", () => {
  it("returns built-in shelves marked as not custom", () => {
    const merged = mergeShelves();
    expect(merged).toHaveLength(BUILTIN_SHELVES.length);
    expect(merged.every((shelf) => shelf.custom === false)).toBe(true);
    expect(merged.map((shelf) => shelf.name)).toEqual(
      BUILTIN_SHELVES.map((shelf) => shelf.name),
    );
  });

  it("appends new custom shelves marked as custom", () => {
    const custom: ShelfDefinition = {
      name: "medicine",
      description: "Medical reference",
      namePatterns: ["medical", "mdwiki"],
    };
    const merged = mergeShelves([custom]);
    expect(merged).toHaveLength(BUILTIN_SHELVES.length + 1);
    const added = merged.find((shelf) => shelf.name === "medicine");
    expect(added).toBeDefined();
    expect(added?.custom).toBe(true);
    expect(added?.namePatterns).toEqual(["medical", "mdwiki"]);
  });

  it("overrides a built-in shelf with a case-insensitive name match", () => {
    const custom: ShelfDefinition = {
      name: "Travel",
      description: "Custom travel shelf",
      categories: ["wikivoyage"],
      namePatterns: ["wikivoyage"],
      languages: ["eng"],
    };
    const merged = mergeShelves([custom]);
    expect(merged).toHaveLength(BUILTIN_SHELVES.length);

    const travelShelves = merged.filter(
      (shelf) => shelf.name.toLowerCase() === "travel",
    );
    expect(travelShelves).toHaveLength(1);
    expect(travelShelves[0]?.name).toBe("Travel");
    expect(travelShelves[0]?.description).toBe("Custom travel shelf");
    expect(travelShelves[0]?.custom).toBe(true);
    expect(travelShelves[0]?.languages).toEqual(["eng"]);
  });

  it("resolves custom shelves and overridden built-ins through resolveShelfBooks", () => {
    const customShelves: ShelfDefinition[] = [
      {
        name: "french-wiki",
        description: "French Wikipedia only",
        categories: ["wikipedia"],
        languages: ["fr"],
      },
      {
        name: "travel",
        description: "English travel only",
        categories: ["wikivoyage"],
        languages: ["eng"],
      },
    ];

    const frenchWiki = resolveShelfBooks(
      "french-wiki",
      fixtures,
      customShelves,
    );
    expect(frenchWiki.books.map((book) => book.id)).toEqual([
      wikipediaFr.id,
    ]);

    const travel = resolveShelfBooks("TRAVEL", fixtures, customShelves);
    expect(travel.shelf.custom).toBe(true);
    expect(travel.shelf.description).toBe("English travel only");
    expect(travel.books.map((book) => book.id)).toEqual([wikivoyage.id]);
  });

  it("allows a later custom shelf to replace an earlier custom shelf", () => {
    const merged = mergeShelves([
      { name: "my-shelf", description: "First", categories: ["a"] },
      { name: "MY-SHELF", description: "Second", categories: ["b"] },
    ]);
    const matching = merged.filter((shelf) => shelf.name === "MY-SHELF");
    expect(matching).toHaveLength(1);
    expect(matching[0]?.description).toBe("Second");
    expect(matching[0]?.custom).toBe(true);
  });
});

describe("resolveShelfBooks errors", () => {
  it("throws an error listing available shelf names when the shelf is unknown", () => {
    const customShelves: ShelfDefinition[] = [
      { name: "my-custom", description: "Custom", tags: ["x"] },
    ];

    expect(() =>
      resolveShelfBooks("nonexistent", fixtures, customShelves),
    ).toThrowError(/Unknown shelf "nonexistent"/);

    try {
      resolveShelfBooks("nonexistent", fixtures, customShelves);
      expect.unreachable("Expected resolveShelfBooks to throw");
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("Unknown shelf");
      expect(message).toContain("encyclopedia");
      expect(message).toContain("travel");
      expect(message).toContain("my-custom");
    }
  });
});

describe("listShelves", () => {
  it("returns summaries for all merged shelves with counts and book IDs", () => {
    const summaries = listShelves(fixtures);
    expect(summaries).toHaveLength(BUILTIN_SHELVES.length);
    expect(summaries.every((summary) => summary.custom === false)).toBe(true);

    const travel = summaries.find((summary) => summary.name === "travel");
    expect(travel).toBeDefined();
    expect(travel?.bookCount).toBe(1);
    expect(travel?.bookIds).toEqual([wikivoyage.id]);
    expect(travel?.description).toContain("Travel");

    const books = summaries.find((summary) => summary.name === "books");
    expect(books?.bookCount).toBe(2);
    expect(books?.bookIds).toEqual(
      expect.arrayContaining([gutenberg.id, libreTexts.id]),
    );

    const encyclopedia = summaries.find(
      (summary) => summary.name === "encyclopedia",
    );
    expect(encyclopedia?.bookCount).toBe(4);
    expect(encyclopedia?.bookIds).toEqual(
      expect.arrayContaining([
        wikipediaEn.id,
        wikipediaFr.id,
        wikipediaDe.id,
        vikidiaFr.id,
      ]),
    );
  });

  it("includes custom shelves, reflects overrides and their custom flag", () => {
    const customShelves: ShelfDefinition[] = [
      {
        name: "french-books",
        description: "French language books",
        languages: ["fr"],
      },
      {
        name: "Encyclopedia",
        description: "Overridden encyclopedia",
        books: [wikipediaEn.id],
      },
    ];

    const summaries = listShelves(fixtures, customShelves);
    expect(summaries).toHaveLength(BUILTIN_SHELVES.length + 1);

    const frenchBooks = summaries.find(
      (summary) => summary.name === "french-books",
    );
    expect(frenchBooks).toEqual({
      name: "french-books",
      description: "French language books",
      bookCount: 3,
      bookIds: [wikipediaFr.id, vikidiaFr.id, multilingual.id],
      custom: true,
    });

    const encyclopedia = summaries.find((summary) =>
      summary.name.toLowerCase().includes("encyclopedia"),
    );
    expect(encyclopedia?.name).toBe("Encyclopedia");
    expect(encyclopedia?.custom).toBe(true);
    expect(encyclopedia?.bookCount).toBe(1);
    expect(encyclopedia?.bookIds).toEqual([wikipediaEn.id]);
  });

  it("returns zero counts and empty ID lists when nothing matches", () => {
    const summaries = listShelves([], [{
      name: "empty-custom",
      description: "No books",
      categories: ["wikipedia"],
    }]);
    const empty = summaries.find((summary) => summary.name === "empty-custom");
    expect(empty).toEqual({
      name: "empty-custom",
      description: "No books",
      bookCount: 0,
      bookIds: [],
      custom: true,
    });
  });
});

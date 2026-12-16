import type { KiwixBook, ShelfDefinition, ShelfSummary } from "./types.js";

/**
 * Equivalence groups of ISO 639-1, ISO 639-2/T, ISO 639-2/B (bibliographic)
 * and common ISO 639-3 language codes.
 */
const LANGUAGE_GROUPS: readonly (readonly string[])[] = [
  ["en", "eng"],
  ["de", "deu", "ger"],
  ["fr", "fra", "fre"],
  ["es", "spa"],
  ["zh", "zho", "chi"],
  ["ja", "jpn"],
  ["ru", "rus"],
  ["ar", "ara"],
  ["pt", "por"],
  ["it", "ita"],
  ["nl", "nld", "dut"],
  ["pl", "pol"],
  ["ko", "kor"],
  ["hi", "hin"],
  ["tr", "tur"],
  ["sv", "swe"],
  ["uk", "ukr"],
  ["vi", "vie"],
  ["cs", "ces", "cze"],
  ["el", "ell", "gre"],
  ["he", "heb", "iw"],
  ["id", "ind"],
  ["fi", "fin"],
  ["no", "nb", "nn", "nor", "nob", "nno"],
  ["da", "dan"],
  ["hu", "hun"],
  ["ro", "ron", "rum"],
  ["ca", "cat"],
  ["th", "tha"],
  ["fa", "fas", "per"],
  ["mul", "mul"],
];

const LANGUAGE_ALIASES: ReadonlyMap<string, readonly string[]> = new Map(
  LANGUAGE_GROUPS.flatMap((group) =>
    group.map((code) => [code, group] as const),
  ),
);

/**
 * Normalize a language code into all known equivalent codes for that
 * language (e.g. "de" -> ["de", "deu", "ger"]). Unknown codes are returned
 * as a single lowercased entry.
 */
export function normalizeLanguageCode(code: string): string[] {
  const normalized = code.trim().toLowerCase();
  if (!normalized) {
    return [];
  }

  const direct = LANGUAGE_ALIASES.get(normalized);
  if (direct) {
    return [...direct];
  }

  // Handle region/script variants such as "en-US" or "pt_BR" by falling
  // back to their primary language subtag.
  const base = normalized.split(/[-_]/)[0];
  if (base && base !== normalized) {
    const fromBase = LANGUAGE_ALIASES.get(base);
    if (fromBase) {
      return [...fromBase];
    }
    return [base];
  }

  return [normalized];
}

/**
 * Determine whether any of a book's languages matches the requested filter
 * language, accounting for ISO 639-1/2/3 and bibliographic aliases.
 */
export function matchesLanguage(
  bookLanguages: string[],
  filterLanguage: string,
): boolean {
  const filterCodes = normalizeLanguageCode(filterLanguage);
  if (filterCodes.length === 0) {
    return false;
  }

  const allowed = new Set(filterCodes);
  return bookLanguages.some((bookLanguage) =>
    normalizeLanguageCode(bookLanguage).some((code) => allowed.has(code)),
  );
}

export const BUILTIN_SHELVES: readonly ShelfDefinition[] = [
  {
    name: "encyclopedia",
    description: "Wikipedia and Vikidia encyclopedias",
    categories: ["wikipedia", "vikidia"],
    namePatterns: ["wikipedia", "vikidia"],
  },
  {
    name: "reference",
    description:
      "General reference works: encyclopedias, dictionaries, wikisource, wikiquote, wikibooks and wikiversity",
    categories: [
      "wikipedia",
      "vikidia",
      "wiktionary",
      "wikiquote",
      "wikisource",
      "wikibooks",
      "wikiversity",
    ],
  },
  {
    name: "qa",
    description: "Stack Exchange and Q&A sites",
    categories: ["stack_exchange"],
    namePatterns: [
      "stackexchange",
      "stackoverflow",
      "superuser",
      "serverfault",
      "askubuntu",
      "mathoverflow",
    ],
  },
  {
    name: "tech",
    description: "Programming, computing, Linux and developer documentation",
    namePatterns: [
      "stackoverflow",
      "serverfault",
      "superuser",
      "askubuntu",
      "unix.stackexchange",
      "security.stackexchange",
      "codereview",
      "softwareengineering",
      "dba.stackexchange",
      "devops",
      "mdn",
      "devdocs",
      "archwiki",
      "python",
      "rust",
      "linux",
      "rfc",
    ],
  },
  {
    name: "books",
    description:
      "Books and textbooks: Gutenberg, LibreTexts, Wikibooks and Wikisource",
    categories: ["gutenberg", "wikibooks", "wikisource"],
    namePatterns: [
      "gutenberg",
      "libretexts",
      "opentextbooks",
      "openstax",
      "wikibooks",
      "wikisource",
    ],
  },
  {
    name: "science",
    description: "Science, math, medicine, PhET and LibreTexts",
    categories: ["phet"],
    namePatterns: [
      "phet",
      "libretexts",
      "physics",
      "chemistry",
      "biology",
      "math",
      "astronomy",
      "medical",
      "mdwiki",
      "earthscience",
    ],
  },
  {
    name: "diy",
    description: "Repair, DIY, survival, gardening and cooking",
    categories: ["iFixit", "ifixit"],
    namePatterns: [
      "ifixit",
      "restarters",
      "appropedia",
      "zimgit",
      "diy.stackexchange",
      "gardening",
      "cooking",
      "woodworking",
      "electronics.stackexchange",
    ],
  },
  {
    name: "travel",
    description: "Travel guides",
    categories: ["wikivoyage"],
    namePatterns: ["wikivoyage", "travel.stackexchange"],
  },
];

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Merge built-in shelves with user-defined custom shelves. A custom shelf
 * whose name matches a built-in (or earlier custom) shelf case-insensitively
 * replaces it in place.
 */
export function mergeShelves(
  customShelves?: ShelfDefinition[],
): Array<ShelfDefinition & { custom: boolean }> {
  const merged: Array<ShelfDefinition & { custom: boolean }> =
    BUILTIN_SHELVES.map((shelf) => ({ ...shelf, custom: false }));

  for (const customShelf of customShelves ?? []) {
    const entry: ShelfDefinition & { custom: boolean } = {
      ...customShelf,
      custom: true,
    };
    const index = merged.findIndex((shelf) =>
      sameName(shelf.name, customShelf.name),
    );
    if (index >= 0) {
      merged[index] = entry;
    } else {
      merged.push(entry);
    }
  }

  return merged;
}

function hasItems(values?: string[]): values is string[] {
  return Array.isArray(values) && values.length > 0;
}

/**
 * Test whether a book belongs to a shelf definition.
 */
export function bookMatchesShelf(
  book: KiwixBook,
  shelf: ShelfDefinition,
): boolean {
  // Language constraint applies to all shelves, including language-only ones.
  if (hasItems(shelf.languages)) {
    const bookLanguages = book.languages ?? [];
    if (
      !shelf.languages.some((language) =>
        matchesLanguage(bookLanguages, language),
      )
    ) {
      return false;
    }
  }

  const books = shelf.books;
  const categories = shelf.categories;
  const tags = shelf.tags;
  const namePatterns = shelf.namePatterns;

  const hasBooks = hasItems(books);
  const hasCategories = hasItems(categories);
  const hasTags = hasItems(tags);
  const hasNamePatterns = hasItems(namePatterns);

  // Language-only shelf: matches every book in the allowed language(s).
  if (!hasBooks && !hasCategories && !hasTags && !hasNamePatterns) {
    return true;
  }

  if (hasItems(books)) {
    const wanted = new Set(books.map((value) => value.toLowerCase()));
    if (
      wanted.has(book.id.toLowerCase()) ||
      wanted.has(book.name.toLowerCase())
    ) {
      return true;
    }
  }

  if (hasItems(categories)) {
    const bookCategory = book.category.toLowerCase();
    if (
      categories.some((category) => category.toLowerCase() === bookCategory)
    ) {
      return true;
    }
  }

  if (hasItems(tags)) {
    const wanted = new Set(tags.map((tag) => tag.toLowerCase()));
    if (book.tags.some((tag) => wanted.has(tag.toLowerCase()))) {
      return true;
    }
  }

  if (hasItems(namePatterns)) {
    const haystacks = [book.id, book.name, book.title].map((value) =>
      value.toLowerCase(),
    );
    if (
      namePatterns.some((pattern) => {
        const needle = pattern.toLowerCase();
        return haystacks.some((haystack) => haystack.includes(needle));
      })
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Find a shelf by case-insensitive name and return it along with all matching
 * books from the provided catalog.
 */
export function resolveShelfBooks(
  shelfName: string,
  books: KiwixBook[],
  customShelves?: ShelfDefinition[],
): { shelf: ShelfDefinition; books: KiwixBook[] } {
  const shelves = mergeShelves(customShelves);
  const shelf = shelves.find((candidate) =>
    sameName(candidate.name, shelfName),
  );

  if (!shelf) {
    const available = shelves.map((candidate) => candidate.name).join(", ");
    throw new Error(
      `Unknown shelf "${shelfName}". Available shelves: ${available}`,
    );
  }

  return {
    shelf,
    books: books.filter((book) => bookMatchesShelf(book, shelf)),
  };
}

/**
 * Summarize all merged shelves with book counts and IDs computed from the
 * provided catalog.
 */
export function listShelves(
  books: KiwixBook[],
  customShelves?: ShelfDefinition[],
): ShelfSummary[] {
  return mergeShelves(customShelves).map((shelf) => {
    const matching = books.filter((book) => bookMatchesShelf(book, shelf));
    return {
      name: shelf.name,
      description: shelf.description,
      bookCount: matching.length,
      bookIds: matching.map((book) => book.id),
      custom: shelf.custom,
    };
  });
}

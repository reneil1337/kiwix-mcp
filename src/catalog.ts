import * as cheerio from "cheerio";
import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";
import {
  listShelves,
  matchesLanguage,
  resolveShelfBooks,
} from "./shelves.js";
import type {
  BookFilterOptions,
  BookSearchCapability,
  BooksResult,
  FetchFn,
  KiwixBook,
  ShelfDefinition,
} from "./types.js";
import { decodeHtmlEntities, extractBookAndPathFromHref } from "./uri.js";

const DEFAULT_TTL_MS = 300_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGES = 100;

function directChildrenText(
  $: CheerioAPI,
  entry: Cheerio<AnyNode>,
  tag: string,
): string {
  return entry.children(tag).first().text().trim();
}

function parseCount(value: string): number {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return 0;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeLanguages(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of raw.split(/[,;\s]+/)) {
    const code = token.trim().toLowerCase();
    if (code.length > 0 && !seen.has(code)) {
      seen.add(code);
      result.push(code);
    }
  }
  return result;
}

function parseTags(raw: string): string[] {
  return raw
    .split(";")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

export function parseCatalogXml(xml: string): {
  books: KiwixBook[];
  totalResults?: number;
} {
  const $ = cheerio.load(xml, { xmlMode: true });

  let totalResults: number | undefined;
  const totalResultsText = $("totalResults").first().text().trim();
  if (/^\d+$/.test(totalResultsText)) {
    const parsed = Number.parseInt(totalResultsText, 10);
    if (Number.isFinite(parsed)) {
      totalResults = parsed;
    }
  }

  const books: KiwixBook[] = [];

  $("entry").each((_index, entryNode) => {
    const entry = $(entryNode);

    let contentBookId = "";
    entry.find('link[type="text/html"]').each((_linkIndex, linkNode) => {
      if (contentBookId.length > 0) {
        return;
      }
      const href = $(linkNode).attr("href");
      if (!href) {
        return;
      }
      const extracted = extractBookAndPathFromHref(href);
      if (extracted && extracted.book.length > 0) {
        contentBookId = extracted.book;
      }
    });

    const rawName = decodeHtmlEntities(
      entry.children("name").first().text(),
    ).trim();

    const id = contentBookId || rawName;
    if (id.length === 0) {
      return;
    }

    const rawUuid = directChildrenText($, entry, "id");
    const uuid = rawUuid.replace(/^urn:uuid:/i, "").trim();

    const name = rawName || id;
    const title = directChildrenText($, entry, "title") || name;
    const description = directChildrenText($, entry, "summary");
    const language = directChildrenText($, entry, "language");
    const languages = normalizeLanguages(language);
    const tags = parseTags(directChildrenText($, entry, "tags"));

    let category = directChildrenText($, entry, "category");
    if (category.length === 0) {
      for (const tag of tags) {
        if (tag.toLowerCase().startsWith("_category:")) {
          category = tag.slice("_category:".length).trim();
          if (category.length > 0) {
            break;
          }
        }
      }
    }

    const flavour = directChildrenText($, entry, "flavour");
    const hasFtIndexTag = tags.some(
      (tag) => tag.toLowerCase() === "_ftindex:yes",
    );

    const articleCount = parseCount(
      directChildrenText($, entry, "articleCount"),
    );
    const mediaCount = parseCount(directChildrenText($, entry, "mediaCount"));

    const updated = directChildrenText($, entry, "updated");
    const author = entry
      .children("author")
      .first()
      .children("name")
      .first()
      .text()
      .trim();
    const publisher = entry
      .children("publisher")
      .first()
      .children("name")
      .first()
      .text()
      .trim();

    const book: KiwixBook = {
      id,
      name,
      title,
      description,
      language,
      languages,
      category,
      flavour,
      tags,
      hasFtIndexTag,
      articleCount,
      mediaCount,
    };

    if (uuid.length > 0) {
      book.uuid = uuid;
    }
    if (updated.length > 0) {
      book.updated = updated;
    }
    if (author.length > 0) {
      book.author = author;
    }
    if (publisher.length > 0) {
      book.publisher = publisher;
    }

    books.push(book);
  });

  const result: { books: KiwixBook[]; totalResults?: number } = { books };
  if (totalResults !== undefined) {
    result.totalResults = totalResults;
  }
  return result;
}

export interface CatalogCacheOptions {
  baseUrl: string;
  ttlMs?: number;
  customShelves?: ShelfDefinition[];
  fetchFn?: FetchFn;
  timeoutMs?: number;
}

interface CacheEntry {
  books: KiwixBook[];
  fetchedAt: number;
}

export class CatalogCache {
  private readonly baseUrl: string;
  private readonly ttlMs: number;
  private readonly customShelves?: ShelfDefinition[];
  private readonly fetchFn: FetchFn;
  private readonly timeoutMs: number;

  private cache: CacheEntry | null = null;
  private inFlight: Promise<CacheEntry> | null = null;
  private readonly capabilities = new Map<string, BookSearchCapability>();

  constructor(options: CatalogCacheOptions) {
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, "");
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.customShelves = options.customShelves;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private async fetchXml(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(url, {
        signal: controller.signal,
        headers: {
          Accept: "application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
        },
      });
      if (!response.ok) {
        const statusText = response.statusText ? ` ${response.statusText}` : "";
        throw new Error(
          `Failed to fetch catalog from ${url}: HTTP ${response.status}${statusText}`,
        );
      }
      return await response.text();
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === "AbortError" || controller.signal.aborted)
      ) {
        throw new Error(
          `Catalog request timed out after ${this.timeoutMs}ms: ${url}`,
        );
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async loadCatalog(): Promise<KiwixBook[]> {
    const initialUrl = `${this.baseUrl}/catalog/v2/entries?count=-1`;
    const initialXml = await this.fetchXml(initialUrl);
    const initial = parseCatalogXml(initialXml);

    const byId = new Map<string, KiwixBook>();
    for (const book of initial.books) {
      if (!byId.has(book.id)) {
        byId.set(book.id, book);
      }
    }

    const totalResults = initial.totalResults;
    if (
      totalResults !== undefined &&
      initial.books.length > 0 &&
      totalResults > byId.size
    ) {
      const pageSize = initial.books.length;
      let offset = initial.books.length;
      let pages = 1;

      while (byId.size < totalResults && offset < totalResults && pages < MAX_PAGES) {
        const pageUrl = `${this.baseUrl}/catalog/v2/entries?start=${offset}&count=${pageSize}`;
        const pageXml = await this.fetchXml(pageUrl);
        const page = parseCatalogXml(pageXml);
        pages += 1;

        if (page.books.length === 0) {
          break;
        }

        let added = 0;
        for (const book of page.books) {
          if (!byId.has(book.id)) {
            byId.set(book.id, book);
            added += 1;
          }
        }

        offset += page.books.length;
        if (added === 0) {
          break;
        }
      }
    }

    return Array.from(byId.values());
  }

  private applyCapabilities(books: KiwixBook[]): KiwixBook[] {
    return books.map((book) => {
      const capability = this.capabilities.get(book.id);
      if (capability !== undefined) {
        return { ...book, searchCapability: capability };
      }
      return { ...book };
    });
  }

  private async refresh(): Promise<CacheEntry> {
    if (this.inFlight) {
      return this.inFlight;
    }

    const promise = this.loadCatalog()
      .then((books) => {
        const entry: CacheEntry = {
          books: this.applyCapabilities(books),
          fetchedAt: Date.now(),
        };
        this.cache = entry;
        return entry;
      })
      .finally(() => {
        if (this.inFlight === promise) {
          this.inFlight = null;
        }
      });

    this.inFlight = promise;
    return promise;
  }

  async getBooks(options?: {
    forceRefresh?: boolean;
  }): Promise<{ books: KiwixBook[]; cachedAt: string }> {
    const forceRefresh = options?.forceRefresh === true;
    let entry: CacheEntry;

    if (
      !forceRefresh &&
      this.cache !== null &&
      Date.now() - this.cache.fetchedAt < this.ttlMs
    ) {
      entry = this.cache;
    } else if (this.inFlight) {
      entry = await this.inFlight;
    } else {
      entry = await this.refresh();
    }

    return {
      books: this.applyCapabilities(entry.books),
      cachedAt: new Date(entry.fetchedAt).toISOString(),
    };
  }

  recordSearchCapability(
    bookId: string,
    capability: BookSearchCapability,
  ): void {
    this.capabilities.set(bookId, capability);
    if (this.cache !== null) {
      this.cache = {
        fetchedAt: this.cache.fetchedAt,
        books: this.cache.books.map((book) =>
          book.id === bookId ? { ...book, searchCapability: capability } : book,
        ),
      };
    }
  }

  getSearchCapability(bookId: string): BookSearchCapability {
    return this.capabilities.get(bookId) ?? "unknown";
  }

  async getBook(
    idOrName: string,
    options?: { forceRefresh?: boolean },
  ): Promise<KiwixBook | undefined> {
    const needle = idOrName.trim();
    if (needle.length === 0) {
      return undefined;
    }

    const { books } = await this.getBooks(options);
    const lowerNeedle = needle.toLowerCase();

    return (
      books.find((book) => book.id === needle) ??
      books.find((book) => book.id.toLowerCase() === lowerNeedle) ??
      books.find((book) => book.name === needle) ??
      books.find((book) => book.name.toLowerCase() === lowerNeedle)
    );
  }

  async listBooks(
    filter?: BookFilterOptions & {
      forceRefresh?: boolean;
      includeShelves?: boolean;
    },
  ): Promise<BooksResult> {
    const options = filter ?? {};
    const { books: allBooks, cachedAt } = await this.getBooks({
      forceRefresh: options.forceRefresh,
    });

    let filtered = allBooks;

    if (options.books && options.books.length > 0) {
      const wanted = new Set(
        options.books.map((entry) => entry.trim().toLowerCase()),
      );
      filtered = filtered.filter(
        (book) =>
          wanted.has(book.id.toLowerCase()) ||
          wanted.has(book.name.toLowerCase()),
      );
    }

    if (options.shelf !== undefined && options.shelf.trim().length > 0) {
      const resolved = resolveShelfBooks(
        options.shelf,
        filtered,
        this.customShelves,
      );
      filtered = resolved.books;
    }

    if (options.language !== undefined && options.language.trim().length > 0) {
      const language = options.language.trim();
      filtered = filtered.filter((book) =>
        matchesLanguage(book.languages, language),
      );
    }

    if (options.category !== undefined && options.category.trim().length > 0) {
      const category = options.category.trim().toLowerCase();
      filtered = filtered.filter(
        (book) => book.category.toLowerCase() === category,
      );
    }

    if (options.tag !== undefined && options.tag.trim().length > 0) {
      const tag = options.tag.trim().toLowerCase();
      filtered = filtered.filter((book) =>
        book.tags.some((candidate) => candidate.toLowerCase() === tag),
      );
    }

    if (options.query !== undefined && options.query.trim().length > 0) {
      const query = options.query.trim().toLowerCase();
      filtered = filtered.filter((book) => {
        const haystacks = [
          book.id,
          book.name,
          book.title,
          book.description,
          book.category,
          ...book.tags,
        ];
        return haystacks.some((value) => value.toLowerCase().includes(query));
      });
    }

    const total = filtered.length;
    const rawOffset = options.offset ?? 0;
    const rawLimit = options.limit ?? DEFAULT_PAGE_LIMIT;
    const offset = Number.isFinite(rawOffset)
      ? Math.max(0, Math.floor(rawOffset))
      : 0;
    const limit = Number.isFinite(rawLimit)
      ? Math.max(0, Math.floor(rawLimit))
      : DEFAULT_PAGE_LIMIT;

    const result: BooksResult = {
      total,
      offset,
      limit,
      books: filtered.slice(offset, offset + limit),
      cachedAt,
    };

    if (options.includeShelves === true) {
      result.shelves = listShelves(allBooks, this.customShelves);
    }

    return result;
  }

  clear(): void {
    this.cache = null;
  }
}

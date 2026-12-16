import { load, type CheerioAPI } from "cheerio";
import type { ParsedSearchPage, SearchHit } from "./types.js";
import {
  decodeHtmlEntities,
  extractBookAndPathFromHref,
  formatKiwixUri,
  resolveArticleTarget,
} from "./uri.js";

export interface ClassifiedSearchError {
  status: "no_index" | "multilang_unsupported" | "not_found" | "error";
  message: string;
}

const NUMBER_WITH_SEPARATORS_RE =
  /^\d+(?:[.,\s\u00a0\u202f\u2009]\d+)*$/;

/**
 * Parses localized integer strings that may use comma, period, regular space,
 * or non-breaking/thin spaces as thousands separators.
 */
export function parseIntegerWithSeparators(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !NUMBER_WITH_SEPARATORS_RE.test(trimmed)) {
    return undefined;
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 0) {
    return undefined;
  }
  const value = Number.parseInt(digits, 10);
  return Number.isSafeInteger(value) ? value : undefined;
}

function normalizeWhitespace(raw: string): string {
  return raw
    .replace(/\u00a0/g, " ")
    .replace(/\u202f/g, " ")
    .replace(/\u2009/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanSnippet(raw: string): string {
  return normalizeWhitespace(decodeHtmlEntities(raw)).replace(/\.{4,}/g, "...");
}

function cleanSearchTitle(raw: string): string {
  const decoded = decodeHtmlEntities(raw);
  const strippedTags = decoded.replace(/<\/?[a-zA-Z][^>]*>/g, " ");
  return normalizeWhitespace(strippedTags);
}

function resolveHitTarget(
  href: string,
  fallbackBookId?: string,
): { book: string; path: string } | null {
  const direct = extractBookAndPathFromHref(href);
  if (direct !== null) {
    return { book: direct.book, path: direct.path };
  }

  if (fallbackBookId === undefined || fallbackBookId.trim().length === 0) {
    return null;
  }

  const trimmed = href.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/content/") ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  ) {
    return null;
  }

  let rawPath = trimmed;
  const hashIndex = rawPath.indexOf("#");
  if (hashIndex >= 0) {
    rawPath = rawPath.slice(0, hashIndex);
  }
  const queryIndex = rawPath.indexOf("?");
  if (queryIndex >= 0) {
    rawPath = rawPath.slice(0, queryIndex);
  }
  rawPath = rawPath.replace(/^\/+/, "");
  if (rawPath.length === 0) {
    return null;
  }

  try {
    const target = resolveArticleTarget({
      book: fallbackBookId.trim(),
      path: rawPath,
    });
    return { book: target.book, path: target.path };
  } catch {
    return null;
  }
}

interface HeaderInfo {
  totalResults?: number;
  rangeStart?: number;
  rangeEnd?: number;
}

function parseHeader($: CheerioAPI): HeaderInfo {
  const header = $(".header").first();
  if (header.length === 0) {
    return {};
  }

  const headerText = normalizeWhitespace(header.text());
  if (/no\s+results/i.test(headerText)) {
    return { totalResults: 0 };
  }

  let rangeStart: number | undefined;
  let rangeEnd: number | undefined;
  let totalResults: number | undefined;

  const boldTexts = header
    .find("b")
    .map((_index, element) => normalizeWhitespace($(element).text()))
    .get();

  for (const text of boldTexts) {
    if (rangeStart === undefined) {
      const rangeMatch = text.match(
        /^([\d.,\s\u00a0\u202f\u2009]+?)\s*[-–—]\s*([\d.,\s\u00a0\u202f\u2009]+)$/,
      );
      if (rangeMatch?.[1] !== undefined && rangeMatch[2] !== undefined) {
        const parsedStart = parseIntegerWithSeparators(rangeMatch[1]);
        const parsedEnd = parseIntegerWithSeparators(rangeMatch[2]);
        if (parsedStart !== undefined && parsedEnd !== undefined) {
          rangeStart = parsedStart;
          rangeEnd = parsedEnd;
          continue;
        }
      }
    }
    if (totalResults === undefined) {
      const parsed = parseIntegerWithSeparators(text);
      if (parsed !== undefined) {
        totalResults = parsed;
      }
    }
  }

  if (rangeStart === undefined || totalResults === undefined) {
    const match = headerText.match(
      /(?:results?\s+)?([\d.,]+(?:\s\d{3})*)\s*[-–—]\s*([\d.,]+(?:\s\d{3})*)\s+of\s+([\d.,]+(?:\s\d{3})*)(?=\s+for\b|\s*$|\s*["“])/i,
    );
    if (match !== null) {
      const parsedStart = match[1] !== undefined
        ? parseIntegerWithSeparators(match[1])
        : undefined;
      const parsedEnd = match[2] !== undefined
        ? parseIntegerWithSeparators(match[2])
        : undefined;
      const parsedTotal = match[3] !== undefined
        ? parseIntegerWithSeparators(match[3])
        : undefined;
      if (rangeStart === undefined && parsedStart !== undefined && parsedEnd !== undefined) {
        rangeStart = parsedStart;
        rangeEnd = parsedEnd;
      }
      if (totalResults === undefined && parsedTotal !== undefined) {
        totalResults = parsedTotal;
      }
    }
  }

  const info: HeaderInfo = {};
  if (totalResults !== undefined) {
    info.totalResults = totalResults;
  }
  if (rangeStart !== undefined && rangeEnd !== undefined) {
    info.rangeStart = rangeStart;
    info.rangeEnd = rangeEnd;
  }
  return info;
}

/**
 * Parses a kiwix-serve /search HTML page into structured search hits.
 */
export function parseSearchHtml(
  html: string,
  fallbackBookId?: string,
): ParsedSearchPage {
  const $ = load(html);
  const headerInfo = parseHeader($);

  const nestedItems = $(".results ul > li");
  const listItems = nestedItems.length > 0 ? nestedItems : $(".results li");

  const hits: SearchHit[] = [];

  listItems.each((_index, element) => {
    const item = $(element);
    const link = item.find("a[href]").first();
    if (link.length === 0) {
      return;
    }
    const href = link.attr("href");
    if (href === undefined || href.trim().length === 0) {
      return;
    }

    const target = resolveHitTarget(href, fallbackBookId);
    if (target === null) {
      return;
    }

    let uri: string;
    try {
      uri = formatKiwixUri(target.book, target.path);
    } catch {
      return;
    }

    const linkTitle = cleanSearchTitle(link.text());
    let title = linkTitle;
    if (title.length === 0) {
      const segments = target.path.split("/").filter((segment) => segment.length > 0);
      const lastSegment = segments.length > 0 ? segments[segments.length - 1] : undefined;
      title = lastSegment ?? (target.path.length > 0 ? target.path : target.book);
    }

    const cite = item.find("cite").first();
    const snippet = cleanSnippet(cite.length > 0 ? cite.text() : "");

    let bookTitle: string | undefined;
    const bookTitleElement = item.find(".book-title").first();
    if (bookTitleElement.length > 0) {
      const cleanedBookTitle = cleanSearchTitle(bookTitleElement.text())
        .replace(/^from(?:\s+|$)/i, "")
        .trim();
      if (cleanedBookTitle.length > 0) {
        bookTitle = cleanedBookTitle;
      }
    }

    let wordCount: number | undefined;
    const informations = item.find(".informations").first();
    if (informations.length > 0) {
      const infoText = normalizeWhitespace(informations.text());
      const wordMatch = infoText.match(/([\d,.\s]+)\s*words?/i);
      if (wordMatch?.[1] !== undefined) {
        wordCount = parseIntegerWithSeparators(wordMatch[1]);
      }
    }

    const hit: SearchHit = {
      book: target.book,
      path: target.path,
      title,
      snippet,
      uri,
      rankInBook: hits.length + 1,
    };
    if (bookTitle !== undefined) {
      hit.bookTitle = bookTitle;
    }
    if (wordCount !== undefined) {
      hit.wordCount = wordCount;
    }
    hits.push(hit);
  });

  const totalResults = headerInfo.totalResults ?? hits.length;
  const result: ParsedSearchPage = {
    hits,
    totalResults,
  };
  if (headerInfo.rangeStart !== undefined && headerInfo.rangeEnd !== undefined) {
    result.rangeStart = headerInfo.rangeStart;
    result.rangeEnd = headerInfo.rangeEnd;
  }
  return result;
}

function extractReadableErrorMessage(bodyText: string): string {
  if (bodyText.trim().length === 0) {
    return "";
  }

  const $ = load(bodyText);
  $("script, style").remove();

  const parts: string[] = [];
  $("h1, p").each((_index, element) => {
    const text = normalizeWhitespace($(element).text());
    if (text.length > 0 && !parts.includes(text)) {
      parts.push(text);
    }
  });
  if (parts.length > 0) {
    return parts.join(" ");
  }

  return normalizeWhitespace($("body").text());
}

/**
 * Classifies a non-successful kiwix-serve /search response into a stable
 * status together with a readable message.
 */
export function classifySearchError(
  httpStatus: number,
  bodyText: string,
): ClassifiedSearchError {
  const message = extractReadableErrorMessage(bodyText);
  const readable = message.length > 0 ? message : normalizeWhitespace(bodyText);

  if (
    /fulltext search engine is not available|no fulltext|full-?text.*not available/i.test(
      readable,
    )
  ) {
    return {
      status: "no_index",
      message:
        message.length > 0
          ? message
          : `HTTP ${httpStatus}: fulltext search engine is not available`,
    };
  }

  if (/no such book/i.test(readable)) {
    return {
      status: "not_found",
      message: message.length > 0 ? message : `HTTP ${httpStatus}: no such book`,
    };
  }

  if (/different languages would participate/i.test(readable)) {
    return {
      status: "multilang_unsupported",
      message:
        message.length > 0
          ? message
          : `HTTP ${httpStatus}: books in multiple languages are not supported`,
    };
  }

  if (httpStatus === 404) {
    return {
      status: "no_index",
      message:
        message.length > 0
          ? `${message} (HTTP ${httpStatus}: book has no fulltext search index)`
          : `HTTP ${httpStatus}: book has no fulltext search index`,
    };
  }

  return {
    status: "error",
    message: message.length > 0 ? message : `HTTP ${httpStatus}`,
  };
}

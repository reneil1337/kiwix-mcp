import type {
  FetchFn,
  SuggestItem,
  SuggestOptions,
  SuggestResult,
} from "./types.js";
import {
  decodeHtmlEntities,
  formatKiwixUri,
  normalizeArticlePath,
} from "./uri.js";

export class SuggestError extends Error {
  statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = "SuggestError";
    if (statusCode !== undefined) {
      this.statusCode = statusCode;
    }
  }
}

const HTML_TAG_RE = /<[^>]*>/g;

function stripHtmlTags(input: string): string {
  return input.replace(HTML_TAG_RE, "");
}

function toCleanLabel(rawLabel: string): string {
  // kiwix-serve entity-encodes the whole label, including markup such as
  // `&lt;b&gt;...&lt;/b&gt;`, so decode first and then strip tags.
  return stripHtmlTags(decodeHtmlEntities(rawLabel)).trim();
}

function clampSuggestLimit(limit: number): number {
  if (Number.isNaN(limit)) return 0;
  if (!Number.isFinite(limit)) return limit > 0 ? Number.MAX_SAFE_INTEGER : 0;
  return Math.max(0, Math.floor(limit));
}

export function parseSuggestPayload(
  book: string,
  term: string,
  raw: unknown,
  limit: number,
): SuggestResult {
  if (!Array.isArray(raw)) {
    throw new SuggestError("kiwix-serve /suggest returned a non-array payload");
  }

  let hasFullTextFallback = false;
  const suggestions: SuggestItem[] = [];
  const seenUris = new Set<string>();

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;

    if (record.kind === "pattern") {
      hasFullTextFallback = true;
      continue;
    }

    const rawPath = record.path;
    if (typeof rawPath !== "string" || rawPath.length === 0) continue;

    const decodedPath = decodeHtmlEntities(rawPath);
    let cleanPath: string;
    try {
      cleanPath = normalizeArticlePath(decodedPath);
    } catch {
      // Skip malformed paths (e.g. paths that escape the book root).
      continue;
    }

    let uri: string;
    try {
      uri = formatKiwixUri(book, cleanPath);
    } catch {
      continue;
    }

    if (seenUris.has(uri)) continue;
    seenUris.add(uri);

    const cleanLabel =
      typeof record.label === "string" && record.label.length > 0
        ? toCleanLabel(record.label)
        : "";

    const decodedValue =
      typeof record.value === "string"
        ? decodeHtmlEntities(record.value).trim()
        : "";

    const title =
      decodedValue.length > 0
        ? decodedValue
        : cleanLabel.length > 0
          ? cleanLabel
          : decodedPath.trim();

    const suggestion: SuggestItem = {
      title,
      path: cleanPath,
      uri,
    };
    if (cleanLabel.length > 0) {
      suggestion.label = cleanLabel;
    }
    suggestions.push(suggestion);
  }

  const effectiveLimit = clampSuggestLimit(limit);

  return {
    book,
    term,
    suggestions: suggestions.slice(0, effectiveLimit),
    hasFullTextFallback,
  };
}

function describeFetchError(error: unknown): string {
  if (error && typeof error === "object") {
    const record = error as { name?: unknown; message?: unknown };
    if (record.name === "TimeoutError" || record.name === "AbortError") {
      return "request timed out";
    }
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.trim();
    }
    if (typeof record.name === "string" && record.name.trim()) {
      return record.name.trim();
    }
  }
  if (typeof error === "string" && error.trim()) return error.trim();
  return "request failed";
}

export async function suggestTitles(
  baseUrl: string,
  options: SuggestOptions,
  deps?: { fetchFn?: FetchFn; timeoutMs?: number },
): Promise<SuggestResult> {
  const book = typeof options.book === "string" ? options.book.trim() : "";
  if (book.length === 0) {
    throw new SuggestError("Suggest requires a non-empty book id");
  }

  const term = typeof options.term === "string" ? options.term.trim() : "";
  if (term.length === 0) {
    throw new SuggestError("Suggest requires a non-empty search term");
  }

  const cleanBase = typeof baseUrl === "string" ? baseUrl.trim().replace(/\/+$/, "") : "";
  if (cleanBase.length === 0) {
    throw new SuggestError("Suggest requires a non-empty Kiwix base URL");
  }

  const rawLimit = options.limit;
  const requestedLimit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? Math.floor(rawLimit)
      : 10;
  const limit = Math.max(1, Math.min(requestedLimit, 100));

  const url = `${cleanBase}/suggest?content=${encodeURIComponent(book)}&term=${encodeURIComponent(term)}&count=${limit + 2}`;
  const fetchFn = deps?.fetchFn ?? fetch;
  const timeoutMs = deps?.timeoutMs ?? 8000;

  let response: Response;
  try {
    response = await fetchFn(url, {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new SuggestError(`Suggest request failed: ${describeFetchError(error)}`);
  }

  if (response.status === 404) {
    throw new SuggestError(`Book not found: ${book}`, 404);
  }

  if (!response.ok) {
    const statusText = response.statusText ? ` ${response.statusText}` : "";
    throw new SuggestError(
      `Kiwix suggest HTTP ${response.status}${statusText}`,
      response.status,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new SuggestError(
      "kiwix-serve /suggest returned a non-JSON response",
    );
  }

  return parseSuggestPayload(book, term, payload, limit);
}

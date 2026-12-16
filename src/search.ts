import type { CatalogCache } from "./catalog.js";
import { demoteListingHits, mergeAndRankHits } from "./ranking.js";
import { rerankHits } from "./rerank.js";
import { classifySearchError, parseSearchHtml } from "./search-parser.js";
import type {
  FetchFn,
  KiwixBook,
  KiwixConfig,
  SearchHit,
  SearchMetadata,
  SearchOptions,
  SearchRankingMetadata,
  SearchResult,
} from "./types.js";

export class SearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchError";
  }
}

export interface SearchDeps {
  config: Pick<
    KiwixConfig,
    | "baseUrl"
    | "searchDeadlineMs"
    | "perBookTimeoutMs"
    | "searchConcurrency"
    | "rerank"
  >;
  catalog: CatalogCache;
  fetchFn?: FetchFn;
}

function pushUnique(list: string[], value: string): void {
  if (!list.includes(value)) {
    list.push(value);
  }
}

function isAbortOrTimeout(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function describeError(error: unknown): string {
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
  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }
  return "request failed";
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) {
    return signal.reason;
  }
  return new DOMException("The operation was aborted", "AbortError");
}

/**
 * Resolves/rejects with `promise`, but also rejects as soon as `signal` aborts.
 * This guarantees per-book timeouts even when a custom fetch implementation
 * ignores AbortSignal.
 */
function awaitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(abortReason(signal));
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(abortReason(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export async function searchLibrary(
  options: SearchOptions,
  deps: SearchDeps,
): Promise<SearchResult> {
  const query =
    typeof options.query === "string" ? options.query.trim() : "";
  if (query.length === 0) {
    throw new SearchError("Search requires a non-empty query");
  }

  const rawLimit = options.limit;
  const requestedLimit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? Math.floor(rawLimit)
      : 10;
  const limit = Math.max(1, Math.min(requestedLimit, 100));

  const rawDeadline = options.deadlineMs;
  const requestedDeadline =
    typeof rawDeadline === "number" && Number.isFinite(rawDeadline)
      ? rawDeadline
      : deps.config.searchDeadlineMs;
  const deadlineMs = Math.max(100, requestedDeadline);

  const perBookTimeoutMs = Math.max(
    100,
    Math.min(deps.config.perBookTimeoutMs, deadlineMs),
  );

  const concurrency = Number.isFinite(deps.config.searchConcurrency)
    ? Math.max(1, Math.floor(deps.config.searchConcurrency))
    : 1;

  const cleanBase = deps.config.baseUrl.trim().replace(/\/+$/, "");
  const fetchFn = deps.fetchFn ?? globalThis.fetch;

  const targetBooks: KiwixBook[] = [];
  let probeBooks: KiwixBook[] = [];

  const answeredBooks: string[] = [];
  const hitBooks: string[] = [];
  const timedOutBooks: string[] = [];
  const skippedDueToDeadlineBooks: string[] = [];
  const noIndexBooks: string[] = [];
  const unsupportedBooks: string[] = [];
  const notFoundBooks: string[] = [];
  const errorBooks: Array<{ book: string; error: string }> = [];

  const explicitRequest =
    options.books !== undefined && options.books.length > 0;

  if (explicitRequest) {
    const { books: catalogBooks } = await deps.catalog.getBooks();

    const requestedIdentifiers: string[] = [];
    const seenRequested = new Set<string>();
    for (const rawIdentifier of options.books ?? []) {
      if (typeof rawIdentifier !== "string") continue;
      const identifier = rawIdentifier.trim();
      if (identifier.length === 0) continue;
      const key = identifier.toLowerCase();
      if (seenRequested.has(key)) continue;
      seenRequested.add(key);
      requestedIdentifiers.push(identifier);
    }

    const seenTargets = new Set<string>();
    for (const identifier of requestedIdentifiers) {
      const lower = identifier.toLowerCase();
      const match =
        catalogBooks.find((book) => book.id === identifier) ??
        catalogBooks.find((book) => book.id.toLowerCase() === lower) ??
        catalogBooks.find((book) => book.name.toLowerCase() === lower);

      if (!match) {
        pushUnique(notFoundBooks, identifier);
        continue;
      }

      if (!seenTargets.has(match.id)) {
        seenTargets.add(match.id);
        targetBooks.push(match);
      }
    }

    probeBooks = targetBooks.slice();
  } else {
    const listed = await deps.catalog.listBooks({
      language: options.language,
      category: options.category,
      shelf: options.shelf,
      limit: 10000,
      offset: 0,
    });

    for (const book of listed.books) {
      targetBooks.push(book);
      const capability =
        book.searchCapability ?? deps.catalog.getSearchCapability(book.id);

      if (capability === "no_index") {
        pushUnique(noIndexBooks, book.id);
      } else if (capability === "multilang_unsupported") {
        pushUnique(unsupportedBooks, book.id);
      } else {
        probeBooks.push(book);
      }
    }

    // Probe known-searchable books before unknown ones so a tight deadline
    // favors books we are confident can answer.
    probeBooks.sort((a, b) => {
      const capA =
        a.searchCapability ?? deps.catalog.getSearchCapability(a.id);
      const capB =
        b.searchCapability ?? deps.catalog.getSearchCapability(b.id);
      return (capA === "searchable" ? 0 : 1) - (capB === "searchable" ? 0 : 1);
    });
  }

  const startedAt = Date.now();
  const deadlineAt = startedAt + deadlineMs;
  const deadlineController = new AbortController();
  const deadlineTimer = setTimeout(() => deadlineController.abort(), deadlineMs);

  const pageLength =
    targetBooks.length === 1
      ? Math.max(limit, 15)
      : Math.min(Math.max(limit, 5), 15);

  const perBookHitLists: SearchHit[][] = [];

  const recordFetchFailure = (book: KiwixBook, error: unknown): void => {
    if (deadlineController.signal.aborted || isAbortOrTimeout(error)) {
      pushUnique(timedOutBooks, book.id);
      return;
    }
    errorBooks.push({ book: book.id, error: describeError(error) });
  };

  const recordNonOkResponse = (
    book: KiwixBook,
    status: number,
    body: string,
  ): void => {
    const classified = classifySearchError(status, body);
    if (classified.status === "no_index") {
      deps.catalog.recordSearchCapability(book.id, "no_index");
      pushUnique(noIndexBooks, book.id);
    } else if (classified.status === "multilang_unsupported") {
      deps.catalog.recordSearchCapability(book.id, "multilang_unsupported");
      pushUnique(unsupportedBooks, book.id);
    } else if (classified.status === "not_found") {
      pushUnique(notFoundBooks, book.id);
    } else {
      errorBooks.push({ book: book.id, error: classified.message });
    }
  };

  const searchBook = async (book: KiwixBook): Promise<void> => {
    const remainingMs = Math.max(1, deadlineAt - Date.now());
    const bookTimeout = Math.min(perBookTimeoutMs, remainingMs);
    const signal = AbortSignal.any([
      deadlineController.signal,
      AbortSignal.timeout(bookTimeout),
    ]);

    const url = `${cleanBase}/search?content=${encodeURIComponent(book.id)}&pattern=${encodeURIComponent(query)}&pageLength=${pageLength}`;

    let response: Response;
    try {
      response = await awaitWithSignal(
        fetchFn(url, { method: "GET", signal }),
        signal,
      );
    } catch (error) {
      recordFetchFailure(book, error);
      return;
    }

    if (response.status === 200) {
      let html: string;
      try {
        html = await awaitWithSignal(response.text(), signal);
      } catch (error) {
        recordFetchFailure(book, error);
        return;
      }

      const parsed = parseSearchHtml(html, book.id);
      for (const hit of parsed.hits) {
        hit.bookTitle = hit.bookTitle || book.title;
      }

      deps.catalog.recordSearchCapability(book.id, "searchable");
      pushUnique(answeredBooks, book.id);
      if (parsed.hits.length > 0) {
        pushUnique(hitBooks, book.id);
        perBookHitLists.push(parsed.hits);
      }
      return;
    }

    let body: string;
    try {
      body = await awaitWithSignal(response.text(), signal);
    } catch (error) {
      if (deadlineController.signal.aborted || isAbortOrTimeout(error)) {
        pushUnique(timedOutBooks, book.id);
        return;
      }
      body = "";
    }

    recordNonOkResponse(book, response.status, body);
  };

  try {
    let nextIndex = 0;
    const workerCount = Math.min(concurrency, probeBooks.length);
    const workers: Array<Promise<void>> = [];

    for (let worker = 0; worker < workerCount; worker += 1) {
      workers.push(
        (async () => {
          while (true) {
            if (nextIndex >= probeBooks.length) {
              return;
            }

            if (deadlineController.signal.aborted || Date.now() >= deadlineAt) {
              while (nextIndex < probeBooks.length) {
                const pending = probeBooks[nextIndex];
                nextIndex += 1;
                if (pending) {
                  pushUnique(skippedDueToDeadlineBooks, pending.id);
                }
              }
              return;
            }

            const book = probeBooks[nextIndex];
            nextIndex += 1;
            if (!book) continue;

            await searchBook(book);
          }
        })(),
      );
    }

    await Promise.all(workers);

    while (nextIndex < probeBooks.length) {
      const pending = probeBooks[nextIndex];
      nextIndex += 1;
      if (pending) {
        pushUnique(skippedDueToDeadlineBooks, pending.id);
      }
    }
  } finally {
    clearTimeout(deadlineTimer);
  }

  const ranked = mergeAndRankHits(perBookHitLists, { query });

  let finalHits = ranked.hits;
  let ranking: SearchRankingMetadata;

  const shouldRerank =
    options.rerank !== false &&
    Boolean(deps.config.rerank) &&
    ranked.hits.length > 1;

  if (shouldRerank && deps.config.rerank) {
    const outcome = await rerankHits(
      query,
      ranked.hits,
      deps.config.rerank,
      {
        fetchFn: deps.fetchFn,
        timeoutMs: deps.config.rerank.timeoutMs,
      },
    );
    finalHits = outcome.hits;

    if (outcome.reranked) {
      ranking = {
        mode: "reranked",
        ...(outcome.model !== undefined ? { rerankModel: outcome.model } : {}),
        rerankCandidates: outcome.candidatesCount,
      };
    } else {
      ranking = {
        mode: "rrf",
        ...(outcome.model !== undefined ? { rerankModel: outcome.model } : {}),
        rerankCandidates: outcome.candidatesCount,
        ...(outcome.fallbackReason !== undefined
          ? { rerankFallbackReason: outcome.fallbackReason }
          : {}),
      };
    }
  } else {
    ranking = { mode: "rrf" };
    if (options.rerank === false && deps.config.rerank) {
      ranking.rerankFallbackReason = "disabled by request";
    }
  }

  const hits = demoteListingHits(finalHits).slice(0, limit);
  const durationMs = Math.max(0, Date.now() - startedAt);

  const metadata: SearchMetadata = {
    totalTargetBooks: targetBooks.length,
    answeredBooks,
    hitBooks,
    timedOutBooks,
    skippedDueToDeadlineBooks,
    noIndexBooks,
    unsupportedBooks,
    notFoundBooks,
    errorBooks,
    partial:
      timedOutBooks.length > 0 || skippedDueToDeadlineBooks.length > 0,
    durationMs,
    deadlineMs,
    totalRawHits: ranked.totalRawHits,
    deduplicatedHits: ranked.deduplicatedHits,
    ranking,
  };

  return {
    query,
    hits,
    metadata,
  };
}

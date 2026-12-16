import type {
  BooksResult,
  KiwixBook,
  ReadArticleResult,
  ReadArticleSuccess,
  ReadArticleUnsupportedMedia,
  SearchRankingMetadata,
  SearchResult,
  SuggestResult,
} from "./types.js";

const MAX_DESCRIPTION_CHARS = 180;
const MAX_SAMPLE_BOOK_IDS = 8;
const MAX_ERROR_CHARS = 140;

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncateText(text: string, maxChars: number): string {
  const normalized = normalizeWhitespace(text);
  if (normalized.length <= maxChars) {
    return normalized;
  }

  const cut = normalized.slice(0, maxChars - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const trimmed = lastSpace > maxChars * 0.5 ? cut.slice(0, lastSpace) : cut;
  return `${trimmed.trimEnd()}…`;
}

function formatLanguages(book: KiwixBook): string {
  const candidates =
    book.languages.length > 0
      ? book.languages
      : book.language
        ? [book.language]
        : [];
  const unique = [
    ...new Set(candidates.map((lang) => lang.trim()).filter(Boolean)),
  ];
  return unique.length > 0 ? unique.join(", ") : "unknown";
}

function formatCategory(book: KiwixBook): string {
  return normalizeWhitespace(book.category) || "unknown";
}

function formatScore(score: number): string {
  const abs = Math.abs(score);
  const decimals = abs > 0 && abs < 0.01 ? 6 : 4;
  const fixed = score.toFixed(decimals);
  return fixed.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} bytes`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatBookSample(ids: string[]): string {
  if (ids.length === 0) {
    return "";
  }
  const sample = ids.slice(0, MAX_SAMPLE_BOOK_IDS);
  const extra = ids.length - sample.length;
  return ` (${sample.join(", ")}${extra > 0 ? `, +${extra} more` : ""})`;
}

function formatRanking(ranking: SearchRankingMetadata): string {
  if (ranking.mode === "reranked") {
    const model = ranking.rerankModel ?? "unknown model";
    const candidates = ranking.rerankCandidates ?? 0;
    return `ranking: reranked (${model}, ${candidates} candidates)`;
  }
  if (ranking.mode === "rrf" && ranking.rerankFallbackReason) {
    return `ranking: rrf (reranker fallback: ${ranking.rerankFallbackReason})`;
  }
  return "ranking: rrf";
}

export function formatBooksResult(result: BooksResult): string {
  const lines: string[] = [];

  if (result.books.length === 0) {
    lines.push("No matching books found.");
  } else {
    const start = result.offset + 1;
    const end = result.offset + result.books.length;
    lines.push(`Showing ${start}–${end} of ${result.total} books`);
    lines.push("");

    for (const book of result.books) {
      const title = normalizeWhitespace(book.title) || book.name || book.id;
      let line =
        `- **${title}** (\`${book.id}\`) — lang: ${formatLanguages(book)}, ` +
        `category: ${formatCategory(book)}, articles: ${book.articleCount}`;
      if (
        book.searchCapability === "no_index" ||
        book.searchCapability === "multilang_unsupported"
      ) {
        line += `, searchCapability: ${book.searchCapability}`;
      }
      lines.push(line);

      const description = truncateText(book.description, MAX_DESCRIPTION_CHARS);
      if (description) {
        lines.push(`  ${description}`);
      }
    }
  }

  if (result.shelves && result.shelves.length > 0) {
    lines.push("", "### Shelves");
    for (const shelf of result.shelves) {
      const bookWord = shelf.bookCount === 1 ? "book" : "books";
      let line = `- **${normalizeWhitespace(shelf.name)}** (${shelf.bookCount} ${bookWord})`;
      const description = truncateText(shelf.description, MAX_DESCRIPTION_CHARS);
      if (description) {
        line += ` — ${description}`;
      }
      lines.push(line);
    }
  }

  return lines.join("\n");
}

export function formatSearchResult(result: SearchResult): string {
  const { query, hits, metadata } = result;
  const lines: string[] = [];

  lines.push(`## Search results for "${normalizeWhitespace(query)}"`);
  lines.push(
    `hits: ${hits.length} · duration: ${metadata.durationMs}ms · ${formatRanking(metadata.ranking)}`
  );
  lines.push(
    `books: ${metadata.answeredBooks.length}/${metadata.totalTargetBooks} answered ` +
      `(${metadata.hitBooks.length} with hits)`
  );

  if (metadata.notFoundBooks.length > 0) {
    lines.push(
      `- unknown book ids: ${metadata.notFoundBooks.join(", ")} — book ids must come from \`kiwix_books\`.`
    );
  }

  if (metadata.partial) {
    lines.push("");
    lines.push(
      `**Partial results (deadline ${metadata.deadlineMs}ms reached)**`
    );
    lines.push(
      `- timed out: ${metadata.timedOutBooks.length}${formatBookSample(metadata.timedOutBooks)}`
    );
    lines.push(
      `- skipped due to deadline: ${metadata.skippedDueToDeadlineBooks.length}${formatBookSample(metadata.skippedDueToDeadlineBooks)}`
    );
  }

  if (metadata.noIndexBooks.length > 0) {
    lines.push("");
    lines.push(
      `- no full-text index: ${metadata.noIndexBooks.join(", ")} — ` +
        "remain reachable via `kiwix_suggest` (titles) and `kiwix_read` (articles)."
    );
  }

  if (metadata.unsupportedBooks.length > 0) {
    lines.push(
      `- multi-language/unsupported search: ${metadata.unsupportedBooks.join(", ")}`
    );
  }

  if (metadata.errorBooks.length > 0) {
    const errors = metadata.errorBooks
      .map(
        (entry) =>
          `${entry.book} (${truncateText(entry.error, MAX_ERROR_CHARS)})`
      )
      .join("; ");
    lines.push(`- failed books: ${errors}`);
  }

  lines.push("");

  if (hits.length === 0) {
    lines.push("No results found.");
    if (
      metadata.notFoundBooks.length > 0 &&
      metadata.answeredBooks.length === 0
    ) {
      lines.push(
        "No valid books matched the requested book ids; use exact ids from `kiwix_books`."
      );
    }
    lines.push(
      "Try `kiwix_suggest` for title matching or broaden your filters."
    );
  } else {
    lines.push("### Hits");
    hits.forEach((hit, index) => {
      const title = normalizeWhitespace(hit.title) || hit.path;
      lines.push(`${index + 1}. **${title}** — \`${hit.uri}\``);

      const metaParts: string[] = [
        `book: ${hit.bookTitle || hit.book}`,
      ];
      if (hit.wordCount !== undefined) {
        metaParts.push(`${hit.wordCount} words`);
      }
      if (hit.rerankScore !== undefined) {
        metaParts.push(`rerank: ${formatScore(hit.rerankScore)}`);
      } else if (hit.rrfScore !== undefined) {
        metaParts.push(`rrf: ${formatScore(hit.rrfScore)}`);
      }
      lines.push(`   ${metaParts.join(" · ")}`);

      const snippet = normalizeWhitespace(hit.snippet);
      if (snippet) {
        lines.push(`   ${snippet}`);
      }
    });
  }

  return lines.join("\n");
}

function formatUnsupportedMedia(
  result: ReadArticleUnsupportedMedia
): string {
  const lines: string[] = ["# Unsupported media type", ""];

  lines.push(`- URI: \`${result.uri}\``);
  if (result.requestedUri && result.requestedUri !== result.uri) {
    lines.push(`- Requested URI: \`${result.requestedUri}\``);
  }
  lines.push(`- Book: ${result.book}`);
  lines.push(`- Path: ${result.path}`);
  lines.push(`- Content-Type: ${result.contentType || "unknown"}`);
  if (result.contentLength !== undefined) {
    lines.push(`- Size: ${formatBytes(result.contentLength)}`);
  }
  lines.push(`- Direct URL: ${result.url}`);

  const message = result.message.trim();
  if (message) {
    lines.push("", message);
  }

  return lines.join("\n");
}

function formatReadContent(result: ReadArticleSuccess): string {
  const lines: string[] = [];
  const title = normalizeWhitespace(result.title);

  if (title) {
    lines.push(`# ${title}`);
    lines.push("");
  }

  lines.push(`URI: \`${result.uri}\``);
  if (
    result.requestedUri &&
    (result.redirected || result.requestedUri !== result.uri)
  ) {
    lines.push(`Redirected from: \`${result.requestedUri}\``);
  }

  const end = result.offset + result.returnedChars;
  lines.push(`Chars: ${result.offset}–${end} of ${result.totalChars}`);
  lines.push("");
  lines.push(result.content);

  if (result.truncated && result.nextOffset !== undefined) {
    lines.push("");
    lines.push("---");
    lines.push("");
    lines.push(
      `Truncated. Call kiwix_read with uri="${result.uri}" and offset=${result.nextOffset} to continue reading.`
    );
  }

  return lines.join("\n");
}

export function formatReadArticleResult(result: ReadArticleResult): string {
  if (result.kind === "unsupported_media") {
    return formatUnsupportedMedia(result);
  }
  return formatReadContent(result);
}

export function formatSuggestResult(result: SuggestResult): string {
  const book = normalizeWhitespace(result.book);
  const term = normalizeWhitespace(result.term);
  const lines: string[] = [];

  lines.push(`## Suggestions for "${term}" in ${book}`);
  lines.push(`suggestions: ${result.suggestions.length}`);
  lines.push("");

  if (result.suggestions.length === 0) {
    lines.push(`No title suggestions found in ${book} for "${term}".`);
  } else {
    result.suggestions.forEach((item, index) => {
      const title = normalizeWhitespace(item.title) || item.path;
      lines.push(`${index + 1}. **${title}** — \`${item.uri}\``);
    });
  }

  if (result.hasFullTextFallback) {
    lines.push("");
    lines.push(
      "Full-text search via `kiwix_search` is also available for this book."
    );
  }

  return lines.join("\n");
}

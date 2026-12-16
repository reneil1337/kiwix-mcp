import type { SearchHit } from "./types.js";

export const DEFAULT_RRF_K = 60;

export interface MergeAndRankOptions {
  /** Optional query string for gentle deterministic tie-breaking when RRF scores are equal (e.g. exact/prefix title match) */
  query?: string;
  /** RRF constant; defaults to DEFAULT_RRF_K */
  rrfK?: number;
}

export interface MergeAndRankResult {
  hits: SearchHit[];
  totalRawHits: number;
  deduplicatedHits: number;
}

const PERCENT_RUN = /(?:%[0-9A-Fa-f]{2})+/g;

function safeDecodePath(path: string): string {
  return path.replace(PERCENT_RUN, (match) => {
    try {
      return decodeURIComponent(match);
    } catch {
      return match;
    }
  });
}

/**
 * Produces a normalized dedup key for a hit:
 * `${book.toLowerCase()}::${normalizedPath}` where the path has leading
 * slashes removed, valid percent-encoded sequences decoded, and trailing
 * whitespace trimmed.
 */
export function canonicalHitKey(
  hit: Pick<SearchHit, "book" | "path">,
): string {
  const stripped = hit.path.replace(/^\/+/, "");
  const decoded = safeDecodePath(stripped);
  const normalizedPath = decoded.replace(/^\/+/, "").trimEnd();
  return `${hit.book.toLowerCase()}::${normalizedPath}`;
}

const LISTING_LIKE_PATH_RE = /(?:^|\/)questions\/tagged(?:\/|$)/i;

/**
 * Returns true for listing-like paths such as Stack Exchange tag pages
 * (`questions/tagged/...`) that should sort after article-shaped hits.
 */
export function isListingLikeHit(hit: Pick<SearchHit, "path">): boolean {
  const decoded = safeDecodePath(hit.path).replace(/^\/+/, "");
  return LISTING_LIKE_PATH_RE.test(decoded);
}

/**
 * Stably partitions hits so article-shaped results come before listing-like
 * pages (for example Stack Exchange tag pages) while preserving the relative
 * order inside each group.
 */
export function demoteListingHits(hits: SearchHit[]): SearchHit[] {
  const regular: SearchHit[] = [];
  const listing: SearchHit[] = [];
  for (const hit of hits) {
    if (isListingLikeHit(hit)) {
      listing.push(hit);
    } else {
      regular.push(hit);
    }
  }
  return [...regular, ...listing];
}

function titleRelevance(title: string, query: string | undefined): number {
  if (!query) return 0;
  const q = query.trim().toLowerCase();
  if (!q) return 0;

  const t = title.toLowerCase();
  if (t === q) return 4;
  if (t.startsWith(q)) return 3;

  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 0;
  if (tokens.every((token) => t.includes(token))) return 2;
  if (tokens.some((token) => t.includes(token))) return 1;
  return 0;
}

interface AccumulatedHit {
  hit: SearchHit;
  rrfScore: number;
}

function mergeInto(target: SearchHit, incoming: SearchHit): void {
  if (incoming.rankInBook < target.rankInBook) {
    target.rankInBook = incoming.rankInBook;
  }

  // Prefer the longer (which also picks non-empty over empty) snippet.
  if (incoming.snippet.length > target.snippet.length) {
    target.snippet = incoming.snippet;
  }

  // Prefer a defined wordCount; if both are defined, keep the larger one.
  if (
    incoming.wordCount !== undefined &&
    (target.wordCount === undefined || incoming.wordCount > target.wordCount)
  ) {
    target.wordCount = incoming.wordCount;
  }

  // Prefer non-empty title and bookTitle.
  if (!target.title && incoming.title) {
    target.title = incoming.title;
  }
  if (!target.bookTitle && incoming.bookTitle) {
    target.bookTitle = incoming.bookTitle;
  }
}

export function mergeAndRankHits(
  perBookHits: SearchHit[][],
  options?: MergeAndRankOptions,
): MergeAndRankResult {
  const rrfK = options?.rrfK ?? DEFAULT_RRF_K;
  const query = options?.query;

  let totalRawHits = 0;
  const accumulated = new Map<string, AccumulatedHit>();

  for (const hits of perBookHits) {
    for (const raw of hits) {
      totalRawHits += 1;
      const key = canonicalHitKey(raw);
      const contribution = 1 / (rrfK + Math.max(1, raw.rankInBook));

      const existing = accumulated.get(key);
      if (existing) {
        existing.rrfScore += contribution;
        mergeInto(existing.hit, raw);
      } else {
        accumulated.set(key, {
          hit: { ...raw },
          rrfScore: contribution,
        });
      }
    }
  }

  const entries = Array.from(accumulated.values());

  entries.sort((a, b) => {
    if (Math.abs(a.rrfScore - b.rrfScore) > 1e-12) {
      return b.rrfScore - a.rrfScore;
    }

    const listingA = isListingLikeHit(a.hit);
    const listingB = isListingLikeHit(b.hit);
    if (listingA !== listingB) {
      return listingA ? 1 : -1;
    }

    const relevanceA = titleRelevance(a.hit.title, query);
    const relevanceB = titleRelevance(b.hit.title, query);
    if (relevanceA !== relevanceB) {
      return relevanceB - relevanceA;
    }

    if (a.hit.rankInBook !== b.hit.rankInBook) {
      return a.hit.rankInBook - b.hit.rankInBook;
    }

    const wordCountA = a.hit.wordCount ?? 0;
    const wordCountB = b.hit.wordCount ?? 0;
    if (wordCountA !== wordCountB) {
      return wordCountB - wordCountA;
    }

    if (a.hit.uri < b.hit.uri) return -1;
    if (a.hit.uri > b.hit.uri) return 1;
    return 0;
  });

  const hits = entries.map(({ hit, rrfScore }) => ({
    ...hit,
    rrfScore,
  }));

  return {
    hits,
    totalRawHits,
    deduplicatedHits: hits.length,
  };
}

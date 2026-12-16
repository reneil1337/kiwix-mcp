export type FetchFn = typeof fetch;

export type TransportMode = "stdio" | "http";

export interface RerankConfig {
  /** Full normalized URL pointing to the /rerank endpoint */
  url: string;
  model: string;
  apiKey?: string;
  timeoutMs: number;
  topK: number;
}

export interface ShelfDefinition {
  name: string;
  description: string;
  /** Explicit book IDs or catalog names */
  books?: string[];
  /** Matching book categories (case-insensitive) */
  categories?: string[];
  /** Matching catalog tags (case-insensitive) */
  tags?: string[];
  /** Substring or regex-like patterns matched against book id/name/title (case-insensitive) */
  namePatterns?: string[];
  /** Optional language filter (ISO 639-1 or 639-2/3) */
  languages?: string[];
}

export interface ShelfSummary {
  name: string;
  description: string;
  bookCount: number;
  bookIds: string[];
  custom: boolean;
}

export interface KiwixConfig {
  baseUrl: string;
  host: string;
  port: number;
  transport: TransportMode;
  /** Optional auth key required on HTTP /mcp requests (Bearer or X-API-Key) */
  authKey?: string;
  searchDeadlineMs: number;
  perBookTimeoutMs: number;
  searchConcurrency: number;
  catalogTtlMs: number;
  defaultMaxChars: number;
  rerank?: RerankConfig;
  customShelves: ShelfDefinition[];
}

export type BookSearchCapability =
  | "unknown"
  | "searchable"
  | "no_index"
  | "multilang_unsupported";

export interface KiwixBook {
  /** Internal kiwix-serve content id (from /content/<id>), used by search/suggest/read */
  id: string;
  uuid?: string;
  /** Catalog <name> (usually without date suffix) */
  name: string;
  title: string;
  description: string;
  /** Raw language field from catalog XML */
  language: string;
  /** Unique normalized lowercased language codes */
  languages: string[];
  category: string;
  flavour: string;
  tags: string[];
  /** Advisory flag from _ftindex tag; live server probe is authoritative */
  hasFtIndexTag: boolean;
  articleCount: number;
  mediaCount: number;
  updated?: string;
  author?: string;
  publisher?: string;
  searchCapability?: BookSearchCapability;
}

export interface BookFilterOptions {
  query?: string;
  language?: string;
  category?: string;
  shelf?: string;
  tag?: string;
  books?: string[];
  limit?: number;
  offset?: number;
}

export interface BooksResult {
  total: number;
  offset: number;
  limit: number;
  books: KiwixBook[];
  shelves?: ShelfSummary[];
  cachedAt: string;
}

export interface ParsedKiwixUri {
  uri: string;
  book: string;
  path: string;
  fragment?: string;
}

export interface ArticleTargetInput {
  uri?: string;
  book?: string;
  path?: string;
}

export interface SearchHit {
  book: string;
  bookTitle?: string;
  path: string;
  title: string;
  snippet: string;
  wordCount?: number;
  /** Stable citation URI: kiwix://<book>/<path> */
  uri: string;
  /** 1-based rank returned within its source book */
  rankInBook: number;
  rrfScore?: number;
  rerankScore?: number;
}

export type BookSearchStatus =
  | "ok"
  | "no_index"
  | "multilang_unsupported"
  | "not_found"
  | "timeout"
  | "skipped_deadline"
  | "error";

export interface BookSearchOutcome {
  book: string;
  bookTitle?: string;
  status: BookSearchStatus;
  hitCount: number;
  totalResults?: number;
  durationMs: number;
  error?: string;
}

export interface ParsedSearchPage {
  hits: SearchHit[];
  totalResults: number;
  rangeStart?: number;
  rangeEnd?: number;
}

export interface SearchRankingMetadata {
  mode: "rrf" | "reranked";
  rerankModel?: string;
  rerankCandidates?: number;
  rerankFallbackReason?: string;
}

export interface SearchMetadata {
  totalTargetBooks: number;
  answeredBooks: string[];
  hitBooks: string[];
  timedOutBooks: string[];
  skippedDueToDeadlineBooks: string[];
  noIndexBooks: string[];
  unsupportedBooks: string[];
  notFoundBooks: string[];
  errorBooks: Array<{ book: string; error: string }>;
  partial: boolean;
  durationMs: number;
  deadlineMs: number;
  totalRawHits: number;
  deduplicatedHits: number;
  ranking: SearchRankingMetadata;
}

export interface SearchOptions {
  query: string;
  books?: string[];
  language?: string;
  category?: string;
  shelf?: string;
  limit?: number;
  deadlineMs?: number;
  rerank?: boolean;
}

export interface SearchResult {
  query: string;
  hits: SearchHit[];
  metadata: SearchMetadata;
}

export interface RerankOutcome {
  hits: SearchHit[];
  reranked: boolean;
  model?: string;
  candidatesCount: number;
  fallbackReason?: string;
}

export interface ReadArticleOptions {
  uri?: string;
  book?: string;
  path?: string;
  maxChars?: number;
  offset?: number;
}

export interface ReadArticleSuccess {
  kind: "content";
  uri: string;
  requestedUri?: string;
  book: string;
  path: string;
  title: string;
  contentType: string;
  content: string;
  totalChars: number;
  offset: number;
  returnedChars: number;
  truncated: boolean;
  nextOffset?: number;
  redirected: boolean;
}

export interface ReadArticleUnsupportedMedia {
  kind: "unsupported_media";
  uri: string;
  requestedUri?: string;
  book: string;
  path: string;
  contentType: string;
  contentLength?: number;
  url: string;
  message: string;
}

export type ReadArticleResult =
  | ReadArticleSuccess
  | ReadArticleUnsupportedMedia;

export interface SuggestItem {
  title: string;
  path: string;
  uri: string;
  label?: string;
}

export interface SuggestOptions {
  book: string;
  term: string;
  limit?: number;
}

export interface SuggestResult {
  book: string;
  term: string;
  suggestions: SuggestItem[];
  hasFullTextFallback: boolean;
}

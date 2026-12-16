import type { FetchFn, RerankConfig, RerankOutcome, SearchHit } from "./types.js";

const MAX_PASSAGE_CHARS = 1200;
const MAX_TITLE_CHARS = 240;
const MAX_BOOK_CHARS = 200;

function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Build a concise, information-dense passage for a cross-encoder reranker.
 * The full passage is capped at ~1200 characters so oversized snippets never
 * blow the reranker's context window.
 */
export function formatHitForRerank(hit: SearchHit): string {
  const title = truncateText((hit.title ?? "").trim(), MAX_TITLE_CHARS);
  const source = truncateText(
    ((hit.bookTitle || hit.book) ?? "").trim(),
    MAX_BOOK_CHARS,
  );

  const headerLines: string[] = [];
  if (title) headerLines.push(`Title: ${title}`);
  if (source) headerLines.push(`Source: ${source}`);
  const header = headerLines.join("\n");

  const snippet = (hit.snippet ?? "").trim();
  const remaining = header
    ? MAX_PASSAGE_CHARS - header.length - 1
    : MAX_PASSAGE_CHARS;

  if (!snippet) return truncateText(header, MAX_PASSAGE_CHARS);
  if (remaining <= 1) return truncateText(header, MAX_PASSAGE_CHARS);

  const truncatedSnippet = truncateText(snippet, remaining);
  return header ? `${header}\n${truncatedSnippet}` : truncatedSnippet;
}

function describeError(error: unknown): string {
  if (error && typeof error === "object") {
    const record = error as { name?: unknown; message?: unknown };
    if (record.name === "TimeoutError" || record.name === "AbortError") {
      return "reranker request timed out";
    }
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.trim();
    }
    if (typeof record.name === "string" && record.name.trim()) {
      return record.name.trim();
    }
  }
  if (typeof error === "string" && error.trim()) return error.trim();
  return "reranker request failed";
}

function extractResults(payload: unknown): unknown[] | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const record = payload as Record<string, unknown>;
  if (Array.isArray(record.results)) return record.results;
  if (Array.isArray(record.data)) return record.data;
  return undefined;
}

interface ScoredIndex {
  index: number;
  score: number;
}

function parseScores(entries: unknown[], headLength: number): ScoredIndex[] {
  const seen = new Map<number, number>();

  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const index = record.index;
    if (
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= headLength
    ) {
      continue;
    }

    const rawScore =
      typeof record.relevance_score === "number"
        ? record.relevance_score
        : typeof record.score === "number"
          ? record.score
          : undefined;
    if (rawScore === undefined || !Number.isFinite(rawScore)) continue;

    // Ignore duplicate indices; keep the first valid occurrence.
    if (seen.has(index)) continue;
    seen.set(index, rawScore);
  }

  return [...seen.entries()]
    .map(([index, score]) => ({ index, score }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
}

export async function rerankHits(
  query: string,
  hits: SearchHit[],
  config: RerankConfig | undefined,
  options?: { fetchFn?: FetchFn; timeoutMs?: number; limit?: number },
): Promise<RerankOutcome> {
  if (!config) {
    return {
      hits: hits.slice(),
      reranked: false,
      candidatesCount: 0,
      fallbackReason: "reranker not configured",
    };
  }

  if (hits.length <= 1) {
    return {
      hits: hits.slice(),
      reranked: false,
      candidatesCount: 0,
      fallbackReason: undefined,
    };
  }

  const requestedTopK = Number.isFinite(config.topK)
    ? Math.floor(config.topK)
    : 1;
  const headCount = Math.min(hits.length, Math.max(1, requestedTopK));
  const head = hits.slice(0, headCount);
  const tail = hits.slice(headCount);

  const fallback = (reason: string): RerankOutcome => ({
    hits: hits.slice(),
    reranked: false,
    model: config.model,
    candidatesCount: head.length,
    fallbackReason: reason,
  });

  try {
    const requestedTimeout = options?.timeoutMs ?? config.timeoutMs;
    const effectiveTimeoutMs = Number.isFinite(requestedTimeout)
      ? Math.max(1, requestedTimeout)
      : 1;

    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (typeof config.apiKey === "string" && config.apiKey.trim().length > 0) {
      headers.authorization = `Bearer ${config.apiKey}`;
    }

    const fetchFn = options?.fetchFn ?? fetch;
    const response = await fetchFn(config.url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model,
        query,
        documents: head.map(formatHitForRerank),
        top_n: head.length,
      }),
      signal: AbortSignal.timeout(effectiveTimeoutMs),
    });

    if (!response.ok) {
      return fallback(`reranker HTTP ${response.status}`);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return fallback("reranker returned invalid JSON");
    }

    const entries = extractResults(payload);
    if (!entries || entries.length === 0) {
      return fallback("reranker returned an empty or malformed results array");
    }

    const ranked = parseScores(entries, head.length);
    if (ranked.length === 0) {
      return fallback("reranker returned no valid result entries");
    }

    const rankedIndices = new Set<number>();
    const orderedHead: SearchHit[] = [];

    for (const { index, score } of ranked) {
      const hit = head[index];
      if (!hit) continue;
      rankedIndices.add(index);
      orderedHead.push({ ...hit, rerankScore: score });
    }

    for (let i = 0; i < head.length; i++) {
      if (rankedIndices.has(i)) continue;
      const hit = head[i];
      if (hit) orderedHead.push(hit);
    }

    return {
      hits: [...orderedHead, ...tail],
      reranked: true,
      model: config.model,
      candidatesCount: head.length,
    };
  } catch (error) {
    return fallback(describeError(error));
  }
}

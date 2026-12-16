import type { ArticleTargetInput, ParsedKiwixUri } from "./types.js";

export class UriError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UriError";
  }
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
  ndash: "\u2013",
  mdash: "\u2014",
  hellip: "\u2026",
};

const HTML_ENTITY_RE = /&(?:#([0-9]+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g;

/**
 * Decodes common named HTML entities as well as decimal and hexadecimal
 * numeric character references. Invalid codepoints are left untouched.
 */
export function decodeHtmlEntities(input: string): string {
  return input.replace(
    HTML_ENTITY_RE,
    (match: string, dec: string | undefined, hex: string | undefined, named: string | undefined) => {
      if (dec !== undefined) {
        return decodeCodepoint(Number.parseInt(dec, 10), match);
      }
      if (hex !== undefined) {
        return decodeCodepoint(Number.parseInt(hex, 16), match);
      }
      if (named !== undefined) {
        const value = NAMED_HTML_ENTITIES[named];
        if (value !== undefined) {
          return value;
        }
      }
      return match;
    },
  );
}

function decodeCodepoint(codePoint: number, fallback: string): string {
  if (
    !Number.isFinite(codePoint) ||
    codePoint <= 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return fallback;
  }
  return String.fromCodePoint(codePoint);
}

/**
 * Safely percent-decodes a string. Malformed percent sequences are left
 * intact rather than throwing, while valid runs elsewhere still decode.
 */
function decodePercentSafely(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
  }
}

/**
 * Normalizes an article path relative to the book root, stripping leading
 * slashes, collapsing redundant slashes, and resolving `.` / `..` segments.
 * Throws UriError when `..` escapes past the root.
 */
export function normalizeArticlePath(rawPath: string): string {
  const stack: string[] = [];
  for (const segment of rawPath.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (stack.length === 0) {
        throw new UriError(`Path escapes book root: ${rawPath}`);
      }
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  return stack.join("/");
}

const KIWIX_PLACEHOLDER_PATH_RE =
  /(?:^|\/)home\/(?:not_yet_available|unavailable_offline|external_content)/i;

/**
 * Returns true for Kiwix ZIM placeholder paths such as
 * `home/not_yet_available`, `home/unavailable_offline`, and
 * `home/external_content...` that point at non-content stubs.
 */
export function isKiwixPlaceholderPath(path: string): boolean {
  const normalized = decodePercentSafely(path).replace(/^\/+/, "");
  return KIWIX_PLACEHOLDER_PATH_RE.test(normalized);
}

function assertValidBook(book: string): void {
  if (book.length === 0) {
    throw new UriError("Kiwix book id must be non-empty");
  }
  if (/[\s/?#]/.test(book)) {
    throw new UriError(`Invalid kiwix book id: ${JSON.stringify(book)}`);
  }
}

function escapePathSyntax(cleanPath: string): string {
  return cleanPath
    .replace(/%(?=[0-9A-Fa-f]{2})/g, "%25")
    .replace(/#/g, "%23")
    .replace(/\?/g, "%3F");
}

function composeKiwixUri(book: string, cleanPath: string, fragment?: string): string {
  assertValidBook(book);
  let uri = `kiwix://${book}/${escapePathSyntax(cleanPath)}`;
  if (fragment !== undefined) {
    const cleanFragment = fragment.startsWith("#") ? fragment.slice(1) : fragment;
    if (cleanFragment.length > 0) {
      uri += `#${cleanFragment}`;
    }
  }
  return uri;
}

export function formatKiwixUri(book: string, path: string, fragment?: string): string {
  assertValidBook(book);
  const cleanPath = normalizeArticlePath(decodePercentSafely(path));
  return composeKiwixUri(book, cleanPath, fragment);
}

export function parseKiwixUri(rawUri: string): ParsedKiwixUri {
  const trimmed = rawUri.trim();
  if (trimmed.slice(0, 8).toLowerCase() !== "kiwix://") {
    throw new UriError(`Not a kiwix:// URI: ${rawUri}`);
  }

  let rest = trimmed.slice(8);
  let fragment: string | undefined;
  const hashIndex = rest.indexOf("#");
  if (hashIndex >= 0) {
    const rawFragment = rest.slice(hashIndex + 1);
    rest = rest.slice(0, hashIndex);
    if (rawFragment.length > 0) {
      fragment = rawFragment;
    }
  }

  const queryIndex = rest.indexOf("?");
  if (queryIndex >= 0) {
    rest = rest.slice(0, queryIndex);
  }

  const slashIndex = rest.indexOf("/");
  const rawBook = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
  const rawPath = slashIndex === -1 ? "" : rest.slice(slashIndex + 1);

  if (rawBook.length === 0) {
    throw new UriError(`Kiwix URI is missing a book id: ${rawUri}`);
  }
  assertValidBook(rawBook);

  const path = normalizeArticlePath(decodePercentSafely(rawPath));
  const uri = composeKiwixUri(rawBook, path, fragment);
  const result: ParsedKiwixUri = { uri, book: rawBook, path };
  if (fragment !== undefined) {
    result.fragment = fragment;
  }
  return result;
}

export function resolveArticleTarget(input: ArticleTargetInput): ParsedKiwixUri {
  const rawUri = input.uri?.trim();
  if (rawUri !== undefined && rawUri.length > 0) {
    const parsed = parseKiwixUri(rawUri);
    const requestedBook = input.book?.trim();
    if (requestedBook !== undefined && requestedBook.length > 0 && requestedBook !== parsed.book) {
      throw new UriError(
        `Book mismatch: URI points to ${JSON.stringify(parsed.book)}, but book ${JSON.stringify(requestedBook)} was requested`,
      );
    }
    return parsed;
  }

  const book = input.book?.trim();
  if (book === undefined || book.length === 0) {
    throw new UriError("Either uri or book must be provided");
  }
  assertValidBook(book);
  const cleanPath = normalizeArticlePath(decodePercentSafely(input.path ?? ""));
  return {
    uri: composeKiwixUri(book, cleanPath),
    book,
    path: cleanPath,
  };
}

function encodePathSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/'/g, "%27");
}

function encodePathSegments(path: string): string {
  if (path.length === 0) {
    return "";
  }
  return path
    .split("/")
    .map((segment) => encodePathSegment(segment))
    .join("/");
}

export function buildContentUrl(baseUrl: string, book: string, path: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const encodedBook = encodeURIComponent(book);

  const stack: string[] = [];
  for (const rawSegment of path.split("/")) {
    if (rawSegment === "") {
      continue;
    }
    const decoded = decodePercentSafely(rawSegment);
    if (decoded === "" || decoded === ".") {
      continue;
    }
    if (decoded === "..") {
      if (stack.length === 0) {
        throw new UriError(`Path escapes book root: ${path}`);
      }
      stack.pop();
      continue;
    }
    stack.push(decoded);
  }

  const encodedPath = stack.map((segment) => encodePathSegment(segment)).join("/");
  return `${base}/content/${encodedBook}/${encodedPath}`;
}

export interface ExtractedBookPath {
  book: string;
  path: string;
  fragment?: string;
}

export function extractBookAndPathFromHref(href: string): ExtractedBookPath | null {
  const trimmed = href.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "http://kiwix.local");
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const pathname = parsed.pathname;
  if (!pathname.startsWith("/content/")) {
    return null;
  }

  const remainder = pathname.slice("/content/".length);
  const slashIndex = remainder.indexOf("/");
  const rawBook = slashIndex === -1 ? remainder : remainder.slice(0, slashIndex);
  const rawPath = slashIndex === -1 ? "" : remainder.slice(slashIndex + 1);

  const book = decodePercentSafely(rawBook);
  if (book.length === 0 || /[\s/?#]/.test(book)) {
    return null;
  }

  let path: string;
  try {
    path = normalizeArticlePath(decodePercentSafely(rawPath));
  } catch {
    return null;
  }

  const result: ExtractedBookPath = { book, path };
  const rawFragment = parsed.hash.startsWith("#") ? parsed.hash.slice(1) : "";
  if (rawFragment.length > 0) {
    result.fragment = rawFragment;
  }
  return result;
}

const UNSAFE_SCHEME_RE = /^(?:javascript|data|blob|vbscript):/i;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export function resolveRelativeLink(
  currentBook: string,
  currentPath: string,
  href: string,
): string | null {
  const trimmed = href.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const compact = trimmed.replace(/[\u0000-\u001f\u007f]/g, "");
  if (UNSAFE_SCHEME_RE.test(compact)) {
    return null;
  }

  const cleanCurrentPath = normalizeArticlePath(currentPath);

  if (trimmed.startsWith("#")) {
    return composeKiwixUri(currentBook, cleanCurrentPath, trimmed.slice(1));
  }

  // Protocol-relative URLs and explicit schemes are external links.
  if (trimmed.startsWith("//") || SCHEME_RE.test(compact)) {
    return trimmed;
  }

  // Root-relative paths: only /content/<book>/... is an article link.
  if (trimmed.startsWith("/")) {
    if (!trimmed.startsWith("/content/")) {
      return null;
    }
    const extracted = extractBookAndPathFromHref(trimmed);
    if (extracted === null) {
      return null;
    }
    if (isKiwixPlaceholderPath(extracted.path)) {
      return null;
    }
    return composeKiwixUri(extracted.book, extracted.path, extracted.fragment);
  }

  const hashIndex = trimmed.indexOf("#");
  let fragment: string | undefined;
  if (hashIndex >= 0) {
    const rawFragment = trimmed.slice(hashIndex + 1);
    if (rawFragment.length > 0) {
      fragment = rawFragment;
    }
  }

  const encodedBook = encodeURIComponent(currentBook);
  const encodedCurrentPath = encodePathSegments(cleanCurrentPath);
  const baseUrl = `http://kiwix.local/content/${encodedBook}/${encodedCurrentPath}`;

  let resolved: URL;
  try {
    resolved = new URL(trimmed, baseUrl);
  } catch {
    return null;
  }

  if (resolved.protocol !== "http:" || resolved.host !== "kiwix.local") {
    return null;
  }

  const extracted = extractBookAndPathFromHref(resolved.pathname);
  if (extracted === null || extracted.book !== currentBook) {
    return null;
  }
  if (isKiwixPlaceholderPath(extracted.path)) {
    return null;
  }

  return composeKiwixUri(extracted.book, extracted.path, fragment);
}

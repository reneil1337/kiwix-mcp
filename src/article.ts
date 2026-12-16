import * as cheerio from "cheerio";
import type { Element } from "domhandler";
import TurndownService from "turndown";
import {
  highlightedCodeBlock,
  strikethrough,
  taskListItems,
} from "turndown-plugin-gfm";
import type {
  FetchFn,
  ReadArticleOptions,
  ReadArticleResult,
  ReadArticleSuccess,
  ReadArticleUnsupportedMedia,
} from "./types.js";
import {
  buildContentUrl,
  extractBookAndPathFromHref,
  formatKiwixUri,
  resolveArticleTarget,
  resolveRelativeLink,
} from "./uri.js";

const DEFAULT_MAX_CHARS = 20000;
const DEFAULT_TIMEOUT_MS = 15000;

const HTML_CONTENT_TYPES = new Set(["text/html", "application/xhtml+xml"]);

const READABLE_TEXT_CONTENT_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "application/json",
  "application/xml",
  "text/xml",
]);

const ALWAYS_REMOVE_SELECTORS = [
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "object",
  "embed",
  "svg",
  "canvas",
  "link",
  "meta",
  "button",
  "input",
  "select",
  "textarea",
  "form",
];

const CHROME_SELECTORS = [
  "#kiwixtoolbar",
  ".kiwix",
  "#mw-navigation",
  "#mw-head",
  "#mw-panel",
  ".mw-editsection",
  ".mw-jump-link",
  ".navbox",
  ".vertical-navbox",
  ".sistersitebox",
  ".metadata",
  ".ambox",
  ".noprint",
  ".pcs-collapse-table-container > .pcs-collapse-table-collapsed-bottom",
  ".topbar",
  ".site-header",
  ".site-footer",
  "#left-sidebar",
  "#sidebar",
  ".js-consent-banner",
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[aria-hidden="true"]',
  "nav",
  "footer",
];

const CONTENT_ROOT_SELECTORS = [
  "#mw-content-text",
  "main",
  "article",
  "#mainbar",
  "#content",
  "body",
];

export class ArticleReadError extends Error {
  statusCode?: number;
  uri?: string;

  constructor(message: string, statusCode?: number, uri?: string);
  constructor(message: string, options?: { statusCode?: number; uri?: string });
  constructor(
    message: string,
    statusOrOptions?: number | { statusCode?: number; uri?: string },
    uri?: string,
  ) {
    super(message);
    this.name = "ArticleReadError";
    if (typeof statusOrOptions === "number") {
      this.statusCode = statusOrOptions;
      if (uri !== undefined) {
        this.uri = uri;
      }
    } else if (statusOrOptions !== undefined) {
      if (statusOrOptions.statusCode !== undefined) {
        this.statusCode = statusOrOptions.statusCode;
      }
      if (statusOrOptions.uri !== undefined) {
        this.uri = statusOrOptions.uri;
      }
    }
  }
}

function normalizeMediaType(contentType: string): string {
  return (contentType.split(";")[0] ?? "").trim().toLowerCase();
}

export function isHtmlContentType(contentType: string): boolean {
  return HTML_CONTENT_TYPES.has(normalizeMediaType(contentType));
}

export function isReadableTextContentType(contentType: string): boolean {
  const mediaType = normalizeMediaType(contentType);
  if (READABLE_TEXT_CONTENT_TYPES.has(mediaType)) {
    return true;
  }
  if (mediaType.endsWith("+json")) {
    return true;
  }
  if (mediaType.endsWith("+xml") && mediaType !== "image/svg+xml") {
    return true;
  }
  return false;
}

function cleanTitleText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function fallbackTitle(book: string, path: string): string {
  const segments = path.split("/").filter((segment) => segment.length > 0);
  const lastSegment = segments[segments.length - 1];
  if (lastSegment !== undefined && lastSegment.trim().length > 0) {
    return lastSegment.trim();
  }
  const cleanBook = book.trim();
  return cleanBook.length > 0 ? cleanBook : "Untitled";
}

function normalizeMarkdown(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/\n(?:[ \t]*\n){2,}/g, "\n\n")
    .trim();
}

function escapeTableCell(content: string): string {
  return content
    .replace(/\r\n?/g, "\n")
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

function getDirectTableRows(
  $: cheerio.CheerioAPI,
  $table: cheerio.Cheerio<Element>,
): Element[] {
  const rows: Element[] = [];
  $table.children().each((_, child) => {
    const tag = child.tagName?.toLowerCase();
    if (tag === "tr") {
      rows.push(child);
    } else if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
      $(child)
        .children("tr")
        .each((__, row) => {
          rows.push(row);
        });
    }
  });
  return rows;
}

function isSimpleGfmTable(
  $: cheerio.CheerioAPI,
  $table: cheerio.Cheerio<Element>,
): boolean {
  if ($table.find("table").length > 0) {
    return false;
  }
  const rows = getDirectTableRows($, $table);
  if (rows.length === 0) {
    return false;
  }
  const firstRow = rows[0];
  if (firstRow === undefined) {
    return false;
  }
  const $firstCells = $(firstRow).children("th, td");
  const colCount = $firstCells.length;
  if (colCount < 2 || colCount > 12) {
    return false;
  }
  const firstRowInThead = firstRow.parent?.type === "tag" &&
    firstRow.parent.name.toLowerCase() === "thead";
  const allFirstHeader = $firstCells
    .toArray()
    .every((cell) => cell.tagName.toLowerCase() === "th");
  if (!firstRowInThead && !allFirstHeader) {
    return false;
  }

  for (const row of rows) {
    const $cells = $(row).children("th, td");
    if ($cells.length !== colCount) {
      return false;
    }
    for (const cell of $cells.toArray()) {
      const colspan = Number.parseInt($(cell).attr("colspan") ?? "1", 10);
      const rowspan = Number.parseInt($(cell).attr("rowspan") ?? "1", 10);
      if ((Number.isFinite(colspan) && colspan > 1) || (Number.isFinite(rowspan) && rowspan > 1)) {
        return false;
      }
      if ($(cell).find("p, ul, ol, pre, blockquote, h1, h2, h3, h4, h5, h6").length > 0) {
        return false;
      }
    }
  }
  return true;
}

function flattenComplexTables(
  $: cheerio.CheerioAPI,
  root: cheerio.Cheerio<any>,
): void {
  // Process innermost tables first so nested layout/infobox tables unwind cleanly.
  const tables = root.find("table").toArray().reverse();
  for (const tableEl of tables) {
    const $table = $(tableEl);
    if (isSimpleGfmTable($, $table)) {
      continue;
    }

    const $replacement = $("<div></div>");
    const $caption = $table.children("caption").first();
    if ($caption.length > 0 && $caption.text().trim().length > 0) {
      const $capP = $("<p></p>");
      const $capStrong = $("<strong></strong>").html($caption.html() ?? "");
      $capP.append($capStrong);
      $replacement.append($capP);
    }

    const rows = getDirectTableRows($, $table);
    for (const row of rows) {
      const cells = $(row)
        .children("th, td")
        .toArray()
        .filter((cell) => $(cell).text().trim().length > 0);
      if (cells.length === 0) {
        continue;
      }
      const $p = $("<p></p>");
      if (cells.length === 1) {
        const only = cells[0]!;
        if (only.tagName.toLowerCase() === "th") {
          $p.append($("<strong></strong>").html($(only).html() ?? ""));
        } else {
          $p.html($(only).html() ?? "");
        }
      } else if (
        cells.length === 2 &&
        cells[0]!.tagName.toLowerCase() === "th"
      ) {
        const label = $(cells[0]!).html() ?? "";
        const value = $(cells[1]!).html() ?? "";
        $p.append($("<strong></strong>").html(label));
        $p.append(": ");
        $p.append(value);
      } else {
        cells.forEach((cell, idx) => {
          if (idx > 0) {
            $p.append(" | ");
          }
          if (cell.tagName.toLowerCase() === "th") {
            $p.append($("<strong></strong>").html($(cell).html() ?? ""));
          } else {
            $p.append($(cell).html() ?? "");
          }
        });
      }
      $replacement.append($p);
    }

    $table.replaceWith($replacement);
  }
}

function createTurndownService(): TurndownService {
  const service = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
  });
  service.use([strikethrough, taskListItems, highlightedCodeBlock]);

  service.addRule("gfmTableCell", {
    filter: ["th", "td"],
    replacement: (content) => ` ${escapeTableCell(content)} |`,
  });

  service.addRule("gfmTableRow", {
    filter: "tr",
    replacement: (content, node) => {
      const trimmed = content.trim();
      if (trimmed.length === 0) {
        return "";
      }
      const rowLine = `|${content}\n`;
      const parent = node.parentNode as { nodeName?: string; rows?: ArrayLike<unknown>; firstElementChild?: unknown } | null;
      const isFirstRow =
        parent !== null &&
        ((parent.nodeName === "THEAD" && parent.firstElementChild === node) ||
          (parent.nodeName === "TBODY" &&
            parent.firstElementChild === node &&
            (parent as unknown as { previousElementSibling?: { nodeName?: string } }).previousElementSibling?.nodeName !== "THEAD") ||
          (parent.nodeName === "TABLE" && parent.firstElementChild === node));
      if (!isFirstRow) {
        return rowLine;
      }
      const children = Array.from(
        node.childNodes as unknown as ArrayLike<{ nodeName?: string }>,
      );
      const cellCount = children.filter(
        (child) => child.nodeName === "TH" || child.nodeName === "TD",
      ).length;
      if (cellCount === 0) {
        return rowLine;
      }
      const separator = `|${" --- |".repeat(cellCount)}\n`;
      return `${rowLine}${separator}`;
    },
  });

  service.addRule("gfmTableSection", {
    filter: ["thead", "tbody", "tfoot"],
    replacement: (content) => content,
  });

  service.addRule("gfmTable", {
    filter: "table",
    replacement: (content) => {
      const trimmed = content.trim();
      return trimmed.length > 0 ? `\n\n${trimmed}\n\n` : "";
    },
  });

  return service;
}

export function extractArticleMarkdown(
  html: string,
  context: { book: string; path: string },
): { title: string; markdown: string } {
  const $ = cheerio.load(html);

  const titleCandidates = [
    $("h1.pcs-edit-section-title").first().text(),
    $("h1").first().text(),
    $("title").first().text(),
  ];
  let title = "";
  for (const candidate of titleCandidates) {
    const cleaned = cleanTitleText(candidate);
    if (cleaned.length > 0) {
      title = cleaned;
      break;
    }
  }
  if (title.length === 0) {
    title = fallbackTitle(context.book, context.path);
  }

  $(ALWAYS_REMOVE_SELECTORS.join(", ")).remove();
  $(CHROME_SELECTORS.join(", ")).remove();

  // Keep a <header> when it wraps an article heading (e.g. MediaWiki PCS),
  // but drop generic site headers that contain no heading.
  $("header").each((_, element) => {
    if ($(element).find("h1").length === 0) {
      $(element).remove();
    }
  });

  const rootSelector = CONTENT_ROOT_SELECTORS.find(
    (selector) => $(selector).length > 0,
  );
  const root = rootSelector !== undefined ? $(rootSelector).first() : $.root();

  root.find("a[href]").each((_, element) => {
    const $link = $(element);
    const href = $link.attr("href");
    if (href === undefined) {
      return;
    }
    const resolved = resolveRelativeLink(context.book, context.path, href);
    if (resolved !== null) {
      $link.attr("href", resolved);
      $link.removeAttr("title");
    } else {
      $link.replaceWith($link.contents());
    }
  });

  root.find("img").each((_, element) => {
    const $image = $(element);
    const alt = $image.attr("alt")?.trim() ?? "";
    if (alt.length > 0) {
      $image.replaceWith($("<span></span>").text(alt).contents());
    } else {
      $image.remove();
    }
  });

  flattenComplexTables($, root);

  const rootHtml = root.html() ?? "";
  const markdown = normalizeMarkdown(createTurndownService().turndown(rootHtml));
  return { title, markdown };
}

export interface PaginateTextOptions {
  offset?: number;
  maxChars?: number;
  defaultMaxChars?: number;
}

export interface PaginatedText {
  content: string;
  totalChars: number;
  offset: number;
  returnedChars: number;
  truncated: boolean;
  nextOffset?: number;
}

export function paginateText(
  text: string,
  options: PaginateTextOptions = {},
): PaginatedText {
  const rawOffset = options.offset ?? 0;
  const safeOffset = Number.isNaN(rawOffset) ? 0 : Math.trunc(rawOffset);
  const offset = Math.min(Math.max(safeOffset, 0), text.length);

  const requestedMax = options.maxChars ?? options.defaultMaxChars ?? DEFAULT_MAX_CHARS;
  const limit = Math.max(
    1,
    Number.isFinite(requestedMax) ? Math.trunc(requestedMax) : DEFAULT_MAX_CHARS,
  );

  const content = text.slice(offset, offset + limit);
  const returnedChars = content.length;
  const truncated = offset + returnedChars < text.length;
  const result: PaginatedText = {
    content,
    totalChars: text.length,
    offset,
    returnedChars,
    truncated,
  };
  if (truncated) {
    result.nextOffset = offset + returnedChars;
  }
  return result;
}

export interface ReadArticleDeps {
  fetchFn?: FetchFn;
  timeoutMs?: number;
  defaultMaxChars?: number;
}

async function cancelResponseBody(response: Response): Promise<void> {
  const body = response.body;
  if (body === null) {
    return;
  }
  try {
    await body.cancel();
  } catch {
    // Ignore cancellation failures on already-closed or locked bodies.
  }
}

function parseContentLength(value: string | null): number | undefined {
  if (value === null) {
    return undefined;
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

export async function readArticle(
  baseUrl: string,
  options: ReadArticleOptions,
  deps: ReadArticleDeps = {},
): Promise<ReadArticleResult> {
  const target = resolveArticleTarget({
    uri: options.uri,
    book: options.book,
    path: options.path,
  });
  const requestUrl = buildContentUrl(baseUrl, target.book, target.path);
  const fetchFn = deps.fetchFn ?? fetch;
  const response = await fetchFn(requestUrl, {
    redirect: "follow",
    signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });

  if (response.status === 404) {
    await cancelResponseBody(response);
    throw new ArticleReadError(
      `Article not found (HTTP 404): ${target.uri}. Use kiwix_suggest to discover valid paths in book "${target.book}".`,
      { statusCode: 404, uri: target.uri },
    );
  }

  if (response.status < 200 || response.status >= 300) {
    await cancelResponseBody(response);
    const statusSuffix = response.statusText.trim().length > 0
      ? ` ${response.statusText.trim()}`
      : "";
    throw new ArticleReadError(
      `Failed to read ${target.uri}: HTTP ${response.status}${statusSuffix}`,
      { statusCode: response.status, uri: target.uri },
    );
  }

  const finalUrl = response.url.length > 0 ? response.url : requestUrl;
  const extracted = extractBookAndPathFromHref(finalUrl);
  const redirected =
    extracted !== null &&
    (extracted.book !== target.book || extracted.path !== target.path);

  const book = redirected && extracted !== null ? extracted.book : target.book;
  const path = redirected && extracted !== null ? extracted.path : target.path;
  const canonicalUri = redirected ? formatKiwixUri(book, path) : target.uri;
  const requestedUri = redirected ? target.uri : undefined;

  const contentType = normalizeMediaType(
    response.headers.get("content-type") ?? "",
  );
  const contentLength = parseContentLength(
    response.headers.get("content-length"),
  );

  const buildSuccess = (
    title: string,
    page: PaginatedText,
  ): ReadArticleSuccess => ({
    kind: "content",
    uri: canonicalUri,
    ...(requestedUri !== undefined ? { requestedUri } : {}),
    book,
    path,
    title,
    contentType,
    content: page.content,
    totalChars: page.totalChars,
    offset: page.offset,
    returnedChars: page.returnedChars,
    truncated: page.truncated,
    ...(page.nextOffset !== undefined ? { nextOffset: page.nextOffset } : {}),
    redirected,
  });

  const paginationOptions: PaginateTextOptions = {
    offset: options.offset,
    maxChars: options.maxChars,
    defaultMaxChars: deps.defaultMaxChars,
  };

  if (isHtmlContentType(contentType)) {
    const html = await response.text();
    const extractedArticle = extractArticleMarkdown(html, { book, path });
    const page = paginateText(extractedArticle.markdown, paginationOptions);
    return buildSuccess(extractedArticle.title, page);
  }

  if (isReadableTextContentType(contentType)) {
    const text = await response.text();
    const page = paginateText(text, paginationOptions);
    return buildSuccess(fallbackTitle(book, path), page);
  }

  await cancelResponseBody(response);
  const unsupported: ReadArticleUnsupportedMedia = {
    kind: "unsupported_media",
    uri: canonicalUri,
    ...(requestedUri !== undefined ? { requestedUri } : {}),
    book,
    path,
    contentType,
    ...(contentLength !== undefined ? { contentLength } : {}),
    url: finalUrl,
    message:
      `Article ${canonicalUri} has unsupported media type "${contentType || "unknown"}" ` +
      `and cannot be read as text (for example PDF, image, audio, video, or binary content). ` +
      `Source URL: ${finalUrl}`,
  };
  return unsupported;
}

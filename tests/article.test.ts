import { describe, expect, it, vi } from "vitest";
import {
  ArticleReadError,
  extractArticleMarkdown,
  isHtmlContentType,
  isReadableTextContentType,
  paginateText,
  readArticle,
} from "../src/article.js";
import type {
  FetchFn,
  ReadArticleSuccess,
  ReadArticleUnsupportedMedia,
} from "../src/types.js";

function responseWithUrl(
  body: BodyInit | null,
  init: ResponseInit & { url?: string },
): Response {
  const { url, ...responseInit } = init;
  const response = new Response(body, responseInit);
  if (url !== undefined) {
    Object.defineProperty(response, "url", {
      value: url,
      configurable: true,
    });
  }
  return response;
}

interface FakeResponseHandle {
  response: Response;
  cancel: ReturnType<typeof vi.fn>;
  text: ReturnType<typeof vi.fn>;
  arrayBuffer: ReturnType<typeof vi.fn>;
  json: ReturnType<typeof vi.fn>;
}

function makeFakeResponse(params: {
  url?: string;
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  body?: null;
} = {}): FakeResponseHandle {
  const cancel = vi.fn(async () => undefined);
  const text = vi.fn(async () => {
    throw new Error("text() must not be called for binary content");
  });
  const arrayBuffer = vi.fn(async () => {
    throw new Error("arrayBuffer() must not be called for binary content");
  });
  const json = vi.fn(async () => {
    throw new Error("json() must not be called for binary content");
  });
  const status = params.status ?? 200;
  const response = {
    status,
    statusText: params.statusText ?? "OK",
    ok: status >= 200 && status < 300,
    url: params.url ?? "",
    headers: new Headers(params.headers),
    body:
      params.body === null
        ? null
        : ({ cancel } as unknown as ReadableStream<Uint8Array>),
    text,
    arrayBuffer,
    json,
  } as unknown as Response;
  return { response, cancel, text, arrayBuffer, json };
}

const WIKIPEDIA_HTML = `<!doctype html>
<html>
  <head>
    <title>Water - Wikipedia</title>
  </head>
  <body>
    <div id="kiwixtoolbar">kiwix toolbar chrome</div>
    <div class="kiwix">kiwix banner chrome</div>
    <div id="mw-navigation">mediawiki navigation chrome</div>
    <div id="mw-head">mediawiki head chrome</div>
    <div id="mw-panel">mediawiki panel chrome</div>
    <div class="site-header">site header chrome</div>
    <header><h1 class="pcs-edit-section-title">Water</h1></header>
    <div id="mw-content-text">
      <div class="mw-parser-output">
        <p>Water is an <a href="Inorganic_compound">inorganic compound</a>.<style>.mw-parser-output { color: red; }</style></p>
        <div class="mw-editsection">[edit source]</div>
        <h2>Properties</h2>
        <p>
          See <a href="Water#cite_note-20">note 20</a>,
          <a href="../B/Other">other article</a>,
          <a href="https://example.org/water">external source</a>,
          <a href="javascript:void(0)">JS link</a>, and
          <a href="/skin/vector.css">skin link</a>.
        </p>
        <figure>
          <img src="../I/water_molecule.png" alt="Water molecule">
          <img src="../I/decorative.png" alt="   ">
          <figcaption>Molecule caption</figcaption>
        </figure>
        <pre><code class="language-ts">const x = 1 &lt; 2;
console.log(x);</code></pre>
        <table>
          <thead>
            <tr><th>Property</th><th>Value</th></tr>
          </thead>
          <tbody>
            <tr><td>Formula</td><td>H2O</td></tr>
          </tbody>
        </table>
        <p><del>old text</del> and <s>gone text</s></p>
        <div class="navbox">navigation box chrome</div>
        <div class="vertical-navbox">vertical navbox chrome</div>
        <div class="sistersitebox">sister site chrome</div>
        <div class="ambox">ambox chrome</div>
        <div class="metadata">metadata chrome</div>
        <div class="noprint">noprint chrome</div>
        <div class="mw-jump-link">jump link chrome</div>
        <div class="pcs-collapse-table-container">
          <div class="pcs-collapse-table-collapsed-bottom">collapsed table chrome</div>
        </div>
        <div role="navigation">role navigation chrome</div>
        <div role="banner">role banner chrome</div>
        <div role="contentinfo">role contentinfo chrome</div>
        <div aria-hidden="true">aria hidden chrome</div>
        <nav>nav element chrome</nav>
        <footer>footer element chrome</footer>
        <form>
          <input type="search" value="search">
          <button>Search</button>
          <select><option>Option</option></select>
          <textarea>textarea</textarea>
        </form>
        <script>window.__chrome = "script chrome";</script>
        <noscript>noscript chrome</noscript>
        <canvas>canvas fallback chrome</canvas>
      </div>
    </div>
  </body>
</html>`;

describe("content type helpers", () => {
  it("recognizes HTML content types", () => {
    expect(isHtmlContentType("text/html")).toBe(true);
    expect(isHtmlContentType("text/html; charset=utf-8")).toBe(true);
    expect(isHtmlContentType("  Text/HTML ; charset=UTF-8 ")).toBe(true);
    expect(isHtmlContentType("application/xhtml+xml")).toBe(true);
    expect(isHtmlContentType("application/xhtml+xml; charset=utf-8")).toBe(true);
    expect(isHtmlContentType("text/plain")).toBe(false);
    expect(isHtmlContentType("application/xml")).toBe(false);
  });

  it("recognizes readable text content types", () => {
    expect(isReadableTextContentType("text/plain")).toBe(true);
    expect(isReadableTextContentType("text/plain; charset=utf-8")).toBe(true);
    expect(isReadableTextContentType("text/markdown")).toBe(true);
    expect(isReadableTextContentType("text/csv")).toBe(true);
    expect(isReadableTextContentType("text/tab-separated-values")).toBe(true);
    expect(isReadableTextContentType("application/json")).toBe(true);
    expect(isReadableTextContentType("application/ld+json")).toBe(true);
    expect(isReadableTextContentType("application/atom+xml")).toBe(true);
    expect(isReadableTextContentType("application/xml")).toBe(true);
    expect(isReadableTextContentType("text/xml; charset=utf-8")).toBe(true);
  });

  it("rejects non-text and SVG content types", () => {
    expect(isReadableTextContentType("text/html")).toBe(false);
    expect(isReadableTextContentType("image/svg+xml")).toBe(false);
    expect(isReadableTextContentType("image/png")).toBe(false);
    expect(isReadableTextContentType("application/pdf")).toBe(false);
    expect(isReadableTextContentType("application/octet-stream")).toBe(false);
    expect(isReadableTextContentType("")).toBe(false);
  });
});

describe("extractArticleMarkdown", () => {
  it("extracts clean Markdown from Wikipedia-style HTML", () => {
    const { title, markdown } = extractArticleMarkdown(WIKIPEDIA_HTML, {
      book: "wikipedia_en_all",
      path: "wiki/Water",
    });

    expect(title).toBe("Water");
    expect(markdown).toContain("Water is an");
    expect(markdown).toContain(
      "[inorganic compound](kiwix://wikipedia_en_all/wiki/Inorganic_compound)",
    );
    expect(markdown).toContain(
      "[note 20](kiwix://wikipedia_en_all/wiki/Water#cite_note-20)",
    );
    expect(markdown).toContain(
      "[other article](kiwix://wikipedia_en_all/B/Other)",
    );
    expect(markdown).toContain("[external source](https://example.org/water)");
    expect(markdown).toContain("JS link");
    expect(markdown).not.toContain("javascript:void(0)");
    expect(markdown).toContain("skin link");
    expect(markdown).not.toContain("/skin/vector.css");

    expect(markdown).toContain("## Properties");
    expect(markdown).toContain("Water molecule");
    expect(markdown).toContain("Molecule caption");
    expect(markdown).not.toContain("water_molecule.png");
    expect(markdown).not.toContain("../I/");
    expect(markdown).not.toContain("decorative.png");

    expect(markdown).toContain("```");
    expect(markdown).toContain("const x = 1 < 2;");
    expect(markdown).not.toContain("<pre");
    expect(markdown).not.toContain("<code");

    expect(markdown).toContain("| Property");
    expect(markdown).toContain("| Formula");
    expect(markdown).toContain("H2O");

    expect(markdown).toContain("~old text~");
    expect(markdown).toContain("~gone text~");

    for (const chrome of [
      "kiwix toolbar chrome",
      "kiwix banner chrome",
      "mediawiki navigation chrome",
      "mediawiki head chrome",
      "mediawiki panel chrome",
      "site header chrome",
      "[edit source]",
      "color: red",
      "navigation box chrome",
      "vertical navbox chrome",
      "sister site chrome",
      "ambox chrome",
      "metadata chrome",
      "noprint chrome",
      "jump link chrome",
      "collapsed table chrome",
      "role navigation chrome",
      "role banner chrome",
      "role contentinfo chrome",
      "aria hidden chrome",
      "nav element chrome",
      "footer element chrome",
      "Search",
      "Option",
      "textarea",
      "script chrome",
      "noscript chrome",
      "canvas fallback chrome",
    ]) {
      expect(markdown).not.toContain(chrome);
    }
  });

  it("extracts clean Markdown from StackExchange-style HTML", () => {
    const html = `<!doctype html>
      <html>
        <head><title>How to foo? - Stack Overflow</title></head>
        <body>
          <div class="topbar">topbar chrome</div>
          <div id="left-sidebar">left sidebar chrome</div>
          <div id="sidebar">sidebar chrome</div>
          <header class="site-header">site header chrome</header>
          <div id="content">
            <div id="mainbar">
              <h1>How to foo?</h1>
              <p>Question body with <a href="../2/bar">another question</a> and <a href="/users/1">user profile</a>.</p>
              <pre><code>foo()</code></pre>
              <div class="answer"><p>Answer body</p></div>
            </div>
            <div id="content-extra">content extra marker</div>
          </div>
          <footer class="site-footer">footer chrome</footer>
        </body>
      </html>`;

    const { title, markdown } = extractArticleMarkdown(html, {
      book: "stackoverflow",
      path: "questions/1/how-to-foo",
    });

    expect(title).toBe("How to foo?");
    expect(markdown).toContain("# How to foo?");
    expect(markdown).toContain("Question body with");
    expect(markdown).toContain(
      "[another question](kiwix://stackoverflow/questions/2/bar)",
    );
    expect(markdown).toContain("user profile");
    expect(markdown).not.toContain("/users/1");
    expect(markdown).toContain("foo()");
    expect(markdown).toContain("Answer body");
    for (const chrome of [
      "topbar chrome",
      "left sidebar chrome",
      "sidebar chrome",
      "site header chrome",
      "footer chrome",
      "content extra marker",
    ]) {
      expect(markdown).not.toContain(chrome);
    }
  });

  it("selects the title with priority and falls back to path or book", () => {
    const pcsTitle = extractArticleMarkdown(
      `<html><head><title>Document title</title></head><body>
        <header><h1 class="pcs-edit-section-title">PCS Title</h1></header>
        <main><h1>Other heading</h1><p>Body</p></main>
      </body></html>`,
      { book: "book", path: "A/Page" },
    );
    expect(pcsTitle.title).toBe("PCS Title");

    const h1Title = extractArticleMarkdown(
      `<html><head><title>Document title</title></head><body><main><h1>Heading Title</h1><p>Body</p></main></body></html>`,
      { book: "book", path: "A/Page" },
    );
    expect(h1Title.title).toBe("Heading Title");

    const docTitle = extractArticleMarkdown(
      `<html><head><title>  Document Title  </title></head><body><main><p>Body</p></main></body></html>`,
      { book: "book", path: "A/Page" },
    );
    expect(docTitle.title).toBe("Document Title");

    const pathFallback = extractArticleMarkdown(
      `<html><body><article><p>Body only</p></article></body></html>`,
      { book: "my_book", path: "A/Some_Page" },
    );
    expect(pathFallback.title).toBe("Some_Page");
    expect(pathFallback.markdown).toBe("Body only");

    const bookFallback = extractArticleMarkdown(
      `<p>Root content</p>`,
      { book: "my_book", path: "" },
    );
    expect(bookFallback.title).toBe("my_book");
    expect(bookFallback.markdown).toContain("Root content");
  });

  it("keeps headers containing an h1 and removes other headers", () => {
    const { markdown } = extractArticleMarkdown(
      `<main>
        <header>generic header chrome</header>
        <header><h1>Kept Heading</h1></header>
        <p>Body text</p>
      </main>`,
      { book: "book", path: "A/Page" },
    );
    expect(markdown).toContain("# Kept Heading");
    expect(markdown).toContain("Body text");
    expect(markdown).not.toContain("generic header chrome");
  });

  it("unwraps Kiwix placeholder home links instead of emitting dead-end URIs", () => {
    const { markdown } = extractArticleMarkdown(
      `<div id="mw-content-text">
        <p>
          <a href="../home/not_yet_available">Offline copy</a>,
          <a href="/content/wiki/home/unavailable_offline">Unavailable</a>,
          <a href="../home/external_content_page">External page</a>, and
          <a href="Inorganic_compound">real article</a>.
        </p>
      </div>`,
      { book: "wiki", path: "A/Water" },
    );
    expect(markdown).not.toContain("home/not_yet_available");
    expect(markdown).not.toContain("home/unavailable_offline");
    expect(markdown).not.toContain("home/external_content");
    expect(markdown).toContain("Offline copy");
    expect(markdown).toContain("Unavailable");
    expect(markdown).toContain("External page");
    expect(markdown).toContain("[real article](kiwix://wiki/A/Inorganic_compound)");
  });

  it("flattens complex Wikipedia infobox and nested tables without leaking raw HTML", () => {
    const { markdown } = extractArticleMarkdown(
      `<div id="mw-content-text">
        <p>See <a href="Ice" title="Ice">Ice</a>.</p>
        <table class="infobox ib-chembox">
          <caption>Water (H2O)</caption>
          <tbody>
            <tr><td colspan="2" style="text-align:center">
              <table><tbody><tr><td>Ball-and-stick model</td><td>Space-filling model</td></tr></tbody></table>
            </td></tr>
            <tr><th style="background:#f8eaba">Boiling point</th><td>100 °C</td></tr>
            <tr><th><a href="IUPAC" title="IUPAC">IUPAC name</a></th><td>Oxidane</td></tr>
          </tbody>
        </table>
      </div>`,
      { book: "wiki_en", path: "Water" },
    );
    expect(markdown).not.toContain("<table");
    expect(markdown).not.toContain("<tr");
    expect(markdown).not.toContain("<td");
    expect(markdown).not.toContain("style=");
    expect(markdown).toContain("[Ice](kiwix://wiki_en/Ice)");
    expect(markdown).toContain("**Water (H2O)**");
    expect(markdown).toContain("**Boiling point**: 100 °C");
    expect(markdown).toContain("[IUPAC name](kiwix://wiki_en/IUPAC)");
    expect(markdown).toContain("Oxidane");
  });

  it("respects content root priority and structure", () => {
    const { markdown } = extractArticleMarkdown(
      `<body>
        <div id="outside">outside body text</div>
        <article>article root text</article>
        <main>main root text</main>
        <div id="mw-content-text">mw content root text</div>
      </body>`,
      { book: "book", path: "A/Page" },
    );
    expect(markdown).toContain("mw content root text");
    expect(markdown).not.toContain("main root text");
    expect(markdown).not.toContain("article root text");
    expect(markdown).not.toContain("outside body text");
  });

  it("normalizes non-breaking spaces, line endings, and excess blank lines", () => {
    const { markdown } = extractArticleMarkdown(
      `<html><body><main>
        <p>Hello&nbsp;world\r\nline</p>
        <br><br><br><br>
        <p>Second paragraph</p>
      </main></body></html>`,
      { book: "book", path: "A/Page" },
    );
    expect(markdown).not.toContain("\u00a0");
    expect(markdown).not.toMatch(/\r/);
    expect(markdown).not.toMatch(/\n{3,}/);
    expect(markdown).toBe(markdown.trim());
    expect(markdown).toContain("Hello world");
    expect(markdown).toContain("Second paragraph");
  });
});

describe("paginateText", () => {
  it("paginates with offset and maxChars", () => {
    const text = "0123456789";
    expect(paginateText(text, { offset: 0, maxChars: 4 })).toEqual({
      content: "0123",
      totalChars: 10,
      offset: 0,
      returnedChars: 4,
      truncated: true,
      nextOffset: 4,
    });
    expect(paginateText(text, { offset: 4, maxChars: 4 })).toEqual({
      content: "4567",
      totalChars: 10,
      offset: 4,
      returnedChars: 4,
      truncated: true,
      nextOffset: 8,
    });
    expect(paginateText(text, { offset: 8, maxChars: 4 })).toEqual({
      content: "89",
      totalChars: 10,
      offset: 8,
      returnedChars: 2,
      truncated: false,
      nextOffset: undefined,
    });
  });

  it("clamps offsets and enforces minimum and default limits", () => {
    expect(paginateText("abcdef", { offset: -5, maxChars: 3 })).toMatchObject({
      content: "abc",
      offset: 0,
    });
    expect(paginateText("abcdef", { offset: 99, maxChars: 3 })).toMatchObject({
      content: "",
      offset: 6,
      returnedChars: 0,
      truncated: false,
    });
    expect(paginateText("abcdef", { maxChars: 0 })).toMatchObject({
      content: "a",
      returnedChars: 1,
      truncated: true,
      nextOffset: 1,
    });
    expect(
      paginateText("abcdef", { maxChars: -4, offset: 2 }),
    ).toMatchObject({
      content: "c",
      offset: 2,
    });
    expect(paginateText("abcdef", { defaultMaxChars: 2 })).toMatchObject({
      content: "ab",
      truncated: true,
      nextOffset: 2,
    });
    expect(paginateText("abcdef", { maxChars: 2, defaultMaxChars: 5 })).toMatchObject({
      content: "ab",
    });
  });

  it("defaults to 20000 characters", () => {
    const text = "a".repeat(20005);
    const result = paginateText(text);
    expect(result.content).toHaveLength(20000);
    expect(result.totalChars).toBe(20005);
    expect(result.truncated).toBe(true);
    expect(result.nextOffset).toBe(20000);
  });
});

describe("readArticle", () => {
  it("reads HTML articles, rewrites links, and reports content", async () => {
    const fetchFn = vi.fn(async () =>
      responseWithUrl(
        `<html><body>
          <header><h1 class="pcs-edit-section-title">Guide</h1></header>
          <div id="mw-content-text">
            <p>Hello <a href="Next_Page">next</a>.</p>
            <img src="../I/diagram.png" alt="Diagram">
          </div>
        </body></html>`,
        {
          status: 200,
          headers: { "content-type": "TEXT/HTML; charset=UTF-8" },
          url: "http://kiwix.test/content/wiki/wiki/Guide",
        },
      ),
    );

    const result = await readArticle(
      "http://kiwix.test/",
      { book: "wiki", path: "wiki/Guide" },
      { fetchFn: fetchFn as unknown as FetchFn },
    );

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchFn.mock.calls[0]!;
    expect(calledUrl).toBe("http://kiwix.test/content/wiki/wiki/Guide");
    expect(calledInit?.redirect).toBe("follow");
    expect(calledInit?.signal).toBeInstanceOf(AbortSignal);

    const expectedContent = "Hello [next](kiwix://wiki/wiki/Next_Page).\n\nDiagram";
    expect(result).toMatchObject({
      kind: "content",
      uri: "kiwix://wiki/wiki/Guide",
      book: "wiki",
      path: "wiki/Guide",
      title: "Guide",
      contentType: "text/html",
      content: expectedContent,
      totalChars: expectedContent.length,
      offset: 0,
      returnedChars: expectedContent.length,
      truncated: false,
      redirected: false,
    });
    const success = result as ReadArticleSuccess;
    expect(success.nextOffset).toBeUndefined();
    expect(success.requestedUri).toBeUndefined();
  });

  it("reads plain text and JSON payloads", async () => {
    const textBody = "Hello plain text\nsecond line";
    const textFetch = vi.fn(async () =>
      new Response(textBody, {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      }),
    );
    const textResult = await readArticle(
      "http://kiwix.test",
      { book: "notes", path: "docs/readme.txt" },
      { fetchFn: textFetch as unknown as FetchFn },
    );
    expect(textResult).toMatchObject({
      kind: "content",
      uri: "kiwix://notes/docs/readme.txt",
      book: "notes",
      path: "docs/readme.txt",
      title: "readme.txt",
      contentType: "text/plain",
      content: textBody,
      totalChars: textBody.length,
      offset: 0,
      returnedChars: textBody.length,
      truncated: false,
      redirected: false,
    });
    expect((textResult as ReadArticleSuccess).requestedUri).toBeUndefined();

    const jsonBody = '{"answer":42,"nested":{"ok":true}}';
    const jsonFetch = vi.fn(async () =>
      new Response(jsonBody, {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const jsonResult = await readArticle(
      "http://kiwix.test",
      { uri: "kiwix://data/app/config.json" },
      { fetchFn: jsonFetch as unknown as FetchFn },
    );
    expect(jsonResult).toMatchObject({
      kind: "content",
      uri: "kiwix://data/app/config.json",
      book: "data",
      path: "app/config.json",
      title: "config.json",
      contentType: "application/json",
      content: jsonBody,
      totalChars: jsonBody.length,
      truncated: false,
      redirected: false,
    });
  });

  it("supports paginated reads through the final chunk", async () => {
    const text = "abcdefghij";
    const fetchFn = vi.fn(async () =>
      new Response(text, {
        status: 200,
        headers: { "content-type": "text/plain" },
      }),
    );
    const baseUrl = "http://kiwix.test";

    const first = await readArticle(
      baseUrl,
      { book: "book", path: "A/letters.txt", maxChars: 4 },
      { fetchFn: fetchFn as unknown as FetchFn, defaultMaxChars: 100 },
    );
    expect(first).toMatchObject({
      kind: "content",
      content: "abcd",
      totalChars: 10,
      offset: 0,
      returnedChars: 4,
      truncated: true,
      nextOffset: 4,
    });

    const second = await readArticle(
      baseUrl,
      { book: "book", path: "A/letters.txt", offset: 4, maxChars: 4 },
      { fetchFn: fetchFn as unknown as FetchFn, defaultMaxChars: 100 },
    );
    expect(second).toMatchObject({
      content: "efgh",
      totalChars: 10,
      offset: 4,
      returnedChars: 4,
      truncated: true,
      nextOffset: 8,
    });

    const final = await readArticle(
      baseUrl,
      { book: "book", path: "A/letters.txt", offset: 8, maxChars: 4 },
      { fetchFn: fetchFn as unknown as FetchFn, defaultMaxChars: 100 },
    );
    expect(final).toMatchObject({
      content: "ij",
      totalChars: 10,
      offset: 8,
      returnedChars: 2,
      truncated: false,
    });
    expect((final as ReadArticleSuccess).nextOffset).toBeUndefined();

    const defaulted = await readArticle(
      baseUrl,
      { book: "book", path: "A/letters.txt", offset: 4 },
      { fetchFn: fetchFn as unknown as FetchFn, defaultMaxChars: 3 },
    );
    expect(defaulted).toMatchObject({
      content: "efg",
      offset: 4,
      returnedChars: 3,
      truncated: true,
      nextOffset: 7,
    });
  });

  it("handles redirects by updating the canonical URI and link resolution", async () => {
    const fetchFn = vi.fn(async () =>
      responseWithUrl(
        `<html><body>
          <header><h1 class="pcs-edit-section-title">New Page</h1></header>
          <div id="mw-content-text">
            <p>See <a href="Relative_link">relative</a> and <a href="../A/Old">old</a>.</p>
          </div>
        </body></html>`,
        {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
          url: "http://kiwix.test/content/wiki/B/New_page",
        },
      ),
    );

    const result = await readArticle(
      "http://kiwix.test",
      { uri: "kiwix://wiki/A/Old" },
      { fetchFn: fetchFn as unknown as FetchFn },
    );

    expect(fetchFn.mock.calls[0]![0]).toBe(
      "http://kiwix.test/content/wiki/A/Old",
    );
    expect(result).toMatchObject({
      kind: "content",
      uri: "kiwix://wiki/B/New_page",
      requestedUri: "kiwix://wiki/A/Old",
      book: "wiki",
      path: "B/New_page",
      title: "New Page",
      contentType: "text/html",
      redirected: true,
    });
    const success = result as ReadArticleSuccess;
    expect(success.content).toContain(
      "[relative](kiwix://wiki/B/Relative_link)",
    );
    expect(success.content).toContain("[old](kiwix://wiki/A/Old)");
  });

  it("updates the book when redirected to a different book", async () => {
    const fetchFn = vi.fn(async () =>
      responseWithUrl(
        `<html><body><main>
          <h1>Final</h1>
          <p>Child link <a href="Child">child</a>.</p>
        </main></body></html>`,
        {
          status: 200,
          headers: { "content-type": "text/html" },
          url: "http://kiwix.test/content/other_book/C/Final",
        },
      ),
    );

    const result = await readArticle(
      "http://kiwix.test",
      { book: "old_book", path: "A/Start" },
      { fetchFn: fetchFn as unknown as FetchFn },
    );

    expect(result).toMatchObject({
      kind: "content",
      uri: "kiwix://other_book/C/Final",
      requestedUri: "kiwix://old_book/A/Start",
      book: "other_book",
      path: "C/Final",
      title: "Final",
      redirected: true,
    });
    const success = result as ReadArticleSuccess;
    expect(success.content).toContain(
      "[child](kiwix://other_book/C/Child)",
    );
  });

  it("returns unsupported_media for PDF without decoding the body", async () => {
    const { response, cancel, text, arrayBuffer, json } = makeFakeResponse({
      status: 200,
      url: "http://kiwix.test/content/files/docs/guide.pdf",
      headers: {
        "content-type": "application/pdf",
        "content-length": "2048",
      },
    });
    const fetchFn = vi.fn(async () => response);

    const result = await readArticle(
      "http://kiwix.test",
      { book: "files", path: "docs/guide.pdf" },
      { fetchFn: fetchFn as unknown as FetchFn },
    );

    expect(result.kind).toBe("unsupported_media");
    expect(result).toMatchObject({
      kind: "unsupported_media",
      uri: "kiwix://files/docs/guide.pdf",
      book: "files",
      path: "docs/guide.pdf",
      contentType: "application/pdf",
      contentLength: 2048,
      url: "http://kiwix.test/content/files/docs/guide.pdf",
    });
    const unsupported = result as ReadArticleUnsupportedMedia;
    expect(unsupported.message).toContain("application/pdf");
    expect(text).not.toHaveBeenCalled();
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("returns unsupported_media for images without a content-length", async () => {
    const { response, cancel, text } = makeFakeResponse({
      status: 200,
      url: "http://kiwix.test/content/files/images/photo.png",
      headers: { "content-type": "image/png; charset=binary" },
    });
    const fetchFn = vi.fn(async () => response);

    const result = await readArticle(
      "http://kiwix.test",
      { book: "files", path: "images/photo.png" },
      { fetchFn: fetchFn as unknown as FetchFn },
    );

    expect(result).toMatchObject({
      kind: "unsupported_media",
      uri: "kiwix://files/images/photo.png",
      contentType: "image/png",
      url: "http://kiwix.test/content/files/images/photo.png",
    });
    expect(result.kind === "unsupported_media" && result.contentLength).toBeUndefined();
    expect(text).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("cancels the body and throws ArticleReadError mentioning kiwix_suggest on 404", async () => {
    const { response, cancel, text } = makeFakeResponse({
      status: 404,
      statusText: "Not Found",
      headers: { "content-type": "text/plain" },
    });
    const fetchFn = vi.fn(async () => response);

    const error = await readArticle(
      "http://kiwix.test",
      { book: "wiki", path: "A/Missing" },
      { fetchFn: fetchFn as unknown as FetchFn },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ArticleReadError);
    const readError = error as ArticleReadError;
    expect(readError.name).toBe("ArticleReadError");
    expect(readError.statusCode).toBe(404);
    expect(readError.uri).toBe("kiwix://wiki/A/Missing");
    expect(readError.message).toContain("kiwix_suggest");
    expect(readError.message).toContain("wiki");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(text).not.toHaveBeenCalled();
  });

  it("cancels the body and throws ArticleReadError with status on 500", async () => {
    const { response, cancel, text } = makeFakeResponse({
      status: 500,
      statusText: "Internal Server Error",
      headers: { "content-type": "text/html" },
    });
    const fetchFn = vi.fn(async () => response);

    const error = await readArticle(
      "http://kiwix.test",
      { book: "wiki", path: "A/Broken" },
      { fetchFn: fetchFn as unknown as FetchFn },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ArticleReadError);
    const readError = error as ArticleReadError;
    expect(readError.name).toBe("ArticleReadError");
    expect(readError.statusCode).toBe(500);
    expect(readError.uri).toBe("kiwix://wiki/A/Broken");
    expect(readError.message).toContain("500");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(text).not.toHaveBeenCalled();
  });
});

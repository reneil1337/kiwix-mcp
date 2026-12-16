import { describe, expect, it } from "vitest";
import {
  classifySearchError,
  parseIntegerWithSeparators,
  parseSearchHtml,
} from "../src/search-parser.js";

describe("parseIntegerWithSeparators", () => {
  it("parses comma, space, period, and plain integer formats", () => {
    expect(parseIntegerWithSeparators("3,498")).toBe(3498);
    expect(parseIntegerWithSeparators("19 332")).toBe(19332);
    expect(parseIntegerWithSeparators("19.332")).toBe(19332);
    expect(parseIntegerWithSeparators("42")).toBe(42);
  });

  it("handles repeated separators and surrounding whitespace", () => {
    expect(parseIntegerWithSeparators(" 1,234,567 ")).toBe(1234567);
    expect(parseIntegerWithSeparators("1.234.567")).toBe(1234567);
    expect(parseIntegerWithSeparators("1 234 567")).toBe(1234567);
    expect(parseIntegerWithSeparators("19\u00a0332")).toBe(19332);
  });

  it("returns undefined for non-integer and invalid inputs", () => {
    expect(parseIntegerWithSeparators("")).toBeUndefined();
    expect(parseIntegerWithSeparators("   ")).toBeUndefined();
    expect(parseIntegerWithSeparators("abc")).toBeUndefined();
    expect(parseIntegerWithSeparators("1-3")).toBeUndefined();
    expect(parseIntegerWithSeparators("123abc")).toBeUndefined();
    expect(parseIntegerWithSeparators("999999999999999999999999")).toBeUndefined();
  });
});

describe("parseSearchHtml", () => {
  const successFixture = `
<body bgcolor="white">
  <div class="header">
    Results <b>1-3</b> of <b>3,498</b> for <b>"water"</b>
  </div>
  <div class="results">
    <ul>
      <li>
        <a href="/content/wikipedia_en_for_schools_maxi_2024-08/A/Water">
          Water
        </a>
        <cite>...also called "<b>water</b>" at standard temperature...</cite>
        <div class="book-title">from Wikipedia for Schools (NEW)</div>
        <div class="informations">19,332 words</div>
      </li>
    </ul>
  </div>
</body>
`;

  it("parses a successful response with hits and header range", () => {
    const result = parseSearchHtml(successFixture);

    expect(result.totalResults).toBe(3498);
    expect(result.rangeStart).toBe(1);
    expect(result.rangeEnd).toBe(3);
    expect(result.hits).toEqual([
      {
        book: "wikipedia_en_for_schools_maxi_2024-08",
        path: "A/Water",
        title: "Water",
        snippet: '...also called "water" at standard temperature...',
        bookTitle: "Wikipedia for Schools (NEW)",
        wordCount: 19332,
        uri: "kiwix://wikipedia_en_for_schools_maxi_2024-08/A/Water",
        rankInBook: 1,
      },
    ]);
  });

  it("parses zero-hit responses", () => {
    const zeroFixture = `
<body bgcolor="white">
  <div class="header">
    No results were found for <b>"water"</b>
  </div>
  <div class="results"><ul></ul></div>
</body>
`;
    const result = parseSearchHtml(zeroFixture);
    expect(result).toEqual({ hits: [], totalResults: 0 });
    expect(result.rangeStart).toBeUndefined();
    expect(result.rangeEnd).toBeUndefined();
  });

  it("parses headers without <b> tags via text fallback", () => {
    const fixture = `
<div class="header">Results 1-2 of 19 332 for "water"</div>
<div class="results">
  <ul>
    <li><a href="/content/book/A/One">One</a></li>
    <li><a href="/content/book/A/Two">Two</a></li>
  </ul>
</div>
`;
    const result = parseSearchHtml(fixture);
    expect(result.totalResults).toBe(19332);
    expect(result.rangeStart).toBe(1);
    expect(result.rangeEnd).toBe(2);
  });

  it("defaults totalResults to extracted hits when header is missing", () => {
    const fixture = `
<div class="results">
  <ul>
    <li><a href="/content/book/A/One">One</a></li>
  </ul>
</div>
`;
    const result = parseSearchHtml(fixture);
    expect(result.totalResults).toBe(1);
    expect(result.hits).toHaveLength(1);
    expect(result.rangeStart).toBeUndefined();
    expect(result.rangeEnd).toBeUndefined();
  });

  it("resolves relative hrefs against fallbackBookId and assigns sequential ranks", () => {
    const fixture = `
<div class="header">Results <b>1-2</b> of <b>2</b> for <b>"lake"</b></div>
<div class="results">
  <ul>
    <li>
      <a href="A/Lake">Lake</a>
      <cite>First hit</cite>
    </li>
    <li>
      <a href="/A/Water_Lilies">Water Lilies</a>
      <cite>Second hit</cite>
    </li>
  </ul>
</div>
`;
    const result = parseSearchHtml(fixture, "custom_book");
    expect(result.hits).toHaveLength(2);
    expect(result.hits[0]).toMatchObject({
      book: "custom_book",
      path: "A/Lake",
      title: "Lake",
      uri: "kiwix://custom_book/A/Lake",
      rankInBook: 1,
    });
    expect(result.hits[1]).toMatchObject({
      book: "custom_book",
      path: "A/Water_Lilies",
      title: "Water Lilies",
      uri: "kiwix://custom_book/A/Water_Lilies",
      rankInBook: 2,
    });
  });

  it("supports .results li fallback and URL-encoded paths", () => {
    const fixture = `
<div class="header">Results <b>1-1</b> of <b>1</b> for <b>"cafe"</b></div>
<div class="results">
  <div class="result-row">
    <li>
      <a href="/content/wikipedia_en_all_maxi_2024-01/A/Caf%C3%A9%20au_lait">Caf&eacute; au lait</a>
      <cite>Encyclop&eacute;die</cite>
    </li>
  </div>
</div>
`;
    const result = parseSearchHtml(fixture);
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]).toMatchObject({
      book: "wikipedia_en_all_maxi_2024-01",
      path: "A/Café au_lait",
      title: "Café au lait",
      snippet: "Encyclopédie",
      uri: "kiwix://wikipedia_en_all_maxi_2024-01/A/Café au_lait",
      rankInBook: 1,
    });
  });

  it("handles missing cite, missing informations, missing book-title, entities, and nbsp", () => {
    const fixture = `
<div class="header">Results <b>1-4</b> of <b>4</b> for <b>"ice"</b></div>
<div class="results">
  <ul>
    <li>
      <a href="/content/book/A/Ice"></a>
      <cite>&nbsp;&quot;ice&quot; &amp; &nbsp; snow......</cite>
    </li>
    <li>
      <a href="/content/book/A/Steam">  Steam&nbsp;Engine  </a>
      <div class="book-title">FROM Steam Book</div>
      <div class="informations">19 332 words</div>
    </li>
    <li>
      <a href="/content/book/A/Frost">Frost</a>
      <div class="book-title">from </div>
    </li>
    <li>
      <a href="javascript:void(0)">Bad link</a>
    </li>
  </ul>
</div>
`;
    const result = parseSearchHtml(fixture);
    expect(result.hits).toHaveLength(3);

    expect(result.hits[0]).toEqual({
      book: "book",
      path: "A/Ice",
      title: "Ice",
      snippet: '"ice" & snow...',
      uri: "kiwix://book/A/Ice",
      rankInBook: 1,
    });
    expect(result.hits[0]?.bookTitle).toBeUndefined();
    expect(result.hits[0]?.wordCount).toBeUndefined();

    expect(result.hits[1]).toEqual({
      book: "book",
      path: "A/Steam",
      title: "Steam Engine",
      snippet: "",
      bookTitle: "Steam Book",
      wordCount: 19332,
      uri: "kiwix://book/A/Steam",
      rankInBook: 2,
    });

    expect(result.hits[2]).toEqual({
      book: "book",
      path: "A/Frost",
      title: "Frost",
      snippet: "",
      uri: "kiwix://book/A/Frost",
      rankInBook: 3,
    });
    expect(result.hits[2]?.bookTitle).toBeUndefined();
    expect(result.hits[2]?.wordCount).toBeUndefined();
  });

  it("decodes HTML entities and strips inline tags from titles and metadata", () => {
    const fixture = `
<div class="header">Results <b>1-2</b> of <b>2</b> for <b>"lactic"</b></div>
<div class="results">
  <ul>
    <li>
      <a href="/content/wiki/A/Page_One">&amp;lt;i&amp;gt;Limosilactobacillus pontis&amp;lt;/i&amp;gt;</a>
      <cite>...&amp;lt;b&amp;gt;bold&amp;lt;/b&amp;gt; &amp;amp; entities...</cite>
      <div class="book-title">from &amp;lt;em&amp;gt;Wiki&amp;amp;Co&amp;lt;/em&amp;gt;</div>
    </li>
    <li>
      <a href="/content/wiki/A/Page_Two">&lt;i&gt;Short &amp; Sweet&lt;/i&gt;</a>
    </li>
  </ul>
</div>
`;
    const result = parseSearchHtml(fixture);
    expect(result.hits[0]?.title).toBe("Limosilactobacillus pontis");
    expect(result.hits[0]?.snippet).toBe("...<b>bold</b> & entities...");
    expect(result.hits[0]?.bookTitle).toBe("Wiki&Co");
    expect(result.hits[1]?.title).toBe("Short & Sweet");
  });

  it("skips entries without a usable href", () => {
    const fixture = `
<div class="results">
  <ul>
    <li><span>No link here</span></li>
    <li><a href="/content/book/A/First">First</a></li>
    <li><a>Missing href</a></li>
    <li><a href="/content/book/A/Second">Second</a></li>
  </ul>
</div>
`;
    const result = parseSearchHtml(fixture);
    expect(result.hits.map((hit) => [hit.path, hit.rankInBook])).toEqual([
      ["A/First", 1],
      ["A/Second", 2],
    ]);
    expect(result.totalResults).toBe(2);
  });
});

describe("classifySearchError", () => {
  it("classifies the non-indexed book response as no_index", () => {
    const body = `<body><h1>Not Found</h1><p>The fulltext search engine is not available for this content.</p></body>`;
    const result = classifySearchError(404, body);
    expect(result.status).toBe("no_index");
    expect(result.message).toContain("Not Found");
    expect(result.message).toContain(
      "The fulltext search engine is not available for this content.",
    );
  });

  it("classifies the multi-language book error as multilang_unsupported", () => {
    const body = `
<body>
  <h1>Invalid request</h1>
  <p>The requested URL "/search?content=a&content=b" is not a valid request.</p>
  <p>Two or more books in different languages would participate in search, which may lead to confusing results.</p>
</body>
`;
    const result = classifySearchError(400, body);
    expect(result.status).toBe("multilang_unsupported");
    expect(result.message).toContain("Invalid request");
    expect(result.message).toContain(
      "Two or more books in different languages would participate in search",
    );
  });

  it("classifies the unknown book error as not_found", () => {
    const body = `
<body>
  <h1>Invalid request</h1>
  <p>The requested URL "/search?content=nonexistent_book" is not a valid request.</p>
  <p>No such book: nonexistent_book</p>
</body>
`;
    const result = classifySearchError(400, body);
    expect(result.status).toBe("not_found");
    expect(result.message).toContain("No such book: nonexistent_book");
  });

  it("treats an unclassified 404 as no_index with a clear reason", () => {
    const result = classifySearchError(404, "<body><h1>Not Found</h1></body>");
    expect(result.status).toBe("no_index");
    expect(result.message).toContain("Not Found");
    expect(result.message).toMatch(/fulltext search index/i);
  });

  it("handles 404 plain-text responses as no_index", () => {
    const result = classifySearchError(404, "Not Found");
    expect(result.status).toBe("no_index");
    expect(result.message).toContain("Not Found");
    expect(result.message).toMatch(/fulltext search index/i);
  });

  it("handles non-HTML error responses", () => {
    expect(classifySearchError(500, "Internal Server Error")).toEqual({
      status: "error",
      message: "Internal Server Error",
    });
    expect(classifySearchError(503, "   ")).toEqual({
      status: "error",
      message: "HTTP 503",
    });
    expect(
      classifySearchError(500, "The fulltext search engine is not available"),
    ).toEqual({
      status: "no_index",
      message: "The fulltext search engine is not available",
    });
  });

  it("skips script and style content when extracting readable error text", () => {
    const body = `
<html>
  <head>
    <style>.hidden { content: "fulltext search engine is not available"; }</style>
    <script>const msg = "No such book: fake";</script>
  </head>
  <body>
    <h1>Oops</h1>
    <p>Something broke while searching.</p>
  </body>
</html>
`;
    const result = classifySearchError(500, body);
    expect(result).toEqual({
      status: "error",
      message: "Oops Something broke while searching.",
    });
  });

  it("falls back to stripped body text when no h1 or p exists", () => {
    const body = `<html><head><script>var x = 1;</script></head><body><div>Plain failure &amp; details</div></body></html>`;
    const result = classifySearchError(502, body);
    expect(result).toEqual({
      status: "error",
      message: "Plain failure & details",
    });
  });
});

import { describe, expect, it } from "vitest";
import {
  UriError,
  buildContentUrl,
  decodeHtmlEntities,
  extractBookAndPathFromHref,
  formatKiwixUri,
  isKiwixPlaceholderPath,
  normalizeArticlePath,
  parseKiwixUri,
  resolveArticleTarget,
  resolveRelativeLink,
} from "../src/uri.js";

describe("decodeHtmlEntities", () => {
  it("decodes standard named entities", () => {
    expect(decodeHtmlEntities("A/&apos;Water_Lilies&apos;")).toBe("A/'Water_Lilies'");
    expect(decodeHtmlEntities("&amp;&lt;&gt;&quot;&#39;")).toBe("&<>\"'");
    expect(decodeHtmlEntities("&nbsp;&ndash;&mdash;&hellip;")).toBe("\u00A0\u2013\u2014\u2026");
  });

  it("decodes numeric decimal and hex entities", () => {
    expect(decodeHtmlEntities("&#65;&#x42;&#x1F4A7;")).toBe("AB\u{1F4A7}");
    expect(decodeHtmlEntities("&#x27;quoted&#x27;")).toBe("'quoted'");
  });

  it("leaves invalid entities and codepoints intact", () => {
    expect(decodeHtmlEntities("&unknown; &#0; &#xD800; &#x110000; &#xZZ;")).toBe(
      "&unknown; &#0; &#xD800; &#x110000; &#xZZ;",
    );
  });

  it("does not double-decode a single pass", () => {
    expect(decodeHtmlEntities("&amp;lt;")).toBe("&lt;");
  });
});

describe("normalizeArticlePath", () => {
  it("strips leading and redundant slashes", () => {
    expect(normalizeArticlePath("///A//Water")).toBe("A/Water");
    expect(normalizeArticlePath("A/Water/")).toBe("A/Water");
  });

  it("normalizes dot segments", () => {
    expect(normalizeArticlePath("A/./Water")).toBe("A/Water");
    expect(normalizeArticlePath("A/B/../Water")).toBe("A/Water");
    expect(normalizeArticlePath(".")).toBe("");
  });

  it("preserves empty paths for book roots", () => {
    expect(normalizeArticlePath("")).toBe("");
    expect(normalizeArticlePath("/")).toBe("");
    expect(normalizeArticlePath("///")).toBe("");
  });

  it("rejects traversal past the root", () => {
    expect(() => normalizeArticlePath("../Water")).toThrow(UriError);
    expect(() => normalizeArticlePath("A/../../Water")).toThrow(UriError);
  });
});

describe("formatKiwixUri", () => {
  it("formats clean URIs and book roots", () => {
    expect(formatKiwixUri("my_book", "/A//Water")).toBe("kiwix://my_book/A/Water");
    expect(formatKiwixUri("my_book", "")).toBe("kiwix://my_book/");
    expect(formatKiwixUri("my_book", "/")).toBe("kiwix://my_book/");
  });

  it("decodes percent-encoding and normalizes dots", () => {
    expect(formatKiwixUri("my_book", "A/Water%20Lilies")).toBe("kiwix://my_book/A/Water Lilies");
    expect(formatKiwixUri("my_book", "A/B/../Water")).toBe("kiwix://my_book/A/Water");
  });

  it("appends non-empty fragments", () => {
    expect(formatKiwixUri("my_book", "A/Water", "section")).toBe(
      "kiwix://my_book/A/Water#section",
    );
    expect(formatKiwixUri("my_book", "A/Water", "")).toBe("kiwix://my_book/A/Water");
    expect(formatKiwixUri("my_book", "", "top")).toBe("kiwix://my_book/#top");
  });

  it("validates the book id", () => {
    expect(() => formatKiwixUri("", "A/Water")).toThrow(UriError);
    expect(() => formatKiwixUri("bad/book", "A/Water")).toThrow(UriError);
    expect(() => formatKiwixUri("bad book", "A/Water")).toThrow(UriError);
  });

  it("rejects traversal paths", () => {
    expect(() => formatKiwixUri("my_book", "A/../../secret")).toThrow(UriError);
  });

  it("escapes URI-delimiting path characters defensively", () => {
    expect(formatKiwixUri("my_book", "A/C%23")).toBe("kiwix://my_book/A/C%23");
    expect(formatKiwixUri("my_book", "A/What%3F")).toBe("kiwix://my_book/A/What%3F");
  });
});

describe("parseKiwixUri", () => {
  it("parses book, path, and optional fragment", () => {
    expect(parseKiwixUri("kiwix://my_book/A/Water")).toEqual({
      uri: "kiwix://my_book/A/Water",
      book: "my_book",
      path: "A/Water",
    });
    expect(parseKiwixUri("kiwix://my_book/A/Water#sec")).toEqual({
      uri: "kiwix://my_book/A/Water#sec",
      book: "my_book",
      path: "A/Water",
      fragment: "sec",
    });
  });

  it("supports book roots, trailing slashes, and empty paths", () => {
    expect(parseKiwixUri("kiwix://my_book").path).toBe("");
    expect(parseKiwixUri("kiwix://my_book").uri).toBe("kiwix://my_book/");
    expect(parseKiwixUri("kiwix://my_book/").path).toBe("");
    expect(parseKiwixUri("kiwix://my_book/A/Water/").path).toBe("A/Water");
  });

  it("strips queries and normalizes duplicate slashes and dots", () => {
    const parsed = parseKiwixUri("kiwix://my_book//A/./Water?print=1#sec");
    expect(parsed.path).toBe("A/Water");
    expect(parsed.fragment).toBe("sec");
    expect(parsed.uri).toBe("kiwix://my_book/A/Water#sec");
  });

  it("percent-decodes paths safely", () => {
    expect(parseKiwixUri("kiwix://my_book/A/Water%20Lilies").path).toBe("A/Water Lilies");
    expect(parseKiwixUri("kiwix://my_book/A/100%").path).toBe("A/100%");
    expect(parseKiwixUri("kiwix://my_book/A/100%ZZ").path).toBe("A/100%ZZ");
  });

  it("throws UriError for bad schemes, missing books, and traversal", () => {
    expect(() => parseKiwixUri("https://example.org/content/book/A")).toThrow(UriError);
    expect(() => parseKiwixUri("kiwix:///A/Water")).toThrow(UriError);
    expect(() => parseKiwixUri("kiwix://")).toThrow(UriError);
    expect(() => parseKiwixUri("kiwix://my_book/A/../../secret")).toThrow(UriError);
    expect(() => parseKiwixUri("kiwix://my_book/A/%2e%2e/%2e%2e/secret")).toThrow(UriError);
  });
});

describe("resolveArticleTarget", () => {
  it("resolves from URI", () => {
    expect(resolveArticleTarget({ uri: "kiwix://my_book/A/Water#sec" })).toEqual({
      uri: "kiwix://my_book/A/Water#sec",
      book: "my_book",
      path: "A/Water",
      fragment: "sec",
    });
  });

  it("resolves from book and path", () => {
    expect(resolveArticleTarget({ book: "my_book", path: "/A//Water" })).toEqual({
      uri: "kiwix://my_book/A/Water",
      book: "my_book",
      path: "A/Water",
    });
    expect(resolveArticleTarget({ book: "my_book" })).toEqual({
      uri: "kiwix://my_book/",
      book: "my_book",
      path: "",
    });
  });

  it("rejects mismatched book and missing inputs", () => {
    expect(() =>
      resolveArticleTarget({ uri: "kiwix://my_book/A/Water", book: "other_book" }),
    ).toThrow(UriError);
    expect(resolveArticleTarget({ uri: "kiwix://my_book/A/Water", book: "my_book" }).book).toBe(
      "my_book",
    );
    expect(() => resolveArticleTarget({})).toThrow(UriError);
    expect(() => resolveArticleTarget({ uri: "" })).toThrow(UriError);
    expect(() => resolveArticleTarget({ book: "" })).toThrow(UriError);
    expect(() => resolveArticleTarget({ book: "my_book", path: "../secret" })).toThrow(UriError);
  });
});

describe("buildContentUrl", () => {
  const base = "http://kiwix.example:7272";

  it("strips trailing slashes and builds content URLs", () => {
    expect(buildContentUrl(`${base}/`, "my_book", "A/Water")).toBe(
      `${base}/content/my_book/A/Water`,
    );
    expect(buildContentUrl(`${base}///`, "my_book", "/A//Water")).toBe(
      `${base}/content/my_book/A/Water`,
    );
  });

  it("handles empty paths", () => {
    expect(buildContentUrl(base, "my_book", "")).toBe(`${base}/content/my_book/`);
    expect(buildContentUrl(base, "my_book", "/")).toBe(`${base}/content/my_book/`);
  });

  it("encodes quotes, spaces, and unicode while preserving separators", () => {
    expect(buildContentUrl(base, "my_book", "A/'Water_Lilies'")).toBe(
      `${base}/content/my_book/A/%27Water_Lilies%27`,
    );
    expect(buildContentUrl(base, "my_book", "A/Water Lilies")).toBe(
      `${base}/content/my_book/A/Water%20Lilies`,
    );
    expect(buildContentUrl(base, "my_book", "A/Caf\u00e9")).toBe(
      `${base}/content/my_book/A/Caf%C3%A9`,
    );
    expect(buildContentUrl(base, "my_book", "A/B/C")).toBe(`${base}/content/my_book/A/B/C`);
  });

  it("avoids double-encoding existing percent escapes", () => {
    expect(buildContentUrl(base, "my_book", "A/Water%20Lilies")).toBe(
      `${base}/content/my_book/A/Water%20Lilies`,
    );
    expect(buildContentUrl(base, "my_book", "A/%27Water_Lilies%27")).toBe(
      `${base}/content/my_book/A/%27Water_Lilies%27`,
    );
  });

  it("normalizes dot segments and rejects traversal", () => {
    expect(buildContentUrl(base, "my_book", "A/./B/../C")).toBe(
      `${base}/content/my_book/A/C`,
    );
    expect(() => buildContentUrl(base, "my_book", "../secret")).toThrow(UriError);
    expect(() => buildContentUrl(base, "my_book", "A/%2e%2e/%2e%2e/secret")).toThrow(UriError);
  });

  it("encodes the book id", () => {
    expect(buildContentUrl(base, "my book", "A/Water")).toBe(
      `${base}/content/my%20book/A/Water`,
    );
  });
});

describe("extractBookAndPathFromHref", () => {
  const base = "http://kiwix.example:7272";

  it("extracts from full URLs and root-relative paths", () => {
    expect(extractBookAndPathFromHref(`${base}/content/my_book/A/Water#sec`)).toEqual({
      book: "my_book",
      path: "A/Water",
      fragment: "sec",
    });
    expect(extractBookAndPathFromHref(`${base}/content/my_book/A/Water?q=1`)).toEqual({
      book: "my_book",
      path: "A/Water",
    });
    expect(extractBookAndPathFromHref("/content/my_book/A/Water")).toEqual({
      book: "my_book",
      path: "A/Water",
    });
  });

  it("handles book roots with or without trailing slash", () => {
    expect(extractBookAndPathFromHref("/content/my_book")).toEqual({
      book: "my_book",
      path: "",
    });
    expect(extractBookAndPathFromHref(`${base}/content/my_book/`)).toEqual({
      book: "my_book",
      path: "",
    });
  });

  it("decodes percent-encoded books and paths", () => {
    expect(extractBookAndPathFromHref("/content/my%5Fbook/A/Water%20Lilies")).toEqual({
      book: "my_book",
      path: "A/Water Lilies",
    });
    expect(extractBookAndPathFromHref("/content/my_book/A/100%")).toEqual({
      book: "my_book",
      path: "A/100%",
    });
  });

  it("returns null for non-content hrefs and invalid books", () => {
    expect(extractBookAndPathFromHref("/raw/my_book/A/Water")).toBeNull();
    expect(extractBookAndPathFromHref("/search?q=water")).toBeNull();
    expect(extractBookAndPathFromHref("/catalog/v2/entries")).toBeNull();
    expect(extractBookAndPathFromHref("https://example.org/wiki/Water")).toBeNull();
    expect(extractBookAndPathFromHref("A/Water")).toBeNull();
    expect(extractBookAndPathFromHref("")).toBeNull();
    expect(extractBookAndPathFromHref("/content/")).toBeNull();
    expect(extractBookAndPathFromHref("/content/")).toBeNull();
  });
});

describe("resolveRelativeLink", () => {
  it("resolves sibling links in the same directory", () => {
    expect(resolveRelativeLink("my_book", "A/Water", "Inorganic_compound")).toBe(
      "kiwix://my_book/A/Inorganic_compound",
    );
    expect(resolveRelativeLink("my_book", "A/Water", "./Bar#baz")).toBe(
      "kiwix://my_book/A/Bar#baz",
    );
    expect(resolveRelativeLink("my_book", "A/Water", "Water#cite_note-20")).toBe(
      "kiwix://my_book/A/Water#cite_note-20",
    );
  });

  it("resolves parent segments within the same book", () => {
    expect(resolveRelativeLink("my_book", "A/Water", "../B/Foo")).toBe(
      "kiwix://my_book/B/Foo",
    );
    expect(resolveRelativeLink("my_book", "A/Water", "..")).toBe("kiwix://my_book/");
  });

  it("resolves same-page fragments", () => {
    expect(resolveRelativeLink("my_book", "A/Water", "#top")).toBe(
      "kiwix://my_book/A/Water#top",
    );
    expect(resolveRelativeLink("my_book", "", "#top")).toBe("kiwix://my_book/#top");
  });

  it("rewrites cross-book /content/ links", () => {
    expect(resolveRelativeLink("my_book", "A/Water", "/content/other_book/A/Other#frag")).toBe(
      "kiwix://other_book/A/Other#frag",
    );
    expect(resolveRelativeLink("my_book", "A/Water", "/content/other_book/")).toBe(
      "kiwix://other_book/",
    );
  });

  it("leaves external links unchanged", () => {
    for (const href of [
      "https://example.org/page",
      "http://example.org/content/other/A",
      "mailto:user@example.org",
      "tel:+123456",
      "ftp://example.org/file",
      "//example.org/path",
    ]) {
      expect(resolveRelativeLink("my_book", "A/Water", href)).toBe(href);
    }
  });

  it("drops unsafe and empty links", () => {
    expect(resolveRelativeLink("my_book", "A/Water", "javascript:alert(1)")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "JavaScript:void(0)")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "data:text/html,<b>x</b>")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "blob:https://example.org/x")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "   ")).toBeNull();
  });

  it("drops internal kiwix chrome links", () => {
    expect(resolveRelativeLink("my_book", "A/Water", "/raw/my_book/A/Water")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "/search?q=water")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "/catalog/v2/entries")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "/skin/foo.css")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "/content/")).toBeNull();
  });

  it("recognizes and drops Kiwix placeholder home paths", () => {
    expect(isKiwixPlaceholderPath("home/not_yet_available")).toBe(true);
    expect(isKiwixPlaceholderPath("home/unavailable_offline")).toBe(true);
    expect(isKiwixPlaceholderPath("home/external_content")).toBe(true);
    expect(isKiwixPlaceholderPath("book/home/external_content/foo")).toBe(true);
    expect(isKiwixPlaceholderPath("/home/not_yet_available")).toBe(true);
    expect(isKiwixPlaceholderPath("home")).toBe(false);
    expect(isKiwixPlaceholderPath("A/home/article")).toBe(false);
    expect(isKiwixPlaceholderPath("homepage")).toBe(false);

    expect(
      resolveRelativeLink("my_book", "A/Water", "../home/not_yet_available"),
    ).toBeNull();
    expect(
      resolveRelativeLink(
        "my_book",
        "A/Water",
        "/content/my_book/home/unavailable_offline",
      ),
    ).toBeNull();
    expect(
      resolveRelativeLink(
        "my_book",
        "A/Water",
        "/content/other_book/home/external_content_page",
      ),
    ).toBeNull();
    expect(
      resolveRelativeLink("my_book", "A/Water", "home/not_yet_available"),
    ).toBeNull();
  });

  it("rejects traversal that escapes into another book or out of content", () => {
    expect(resolveRelativeLink("my_book", "A/Water", "../../other_book/A/Water")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "../../../etc/passwd")).toBeNull();
    expect(resolveRelativeLink("my_book", "A/Water", "..%2F..%2Fother_book%2FA")).toBeNull();
    expect(resolveRelativeLink("my_book", "", "..")).toBeNull();
  });

  it("resolves relative links from the book root", () => {
    expect(resolveRelativeLink("my_book", "", "Foo")).toBe("kiwix://my_book/Foo");
  });

  it("handles encoded spaces and uppercase percent escapes in links", () => {
    expect(resolveRelativeLink("my_book", "A/Water", "Water%20Lilies")).toBe(
      "kiwix://my_book/A/Water Lilies",
    );
  });
});

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConfigError,
  loadConfig,
  loadEnvFile,
  normalizeRerankUrl,
  parseShelvesJson,
} from "../src/config.js";

const BASE_ENV = { KIWIX_BASE_URL: "http://kiwix.test:7272/" };

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kiwix-mcp-config-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("normalizeRerankUrl", () => {
  it("appends /rerank to a base path", () => {
    expect(normalizeRerankUrl("http://reranker.test:4000/v1")).toBe(
      "http://reranker.test:4000/v1/rerank",
    );
  });

  it("strips trailing slashes before appending", () => {
    expect(normalizeRerankUrl("http://reranker.test:4000/v1/")).toBe(
      "http://reranker.test:4000/v1/rerank",
    );
    expect(normalizeRerankUrl("http://reranker.test:4000/v1///")).toBe(
      "http://reranker.test:4000/v1/rerank",
    );
  });

  it("keeps an existing /rerank path", () => {
    expect(normalizeRerankUrl("http://reranker.test:4000/v1/rerank")).toBe(
      "http://reranker.test:4000/v1/rerank",
    );
    expect(normalizeRerankUrl("http://reranker.test:4000/v1/rerank/")).toBe(
      "http://reranker.test:4000/v1/rerank",
    );
  });

  it("handles URLs without a path", () => {
    expect(normalizeRerankUrl("http://reranker.test:4000")).toBe(
      "http://reranker.test:4000/rerank",
    );
    expect(normalizeRerankUrl("https://reranker.test/")).toBe(
      "https://reranker.test/rerank",
    );
  });

  it("rejects invalid or non-http URLs", () => {
    expect(() => normalizeRerankUrl("not a url")).toThrow(ConfigError);
    expect(() => normalizeRerankUrl("ftp://reranker.test/v1")).toThrow(
      ConfigError,
    );
    expect(() => normalizeRerankUrl("")).toThrow(ConfigError);
  });
});

describe("loadConfig defaults", () => {
  it("uses documented defaults", () => {
    const config = loadConfig({ env: { ...BASE_ENV }, argv: [] });
    expect(config).toEqual({
      baseUrl: "http://kiwix.test:7272",
      host: "127.0.0.1",
      port: 8788,
      transport: "stdio",
      searchDeadlineMs: 8000,
      perBookTimeoutMs: 4000,
      searchConcurrency: 8,
      catalogTtlMs: 300000,
      defaultMaxChars: 20000,
      customShelves: [],
    });
    expect(config.rerank).toBeUndefined();
  });

  it("strips trailing slashes from KIWIX_BASE_URL", () => {
    expect(
      loadConfig({
        env: { KIWIX_BASE_URL: "https://kiwix.test/library///" },
        argv: [],
      }).baseUrl,
    ).toBe("https://kiwix.test/library");
  });

  it("treats empty optional env values as unset", () => {
    const config = loadConfig({
      env: {
        KIWIX_BASE_URL: "http://kiwix.test:7272",
        KIWIX_MCP_HOST: "   ",
        KIWIX_MCP_PORT: "",
        KIWIX_MCP_TRANSPORT: " ",
        KIWIX_MCP_AUTH_KEY: "   ",
        KIWIX_RERANK_URL: "",
        KIWIX_RERANK_MODEL: "",
      },
      argv: [],
    });
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(8788);
    expect(config.transport).toBe("stdio");
    expect(config.authKey).toBeUndefined();
    expect(config.rerank).toBeUndefined();
  });

  it("leaves authKey undefined by default and when KIWIX_MCP_AUTH_KEY is empty or whitespace", () => {
    expect(loadConfig({ env: { ...BASE_ENV }, argv: [] }).authKey).toBeUndefined();

    for (const value of ["", "   ", "\t\n"]) {
      const config = loadConfig({
        env: { ...BASE_ENV, KIWIX_MCP_AUTH_KEY: value },
        argv: [],
      });
      expect(config.authKey).toBeUndefined();
    }
  });

  it("trims and populates authKey when KIWIX_MCP_AUTH_KEY is set", () => {
    const config = loadConfig({
      env: {
        ...BASE_ENV,
        KIWIX_MCP_AUTH_KEY: "  test-mcp-auth-key  ",
      },
      argv: [],
    });
    expect(config.authKey).toBe("test-mcp-auth-key");
  });
});

describe("loadConfig validation", () => {
  it("requires KIWIX_BASE_URL", () => {
    expect(() => loadConfig({ env: {}, argv: [] })).toThrow(ConfigError);
    expect(() => loadConfig({ env: {}, argv: [] })).toThrow(
      /KIWIX_BASE_URL/,
    );
    expect(() =>
      loadConfig({ env: { KIWIX_BASE_URL: "  " }, argv: [] }),
    ).toThrow(ConfigError);
  });

  it("rejects invalid KIWIX_BASE_URL values", () => {
    expect(() =>
      loadConfig({ env: { KIWIX_BASE_URL: "not-a-url" }, argv: [] }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: { KIWIX_BASE_URL: "ftp://kiwix.test" },
        argv: [],
      }),
    ).toThrow(ConfigError);
  });

  it("validates KIWIX_MCP_PORT bounds and type", () => {
    for (const value of ["0", "65536", "-1", "abc", "12.5"]) {
      expect(() =>
        loadConfig({
          env: { ...BASE_ENV, KIWIX_MCP_PORT: value },
          argv: [],
        }),
      ).toThrow(ConfigError);
    }
    expect(
      loadConfig({
        env: { ...BASE_ENV, KIWIX_MCP_PORT: "65535" },
        argv: [],
      }).port,
    ).toBe(65535);
  });

  it("validates KIWIX_MCP_TRANSPORT", () => {
    expect(
      loadConfig({
        env: { ...BASE_ENV, KIWIX_MCP_TRANSPORT: "HTTP" },
        argv: [],
      }).transport,
    ).toBe("http");
    expect(
      loadConfig({
        env: { ...BASE_ENV, KIWIX_MCP_TRANSPORT: "StdIo" },
        argv: [],
      }).transport,
    ).toBe("stdio");
    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_MCP_TRANSPORT: "grpc" },
        argv: [],
      }),
    ).toThrow(ConfigError);
  });

  it("parses custom numeric settings", () => {
    const config = loadConfig({
      env: {
        ...BASE_ENV,
        KIWIX_MCP_HOST: "0.0.0.0",
        KIWIX_MCP_PORT: "9000",
        KIWIX_SEARCH_DEADLINE_MS: "15000",
        KIWIX_PER_BOOK_TIMEOUT_MS: "6000",
        KIWIX_SEARCH_CONCURRENCY: "16",
        KIWIX_CATALOG_TTL_MS: "0",
        KIWIX_DEFAULT_MAX_CHARS: "12345",
      },
      argv: [],
    });
    expect(config).toMatchObject({
      host: "0.0.0.0",
      port: 9000,
      searchDeadlineMs: 15000,
      perBookTimeoutMs: 6000,
      searchConcurrency: 16,
      catalogTtlMs: 0,
      defaultMaxChars: 12345,
    });
  });

  it("validates deadline, concurrency, TTL and max chars", () => {
    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_SEARCH_DEADLINE_MS: "0" },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_SEARCH_DEADLINE_MS: "1.5" },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_SEARCH_CONCURRENCY: "0" },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_SEARCH_CONCURRENCY: "65" },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(
      loadConfig({
        env: { ...BASE_ENV, KIWIX_SEARCH_CONCURRENCY: "64" },
        argv: [],
      }).searchConcurrency,
    ).toBe(64);
    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_CATALOG_TTL_MS: "-1" },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_DEFAULT_MAX_CHARS: "0" },
        argv: [],
      }),
    ).toThrow(ConfigError);
  });

  it("defaults and caps per-book timeout to the search deadline", () => {
    expect(
      loadConfig({
        env: { ...BASE_ENV, KIWIX_SEARCH_DEADLINE_MS: "2000" },
        argv: [],
      }).perBookTimeoutMs,
    ).toBe(2000);

    expect(
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_SEARCH_DEADLINE_MS: "5000",
          KIWIX_PER_BOOK_TIMEOUT_MS: "9000",
        },
        argv: [],
      }).perBookTimeoutMs,
    ).toBe(5000);

    expect(
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_SEARCH_DEADLINE_MS: "5000",
          KIWIX_PER_BOOK_TIMEOUT_MS: "2500",
        },
        argv: [],
      }).perBookTimeoutMs,
    ).toBe(2500);

    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_PER_BOOK_TIMEOUT_MS: "0" },
        argv: [],
      }),
    ).toThrow(ConfigError);
  });
});

describe("loadConfig CLI flags", () => {
  it("supports --http and --stdio overriding env and default", () => {
    expect(
      loadConfig({ env: { ...BASE_ENV }, argv: ["--http"] }).transport,
    ).toBe("http");
    expect(
      loadConfig({
        env: { ...BASE_ENV, KIWIX_MCP_TRANSPORT: "http" },
        argv: ["--stdio"],
      }).transport,
    ).toBe("stdio");
    expect(
      loadConfig({
        env: { ...BASE_ENV, KIWIX_MCP_TRANSPORT: "stdio" },
        argv: ["--http"],
      }).transport,
    ).toBe("http");
  });

  it("supports --host and --port with either syntax", () => {
    expect(
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_MCP_HOST: "127.0.0.1",
          KIWIX_MCP_PORT: "8788",
        },
        argv: ["--host", "0.0.0.0", "--port", "9100"],
      }),
    ).toMatchObject({ host: "0.0.0.0", port: 9100 });

    expect(
      loadConfig({
        env: { ...BASE_ENV },
        argv: ["--host=localhost", "--port=9200"],
      }),
    ).toMatchObject({ host: "localhost", port: 9200 });
  });

  it("rejects invalid or incomplete CLI host/port arguments", () => {
    expect(() =>
      loadConfig({ env: { ...BASE_ENV }, argv: ["--port"] }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({ env: { ...BASE_ENV }, argv: ["--port", "99999"] }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({ env: { ...BASE_ENV }, argv: ["--port=abc"] }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({ env: { ...BASE_ENV }, argv: ["--host"] }),
    ).toThrow(ConfigError);
  });
});

describe("loadConfig reranker", () => {
  it("is configured when URL and model are both present", () => {
    const config = loadConfig({
      env: {
        ...BASE_ENV,
        KIWIX_RERANK_URL: "http://reranker.test:4000/v1/",
        KIWIX_RERANK_MODEL: "bge-reranker",
      },
      argv: [],
    });
    expect(config.rerank).toEqual({
      url: "http://reranker.test:4000/v1/rerank",
      model: "bge-reranker",
      timeoutMs: 3000,
      topK: 30,
    });
  });

  it("parses API key, timeout and topK", () => {
    const config = loadConfig({
      env: {
        ...BASE_ENV,
        KIWIX_RERANK_URL: "https://reranker.test/v1/rerank",
        KIWIX_RERANK_MODEL: "model-x",
        KIWIX_RERANK_API_KEY: "test-key",
        KIWIX_RERANK_TIMEOUT_MS: "4500",
        KIWIX_RERANK_TOP_K: "12",
      },
      argv: [],
    });
    expect(config.rerank).toEqual({
      url: "https://reranker.test/v1/rerank",
      model: "model-x",
      apiKey: "test-key",
      timeoutMs: 4500,
      topK: 12,
    });
  });

  it("throws when only one of URL or model is set", () => {
    expect(() =>
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_RERANK_URL: "http://reranker.test/v1",
        },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_RERANK_MODEL: "model-x" },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_RERANK_URL: "http://reranker.test/v1",
          KIWIX_RERANK_MODEL: "",
        },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_RERANK_URL: "   ",
          KIWIX_RERANK_MODEL: "model-x",
        },
        argv: [],
      }),
    ).toThrow(ConfigError);
  });

  it("rejects invalid reranker settings", () => {
    expect(() =>
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_RERANK_URL: "ftp://reranker.test/v1",
          KIWIX_RERANK_MODEL: "model-x",
        },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_RERANK_URL: "http://reranker.test/v1",
          KIWIX_RERANK_MODEL: "model-x",
          KIWIX_RERANK_TIMEOUT_MS: "0",
        },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_RERANK_URL: "http://reranker.test/v1",
          KIWIX_RERANK_MODEL: "model-x",
          KIWIX_RERANK_TOP_K: "0",
        },
        argv: [],
      }),
    ).toThrow(ConfigError);
  });
});

describe("parseShelvesJson", () => {
  it("parses an array of shelf definitions and defaults description", () => {
    const shelves = parseShelvesJson(
      JSON.stringify([
        {
          name: "tech",
          categories: ["computing"],
          tags: ["programming"],
          namePatterns: ["^dev"],
          languages: ["en"],
          books: ["book-a"],
        },
        { name: "minimal" },
      ]),
      "test",
    );
    expect(shelves).toEqual([
      {
        name: "tech",
        description: "",
        books: ["book-a"],
        categories: ["computing"],
        tags: ["programming"],
        namePatterns: ["^dev"],
        languages: ["en"],
      },
      { name: "minimal", description: "" },
    ]);
  });

  it("parses an object map keyed by shelf name", () => {
    const shelves = parseShelvesJson(
      JSON.stringify({
        Science: { description: "Science books", categories: ["science"] },
        "History": { name: "History", books: ["hist-1"] },
      }),
      "test",
    );
    expect(shelves).toEqual([
      {
        name: "Science",
        description: "Science books",
        categories: ["science"],
      },
      { name: "History", description: "", books: ["hist-1"] },
    ]);
  });

  it("throws ConfigError on malformed input", () => {
    expect(() => parseShelvesJson("{bad json", "test")).toThrow(ConfigError);
    expect(() => parseShelvesJson("null", "test")).toThrow(ConfigError);
    expect(() => parseShelvesJson("42", "test")).toThrow(ConfigError);
    expect(() =>
      parseShelvesJson(JSON.stringify([{ description: "no name" }]), "test"),
    ).toThrow(ConfigError);
    expect(() =>
      parseShelvesJson(JSON.stringify([{ name: "   " }]), "test"),
    ).toThrow(ConfigError);
    expect(() =>
      parseShelvesJson(JSON.stringify([{ name: "x", description: 5 }]), "test"),
    ).toThrow(ConfigError);
    expect(() =>
      parseShelvesJson(JSON.stringify([{ name: "x", books: "one" }]), "test"),
    ).toThrow(ConfigError);
    expect(() =>
      parseShelvesJson(JSON.stringify([{ name: "x", tags: ["a", 3] }]), "test"),
    ).toThrow(ConfigError);
    expect(() => parseShelvesJson(JSON.stringify(["not-an-object"]), "test")).toThrow(
      ConfigError,
    );
    expect(() =>
      parseShelvesJson(JSON.stringify({ "": { description: "empty key" } }), "test"),
    ).toThrow(ConfigError);
  });
});

describe("loadConfig custom shelves", () => {
  it("loads shelves from inline JSON array and object map", () => {
    const arrayConfig = loadConfig({
      env: {
        ...BASE_ENV,
        KIWIX_SHELVES: JSON.stringify([
          { name: "tech", description: "Tech", categories: ["computing"] },
        ]),
      },
      argv: [],
    });
    expect(arrayConfig.customShelves).toEqual([
      { name: "tech", description: "Tech", categories: ["computing"] },
    ]);

    const mapConfig = loadConfig({
      env: {
        ...BASE_ENV,
        KIWIX_SHELVES: JSON.stringify({
          travel: { description: "Travel guides", tags: ["travel"] },
        }),
      },
      argv: [],
    });
    expect(mapConfig.customShelves).toEqual([
      { name: "travel", description: "Travel guides", tags: ["travel"] },
    ]);
  });

  it("loads shelves from KIWIX_SHELVES_FILE and merges inline overrides case-insensitively", () => {
    const dir = makeTempDir();
    const file = join(dir, "shelves.json");
    writeFileSync(
      file,
      JSON.stringify({
        Tech: { description: "From file", categories: ["computing"] },
        Science: { description: "Science from file", categories: ["science"] },
      }),
      "utf8",
    );

    const config = loadConfig({
      env: {
        ...BASE_ENV,
        KIWIX_SHELVES_FILE: file,
        KIWIX_SHELVES: JSON.stringify([
          { name: "tech", description: "Inline override", books: ["book-1"] },
          { name: "Arts", description: "Arts inline" },
        ]),
      },
      argv: [],
    });

    expect(config.customShelves).toEqual([
      { name: "tech", description: "Inline override", books: ["book-1"] },
      {
        name: "Science",
        description: "Science from file",
        categories: ["science"],
      },
      { name: "Arts", description: "Arts inline" },
    ]);
  });

  it("throws ConfigError for unreadable shelves file or invalid inline JSON", () => {
    expect(() =>
      loadConfig({
        env: {
          ...BASE_ENV,
          KIWIX_SHELVES_FILE: "/nonexistent/kiwix-mcp-shelves.json",
        },
        argv: [],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        env: { ...BASE_ENV, KIWIX_SHELVES: "{invalid" },
        argv: [],
      }),
    ).toThrow(ConfigError);
  });
});

describe("loadEnvFile", () => {
  it("loads env files without overriding existing variables or writing to stdout", () => {
    const dir = makeTempDir();
    const file = join(dir, ".env");
    const key = "KIWIX_MCP_TEST_DOTENV_MARKER";
    writeFileSync(file, `${key}=from-file\n`, "utf8");

    const previous = process.env[key];
    delete process.env[key];
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    try {
      loadEnvFile(file);
      expect(process.env[key]).toBe("from-file");
      expect(stdoutSpy).not.toHaveBeenCalled();

      process.env[key] = "existing";
      loadEnvFile(file);
      expect(process.env[key]).toBe("existing");
    } finally {
      stdoutSpy.mockRestore();
      if (previous === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous;
      }
    }
  });

  it("loadConfig loads dotenv when env is omitted and stays silent", () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, ".env"),
      "KIWIX_BASE_URL=http://dotenv.test:8888/\n",
      "utf8",
    );

    const originalCwd = process.cwd();
    const previousBaseUrl = process.env.KIWIX_BASE_URL;
    delete process.env.KIWIX_BASE_URL;
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    try {
      process.chdir(dir);
      const config = loadConfig({ argv: [] });
      expect(config.baseUrl).toBe("http://dotenv.test:8888");
      expect(stdoutSpy).not.toHaveBeenCalled();
    } finally {
      stdoutSpy.mockRestore();
      process.chdir(originalCwd);
      if (previousBaseUrl === undefined) {
        delete process.env.KIWIX_BASE_URL;
      } else {
        process.env.KIWIX_BASE_URL = previousBaseUrl;
      }
    }
  });
});

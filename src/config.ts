import { readFileSync } from "node:fs";
import { config as loadDotenvConfig } from "dotenv";
import type {
  KiwixConfig,
  RerankConfig,
  ShelfDefinition,
  TransportMode,
} from "./types.js";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const STRING_ARRAY_FIELDS = [
  "books",
  "categories",
  "tags",
  "namePatterns",
  "languages",
] as const;

type StringArrayField = (typeof STRING_ARRAY_FIELDS)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeRerankUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new ConfigError("Reranker URL must not be empty");
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ConfigError(`Invalid reranker URL: "${rawUrl}"`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError(
      `Reranker URL must use http or https: "${rawUrl}"`,
    );
  }

  const strippedPath = url.pathname.replace(/\/+$/, "");
  url.pathname = strippedPath.endsWith("/rerank")
    ? strippedPath
    : `${strippedPath}/rerank`;

  return url.toString();
}

export function loadEnvFile(path?: string): void {
  if (path === undefined) {
    loadDotenvConfig({ quiet: true });
  } else {
    loadDotenvConfig({ path, quiet: true });
  }
}

function parseStringArrayField(
  value: unknown,
  field: StringArrayField,
  context: string,
): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new ConfigError(`${context}: "${field}" must be an array of strings`);
  }
  const result: string[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== "string") {
      throw new ConfigError(`${context}: "${field}" must contain only strings`);
    }
    result.push(item);
  }
  return result;
}

function parseShelfEntry(
  raw: unknown,
  nameOverride: string | undefined,
  sourceLabel: string,
  context: string,
): ShelfDefinition {
  if (!isRecord(raw)) {
    throw new ConfigError(`${sourceLabel}: ${context} must be an object`);
  }

  let name: string;
  if (nameOverride !== undefined) {
    const key = nameOverride.trim();
    if (key.length === 0) {
      throw new ConfigError(`${sourceLabel}: shelf name must be a non-empty string`);
    }
    if (raw.name !== undefined) {
      if (typeof raw.name !== "string" || raw.name.trim().length === 0) {
        throw new ConfigError(
          `${sourceLabel}: ${context} has an invalid "name" field`,
        );
      }
    }
    name = key;
  } else {
    if (typeof raw.name !== "string" || raw.name.trim().length === 0) {
      throw new ConfigError(
        `${sourceLabel}: ${context} must have a non-empty string "name"`,
      );
    }
    name = raw.name.trim();
  }

  let description = "";
  if (raw.description !== undefined) {
    if (typeof raw.description !== "string") {
      throw new ConfigError(`${sourceLabel}: ${context} "description" must be a string`);
    }
    description = raw.description;
  }

  const shelf: ShelfDefinition = { name, description };

  for (const field of STRING_ARRAY_FIELDS) {
    const values = parseStringArrayField(
      raw[field],
      field,
      `${sourceLabel}: ${context}`,
    );
    if (values !== undefined) {
      if (field === "books") shelf.books = values;
      else if (field === "categories") shelf.categories = values;
      else if (field === "tags") shelf.tags = values;
      else if (field === "namePatterns") shelf.namePatterns = values;
      else shelf.languages = values;
    }
  }

  return shelf;
}

export function parseShelvesJson(
  raw: string,
  sourceLabel: string,
): ShelfDefinition[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Invalid JSON in ${sourceLabel}: ${detail}`);
  }

  if (Array.isArray(parsed)) {
    return parsed.map((entry, index) =>
      parseShelfEntry(
        entry,
        undefined,
        sourceLabel,
        `shelf at index ${index}`,
      ),
    );
  }

  if (isRecord(parsed)) {
    const shelves: ShelfDefinition[] = [];
    for (const [key, value] of Object.entries(parsed)) {
      if (key.trim().length === 0) {
        throw new ConfigError(`${sourceLabel}: shelf name must be a non-empty string`);
      }
      shelves.push(
        parseShelfEntry(value, key, sourceLabel, `shelf "${key}"`),
      );
    }
    return shelves;
  }

  throw new ConfigError(
    `${sourceLabel}: expected a JSON array of shelves or an object mapping shelf names to definitions`,
  );
}

function getTrimmedEnv(
  env: NodeJS.ProcessEnv,
  key: string,
): string | undefined {
  const value = env[key];
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseInteger(
  raw: string,
  label: string,
  bounds: { min: number; max?: number },
): number {
  const trimmed = raw.trim();
  if (!/^[+-]?\d+$/.test(trimmed)) {
    throw new ConfigError(`${label} must be an integer, got "${raw}"`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) {
    throw new ConfigError(`${label} must be a safe integer, got "${raw}"`);
  }
  if (
    value < bounds.min ||
    (bounds.max !== undefined && value > bounds.max)
  ) {
    const range =
      bounds.max !== undefined
        ? `between ${bounds.min} and ${bounds.max}`
        : `at least ${bounds.min}`;
    throw new ConfigError(`${label} must be an integer ${range}, got "${raw}"`);
  }
  return value;
}

function readOptionalInteger(
  env: NodeJS.ProcessEnv,
  key: string,
  defaultValue: number,
  bounds: { min: number; max?: number },
): number {
  const raw = getTrimmedEnv(env, key);
  if (raw === undefined) {
    return defaultValue;
  }
  return parseInteger(raw, key, bounds);
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new ConfigError("KIWIX_BASE_URL is required (base URL of kiwix-serve)");
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ConfigError(
      `KIWIX_BASE_URL must be a valid http or https URL, got "${raw}"`,
    );
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError(
      `KIWIX_BASE_URL must use http or https, got "${raw}"`,
    );
  }

  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString().replace(/\/+$/, "");
}

function parseTransportEnv(raw: string | undefined): TransportMode | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.toLowerCase();
  if (normalized === "stdio" || normalized === "http") {
    return normalized;
  }
  throw new ConfigError(
    `KIWIX_MCP_TRANSPORT must be "stdio" or "http", got "${raw}"`,
  );
}

interface CliOverrides {
  transport?: TransportMode;
  host?: string;
  port?: number;
}

function parseCliArgs(argv: string[]): CliOverrides {
  const overrides: CliOverrides = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }

    if (arg === "--http") {
      overrides.transport = "http";
      continue;
    }
    if (arg === "--stdio") {
      overrides.transport = "stdio";
      continue;
    }

    if (arg === "--host") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new ConfigError("--host requires a value");
      }
      const host = value.trim();
      if (host.length === 0) {
        throw new ConfigError("--host requires a non-empty value");
      }
      overrides.host = host;
      i += 1;
      continue;
    }
    if (arg.startsWith("--host=")) {
      const host = arg.slice("--host=".length).trim();
      if (host.length === 0) {
        throw new ConfigError("--host requires a non-empty value");
      }
      overrides.host = host;
      continue;
    }

    if (arg === "--port") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new ConfigError("--port requires a value");
      }
      overrides.port = parseInteger(value, "--port", { min: 1, max: 65535 });
      i += 1;
      continue;
    }
    if (arg.startsWith("--port=")) {
      const value = arg.slice("--port=".length);
      overrides.port = parseInteger(value, "--port", { min: 1, max: 65535 });
      continue;
    }
  }

  return overrides;
}

export function loadConfig(options?: {
  env?: NodeJS.ProcessEnv;
  argv?: string[];
  loadDotenv?: boolean;
}): KiwixConfig {
  const envExplicitlyProvided = options?.env !== undefined;
  const shouldLoadDotenv = options?.loadDotenv ?? !envExplicitlyProvided;

  if (shouldLoadDotenv) {
    loadEnvFile();
  }

  const env = options?.env ?? process.env;
  const argv = options?.argv ?? process.argv.slice(2);
  const cli = parseCliArgs(argv);

  const rawBaseUrl = env.KIWIX_BASE_URL;
  if (typeof rawBaseUrl !== "string" || rawBaseUrl.trim().length === 0) {
    throw new ConfigError("KIWIX_BASE_URL is required (base URL of kiwix-serve)");
  }
  const baseUrl = normalizeBaseUrl(rawBaseUrl);

  const host =
    cli.host ?? getTrimmedEnv(env, "KIWIX_MCP_HOST") ?? "127.0.0.1";
  const port =
    cli.port ??
    readOptionalInteger(env, "KIWIX_MCP_PORT", 8788, {
      min: 1,
      max: 65535,
    });

  const transport =
    cli.transport ??
    parseTransportEnv(getTrimmedEnv(env, "KIWIX_MCP_TRANSPORT")) ??
    "stdio";

  const authKey = getTrimmedEnv(env, "KIWIX_MCP_AUTH_KEY");

  const searchDeadlineMs = readOptionalInteger(
    env,
    "KIWIX_SEARCH_DEADLINE_MS",
    8000,
    { min: 1 },
  );

  const defaultPerBookTimeoutMs = Math.min(4000, searchDeadlineMs);
  const configuredPerBookTimeoutMs = readOptionalInteger(
    env,
    "KIWIX_PER_BOOK_TIMEOUT_MS",
    defaultPerBookTimeoutMs,
    { min: 1 },
  );
  const perBookTimeoutMs = Math.min(
    configuredPerBookTimeoutMs,
    searchDeadlineMs,
  );

  const searchConcurrency = readOptionalInteger(
    env,
    "KIWIX_SEARCH_CONCURRENCY",
    8,
    { min: 1, max: 64 },
  );

  const catalogTtlMs = readOptionalInteger(
    env,
    "KIWIX_CATALOG_TTL_MS",
    300000,
    { min: 0 },
  );

  const defaultMaxChars = readOptionalInteger(
    env,
    "KIWIX_DEFAULT_MAX_CHARS",
    20000,
    { min: 1 },
  );

  let rerank: RerankConfig | undefined;
  const rerankUrlRaw = getTrimmedEnv(env, "KIWIX_RERANK_URL");
  const rerankModel = getTrimmedEnv(env, "KIWIX_RERANK_MODEL");

  if (rerankUrlRaw !== undefined && rerankModel !== undefined) {
    const url = normalizeRerankUrl(rerankUrlRaw);
    const timeoutMs = readOptionalInteger(
      env,
      "KIWIX_RERANK_TIMEOUT_MS",
      3000,
      { min: 1 },
    );
    const topK = readOptionalInteger(
      env,
      "KIWIX_RERANK_TOP_K",
      30,
      { min: 1 },
    );
    const apiKey = getTrimmedEnv(env, "KIWIX_RERANK_API_KEY");

    rerank = { url, model: rerankModel, timeoutMs, topK };
    if (apiKey !== undefined) {
      rerank.apiKey = apiKey;
    }
  } else if (rerankUrlRaw !== undefined) {
    throw new ConfigError(
      "KIWIX_RERANK_MODEL is required when KIWIX_RERANK_URL is set; both must be configured to enable reranking",
    );
  } else if (rerankModel !== undefined) {
    throw new ConfigError(
      "KIWIX_RERANK_URL is required when KIWIX_RERANK_MODEL is set; both must be configured to enable reranking",
    );
  }

  const mergedShelves = new Map<string, ShelfDefinition>();

  const shelvesFile = getTrimmedEnv(env, "KIWIX_SHELVES_FILE");
  if (shelvesFile !== undefined) {
    let rawFile: string;
    try {
      rawFile = readFileSync(shelvesFile, "utf8");
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new ConfigError(
        `Failed to read KIWIX_SHELVES_FILE "${shelvesFile}": ${detail}`,
      );
    }
    if (rawFile.trim().length > 0) {
      for (const shelf of parseShelvesJson(
        rawFile,
        `KIWIX_SHELVES_FILE (${shelvesFile})`,
      )) {
        mergedShelves.set(shelf.name.toLowerCase(), shelf);
      }
    }
  }

  const shelvesInline = getTrimmedEnv(env, "KIWIX_SHELVES");
  if (shelvesInline !== undefined) {
    for (const shelf of parseShelvesJson(shelvesInline, "KIWIX_SHELVES")) {
      mergedShelves.set(shelf.name.toLowerCase(), shelf);
    }
  }

  const config: KiwixConfig = {
    baseUrl,
    host,
    port,
    transport,
    searchDeadlineMs,
    perBookTimeoutMs,
    searchConcurrency,
    catalogTtlMs,
    defaultMaxChars,
    customShelves: Array.from(mergedShelves.values()),
  };

  if (authKey !== undefined) {
    config.authKey = authKey;
  }

  if (rerank !== undefined) {
    config.rerank = rerank;
  }

  return config;
}

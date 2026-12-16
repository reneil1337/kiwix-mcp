import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig } from "../src/config.js";
import { createKiwixMcpServer, createKiwixServerContext } from "../src/server.js";
import {
  startHttpTransport,
  type RunningHttpServer,
} from "../src/transports.js";
import type { KiwixConfig } from "../src/types.js";

interface ToolTextResult {
  text: string;
  isError: boolean;
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolTextResult> {
  const result = await client.callTool({ name, arguments: args });
  const content = Array.isArray(result.content) ? result.content : [];
  let text = "";
  for (const item of content) {
    if (
      item !== null &&
      typeof item === "object" &&
      "type" in item &&
      item.type === "text" &&
      "text" in item &&
      typeof item.text === "string"
    ) {
      text = item.text;
      break;
    }
  }
  return { text, isError: result.isError === true };
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

function extractReadBody(text: string): string {
  const charsMatch = /^Chars:[^\n]*\n\n/m.exec(text);
  if (!charsMatch || charsMatch.index === undefined) {
    return "";
  }
  let body = text.slice(charsMatch.index + charsMatch[0].length);
  const footerIndex = body.indexOf("\n\n---\n\nTruncated.");
  if (footerIndex >= 0) {
    body = body.slice(0, footerIndex);
  }
  return body;
}

function countRewrittenInternalLinks(body: string): number {
  const matches = body.match(/\]\(kiwix:\/\/[^)\s]+(?:\s+"[^"]*")?\)/g);
  return matches ? matches.length : 0;
}

function extractFirstKiwixUri(searchText: string): string | undefined {
  const backticked = /`(kiwix:\/\/[^`\s]+)`/g;
  const match = backticked.exec(searchText);
  if (match?.[1] !== undefined) {
    return match[1];
  }
  const rawMatch = /kiwix:\/\/[^\s`"']+/.exec(searchText);
  return rawMatch?.[0];
}

function extractBookFromUri(uri: string): string {
  const prefix = "kiwix://";
  if (!uri.startsWith(prefix)) {
    return "";
  }
  const rest = uri.slice(prefix.length);
  const slashIndex = rest.indexOf("/");
  return slashIndex === -1 ? rest : rest.slice(0, slashIndex);
}

async function main(): Promise<void> {
  let config: KiwixConfig;
  try {
    config = loadConfig({ loadDotenv: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/KIWIX_BASE_URL is required/i.test(message)) {
      console.error(`smoke:live: ${message}`);
      console.error(
        "smoke:live: copy .env.example to .env and set KIWIX_BASE_URL (or export it in the environment), then rerun `npm run smoke:live`.",
      );
    } else {
      console.error(`smoke:live: configuration error: ${message}`);
    }
    process.exitCode = 1;
    return;
  }

  let running: RunningHttpServer | undefined;
  let client: Client | undefined;

  try {
    const context = createKiwixServerContext(config);
    running = await startHttpTransport(
      () => createKiwixMcpServer(context),
      {
        host: "127.0.0.1",
        port: 0,
        ...(config.authKey !== undefined ? { authKey: config.authKey } : {}),
      },
    );

    const healthResponse = await fetch(running.healthUrl);
    if (!healthResponse.ok) {
      throw new Error(`/healthz returned HTTP ${healthResponse.status}`);
    }
    console.log(`[1/5] /healthz: HTTP ${healthResponse.status} OK`);

    const mcpClient = new Client({
      name: "kiwix-mcp-smoke-live",
      version: "0.1.0",
    });
    client = mcpClient;
    const transport = new StreamableHTTPClientTransport(
      new URL(running.url),
      config.authKey !== undefined
        ? {
            requestInit: {
              headers: {
                Authorization: `Bearer ${config.authKey}`,
              },
            },
          }
        : undefined,
    );
    await mcpClient.connect(transport);

    const books = await callTool(mcpClient, "kiwix_books", {
      limit: 5,
      include_shelves: true,
    });
    if (books.isError) {
      throw new Error(`kiwix_books failed: ${books.text}`);
    }
    if (books.text.trim().length === 0) {
      throw new Error("kiwix_books returned an empty response");
    }
    const booksLine = books.text.split("\n")[0]?.trim() ?? "";
    console.log(`[2/5] kiwix_books: ${booksLine}`);

    let search = await callTool(mcpClient, "kiwix_search", {
      query: "water",
      shelf: "encyclopedia",
      limit: 5,
    });
    const zeroShelfBooks =
      /books:\s*0\/0 answered/.test(search.text) || search.isError;
    if (zeroShelfBooks) {
      console.log(
        '[3/5] kiwix_search: encyclopedia shelf had 0 books; retrying library-wide query "water"',
      );
      search = await callTool(mcpClient, "kiwix_search", {
        query: "water",
        limit: 5,
      });
    }
    if (search.isError) {
      throw new Error(`kiwix_search failed: ${search.text}`);
    }

    const hitsMatch = /^hits:\s*(\d+)\b/m.exec(search.text);
    const hitCount = hitsMatch ? Number(hitsMatch[1]) : 0;
    if (hitCount <= 0) {
      throw new Error(
        'kiwix_search returned no hits for query "water" in the live library',
      );
    }

    const rankingLine =
      /^hits:.*$/m.exec(search.text)?.[0]?.trim() ?? "ranking: unknown";
    const rankingModeMatch = /ranking:\s*(reranked|rrf)\b/.exec(search.text);
    const rankingMode = rankingModeMatch?.[1] ?? "unknown";
    const expectedMode = config.rerank ? "reranked" : "rrf";
    if (rankingMode !== expectedMode) {
      const reason = config.rerank
        ? "a reranker is configured"
        : "no reranker is configured";
      throw new Error(
        `kiwix_search ranking mode was "${rankingMode}", expected "${expectedMode}" because ${reason} (${rankingLine})`,
      );
    }
    console.log(`[3/5] kiwix_search: ${hitCount} hits · ${rankingLine}`);

    const hitUri = extractFirstKiwixUri(search.text);
    if (hitUri === undefined || hitUri.length === 0) {
      throw new Error(
        "kiwix_search output did not contain a kiwix:// citation URI",
      );
    }

    const read = await callTool(mcpClient, "kiwix_read", {
      uri: hitUri,
      max_chars: 1200,
    });
    if (read.isError) {
      throw new Error(`kiwix_read failed for ${hitUri}: ${read.text}`);
    }
    if (read.text.startsWith("# Unsupported media type")) {
      throw new Error(
        `kiwix_read reported unsupported media for first hit ${hitUri}`,
      );
    }

    const titleMatch = /^#\s+(.+)$/m.exec(read.text);
    const title =
      titleMatch?.[1]?.replace(/\s+/g, " ").trim() ?? "(untitled)";
    const uriMatch = /^URI:\s*`([^`]+)`/m.exec(read.text);
    const resolvedUri = uriMatch?.[1] ?? hitUri;
    const charsMatch = /^Chars:\s*(\d+)[–-](\d+)\s+of\s+(\d+)/m.exec(read.text);
    if (!charsMatch) {
      throw new Error(`kiwix_read output for ${hitUri} is missing a Chars range`);
    }
    const returnedChars = Number(charsMatch[2]) - Number(charsMatch[1]);
    const totalChars = Number(charsMatch[3]);
    if (returnedChars <= 0) {
      throw new Error(`kiwix_read returned no content for ${hitUri}`);
    }
    const contentBody = extractReadBody(read.text);
    const rewrittenLinks = countRewrittenInternalLinks(contentBody);
    console.log(
      `[4/5] kiwix_read: title="${truncate(title, 80)}" uri=${resolvedUri} chars=${returnedChars}/${totalChars} rewritten_internal_links=${rewrittenLinks}`,
    );

    const book = extractBookFromUri(resolvedUri);
    if (book.length === 0) {
      throw new Error(`Could not extract book id from URI ${resolvedUri}`);
    }
    const suggest = await callTool(mcpClient, "kiwix_suggest", {
      book,
      term: "water",
      limit: 5,
    });
    if (suggest.isError) {
      throw new Error(`kiwix_suggest failed for ${book}: ${suggest.text}`);
    }
    const suggestionsMatch = /^suggestions:\s*(\d+)/m.exec(suggest.text);
    const suggestionCount = suggestionsMatch ? Number(suggestionsMatch[1]) : 0;
    console.log(
      `[5/5] kiwix_suggest: book=${book} term="water" suggestions=${suggestionCount}`,
    );

    console.log("smoke:live passed");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`smoke:live failed: ${message}`);
    process.exitCode = 1;
  } finally {
    if (client) {
      const activeClient = client;
      client = undefined;
      await activeClient.close().catch(() => undefined);
    }
    if (running) {
      const activeServer = running;
      running = undefined;
      await activeServer.close().catch(() => undefined);
    }
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`smoke:live failed: ${message}`);
  process.exitCode = 1;
});

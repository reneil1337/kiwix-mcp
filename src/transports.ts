import * as http from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { KiwixConfig } from "./types.js";

export type ServerFactory = () => McpServer;

export interface RunningHttpServer {
  server: http.Server;
  host: string;
  port: number;
  url: string;
  healthUrl: string;
  close(): Promise<void>;
}

interface HttpTransportOptions {
  host: string;
  port: number;
  mcpPath?: string;
  healthPath?: string;
  onError?: (err: unknown) => void;
}

function writeJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
  omitBody = false,
): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.setHeader("content-length", Buffer.byteLength(payload));
  for (const [key, value] of Object.entries(headers)) {
    res.setHeader(key, value);
  }
  if (omitBody) {
    res.end();
  } else {
    res.end(payload);
  }
}

function formatUrlHost(host: string): string {
  if (host.includes(":") && !host.startsWith("[")) {
    return `[${host}]`;
  }
  return host;
}

export async function startStdioTransport(
  createServer: ServerFactory,
): Promise<{ server: McpServer; transport: StdioServerTransport; close(): Promise<void> }> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  let closed = false;
  return {
    server,
    transport,
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      try {
        await transport.close();
      } catch {
        // Ignore transport close errors during shutdown.
      }
      try {
        await server.close();
      } catch {
        // Ignore server close errors during shutdown.
      }
    },
  };
}

export async function startHttpTransport(
  createServer: ServerFactory,
  options: HttpTransportOptions,
): Promise<RunningHttpServer> {
  const mcpPath = options.mcpPath ?? "/mcp";
  const healthPath = options.healthPath ?? "/healthz";
  const reportError = (err: unknown): void => {
    try {
      options.onError?.(err);
    } catch {
      // Never let an error callback failure break request handling.
    }
  };

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    let pathname: string;
    try {
      pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      pathname = req.url ?? "/";
    }
    const method = (req.method ?? "GET").toUpperCase();

    if (pathname === healthPath) {
      if (method === "GET" || method === "HEAD") {
        writeJson(res, 200, { status: "ok", service: "kiwix-mcp" }, {}, method === "HEAD");
        return;
      }
      writeJson(res, 405, { error: "Method not allowed" }, { Allow: "GET, HEAD" });
      return;
    }

    if (pathname === mcpPath) {
      if (method === "GET" || method === "DELETE") {
        writeJson(
          res,
          405,
          {
            jsonrpc: "2.0",
            error: { code: -32000, message: "Method not allowed in stateless mode." },
            id: null,
          },
          { Allow: "POST" },
        );
        return;
      }

      if (method !== "POST") {
        writeJson(
          res,
          405,
          {
            jsonrpc: "2.0",
            error: { code: -32000, message: "Method not allowed in stateless mode." },
            id: null,
          },
          { Allow: "POST" },
        );
        return;
      }

      let server: McpServer | undefined;
      let transport: StreamableHTTPServerTransport | undefined;
      let cleanedUp = false;

      const cleanup = (): void => {
        if (cleanedUp) {
          return;
        }
        cleanedUp = true;
        const closeTransport = transport;
        const closeServer = server;
        void (async () => {
          if (closeTransport) {
            try {
              await closeTransport.close();
            } catch {
              // Ignore transport close errors during cleanup.
            }
          }
          if (closeServer) {
            try {
              await closeServer.close();
            } catch {
              // Ignore server close errors during cleanup.
            }
          }
        })();
      };

      res.once("close", cleanup);

      try {
        server = createServer();
        transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        await server.connect(transport);
        await transport.handleRequest(req, res);
      } catch (err) {
        reportError(err);
        cleanup();
        if (!res.headersSent) {
          writeJson(res, 500, {
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal server error" },
            id: null,
          });
        } else if (!res.writableEnded) {
          res.end();
        }
      }
      return;
    }

    writeJson(res, 404, { error: "Not found" });
  };

  const httpServer = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err: unknown) => {
      reportError(err);
      if (!res.headersSent) {
        writeJson(res, 500, {
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      httpServer.off("listening", onListening);
      reject(err);
    };
    const onListening = (): void => {
      httpServer.off("error", onError);
      resolve();
    };
    httpServer.once("error", onError);
    httpServer.once("listening", onListening);
    httpServer.listen(options.port, options.host);
  });

  const address = httpServer.address();
  if (address === null || typeof address === "string") {
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    throw new Error("HTTP server did not bind to a TCP address");
  }

  const boundPort = address.port;
  const baseUrl = `http://${formatUrlHost(options.host)}:${boundPort}`;
  let closed = false;

  return {
    server: httpServer,
    host: options.host,
    port: boundPort,
    url: `${baseUrl}${mcpPath}`,
    healthUrl: `${baseUrl}${healthPath}`,
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve, reject) => {
        if (!httpServer.listening) {
          resolve();
          return;
        }
        httpServer.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    },
  };
}

export async function startTransport(
  createServer: ServerFactory,
  config: Pick<KiwixConfig, "transport" | "host" | "port">,
): Promise<{ mode: "stdio" | "http"; close(): Promise<void>; url?: string }> {
  if (config.transport === "http") {
    const running = await startHttpTransport(createServer, {
      host: config.host,
      port: config.port,
    });
    return {
      mode: "http",
      url: running.url,
      close: () => running.close(),
    };
  }

  const stdio = await startStdioTransport(createServer);
  return {
    mode: "stdio",
    close: () => stdio.close(),
  };
}

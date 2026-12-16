import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  startHttpTransport,
  startStdioTransport,
  startTransport,
  type RunningHttpServer,
  type ServerFactory,
} from "../src/transports.js";

function createTestServerFactory(): ServerFactory {
  return () => {
    const server = new McpServer({ name: "kiwix-mcp-test", version: "0.0.0" });
    server.registerTool(
      "ping",
      { description: "Return a fixed pong response" },
      async () => ({
        content: [{ type: "text" as const, text: "pong" }],
      }),
    );
    return server;
  };
}

describe("HTTP transport", () => {
  let running: RunningHttpServer | undefined;
  let client: Client | undefined;

  beforeEach(async () => {
    running = await startHttpTransport(createTestServerFactory(), {
      host: "127.0.0.1",
      port: 0,
    });
  });

  afterEach(async () => {
    if (client) {
      const activeClient = client;
      client = undefined;
      await activeClient.close().catch(() => undefined);
    }
    if (running) {
      const activeServer = running;
      running = undefined;
      await activeServer.close();
    }
  });

  it("binds to an ephemeral port and exposes urls", () => {
    expect(running).toBeDefined();
    expect(running!.port).toBeGreaterThan(0);
    expect(running!.host).toBe("127.0.0.1");
    expect(running!.url).toBe(`http://127.0.0.1:${running!.port}/mcp`);
    expect(running!.healthUrl).toBe(`http://127.0.0.1:${running!.port}/healthz`);
  });

  it("GET /healthz returns 200 with service status", async () => {
    const response = await fetch(running!.healthUrl);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({ status: "ok", service: "kiwix-mcp" });
  });

  it("HEAD /healthz returns 200 with json content type", async () => {
    const response = await fetch(running!.healthUrl, { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.text()).toBe("");
  });

  it("GET /mcp returns 405 Method Not Allowed with Allow: POST", async () => {
    const response = await fetch(running!.url, { method: "GET" });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed in stateless mode." },
      id: null,
    });
  });

  it("DELETE /mcp returns 405 Method Not Allowed with Allow: POST", async () => {
    const response = await fetch(running!.url, { method: "DELETE" });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed in stateless mode." },
      id: null,
    });
  });

  it("GET /unknown returns 404 Not Found", async () => {
    const response = await fetch(new URL("/unknown", running!.url));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found" });
  });

  it("handles a real MCP Streamable HTTP client roundtrip", async () => {
    const transport = new StreamableHTTPClientTransport(new URL(running!.url));
    client = new Client({ name: "kiwix-mcp-test-client", version: "0.0.0" });
    await client.connect(transport);

    const toolsResult = await client.listTools();
    expect(toolsResult.tools.map((tool) => tool.name)).toContain("ping");

    const callResult = await client.callTool({ name: "ping", arguments: {} });
    expect(callResult.content).toEqual([{ type: "text", text: "pong" }]);
  });

  it("supports custom mcpPath and healthPath options", async () => {
    const custom = await startHttpTransport(createTestServerFactory(), {
      host: "127.0.0.1",
      port: 0,
      mcpPath: "/custom-mcp",
      healthPath: "/custom-health",
    });
    try {
      expect(custom.url).toBe(`http://127.0.0.1:${custom.port}/custom-mcp`);
      expect(custom.healthUrl).toBe(`http://127.0.0.1:${custom.port}/custom-health`);

      const health = await fetch(custom.healthUrl);
      expect(health.status).toBe(200);

      const oldHealth = await fetch(`http://127.0.0.1:${custom.port}/healthz`);
      expect(oldHealth.status).toBe(404);

      const transport = new StreamableHTTPClientTransport(new URL(custom.url));
      const customClient = new Client({ name: "custom-client", version: "0.0.0" });
      try {
        await customClient.connect(transport);
        const result = await customClient.callTool({ name: "ping", arguments: {} });
        expect(result.content).toEqual([{ type: "text", text: "pong" }]);
      } finally {
        await customClient.close().catch(() => undefined);
      }
    } finally {
      await custom.close();
    }
  });

  it("reports handler errors via onError and returns internal error JSON-RPC", async () => {
    const errors: unknown[] = [];
    const failingFactory: ServerFactory = () => {
      throw new Error("factory failure");
    };
    const failing = await startHttpTransport(failingFactory, {
      host: "127.0.0.1",
      port: 0,
      onError: (err) => errors.push(err),
    });
    try {
      const response = await fetch(failing.url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "error-test", version: "0.0.0" },
          },
        }),
      });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
      expect(errors).toHaveLength(1);
    } finally {
      await failing.close();
    }
  });
});

describe("startTransport", () => {
  it("starts an HTTP transport when configured for http", async () => {
    const handle = await startTransport(createTestServerFactory(), {
      transport: "http",
      host: "127.0.0.1",
      port: 0,
    });
    try {
      expect(handle.mode).toBe("http");
      expect(handle.url).toBeDefined();
      const response = await fetch(handle.url!, { method: "GET" });
      expect(response.status).toBe(405);
    } finally {
      await handle.close();
    }
  });

  it("starts a stdio transport when configured for stdio", async () => {
    const handle = await startTransport(createTestServerFactory(), {
      transport: "stdio",
      host: "127.0.0.1",
      port: 0,
    });
    try {
      expect(handle.mode).toBe("stdio");
      expect(handle.url).toBeUndefined();
    } finally {
      await handle.close();
    }
  });
});

describe("startStdioTransport", () => {
  it("connects a server and closes cleanly", async () => {
    const handle = await startStdioTransport(createTestServerFactory());
    try {
      expect(handle.server).toBeInstanceOf(McpServer);
      expect(handle.transport).toBeDefined();
    } finally {
      await handle.close();
    }
  });
});

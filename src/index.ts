#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { createKiwixMcpServer, createKiwixServerContext } from "./server.js";
import { startTransport } from "./transports.js";

export async function main(options?: {
  env?: NodeJS.ProcessEnv;
  argv?: string[];
  loadDotenv?: boolean;
}): Promise<{ close(): Promise<void>; mode: "stdio" | "http"; url?: string }> {
  const config = loadConfig(options);
  const context = createKiwixServerContext(config);
  const handle = await startTransport(
    () => createKiwixMcpServer(context),
    config,
  );

  if (handle.mode === "http") {
    const authStatus = config.authKey !== undefined ? "enabled" : "disabled";
    console.error(
      `kiwix-mcp started in HTTP mode at ${handle.url ?? `${config.host}:${config.port}`} (kiwix-serve: ${config.baseUrl}, auth: ${authStatus})`,
    );
  } else {
    console.error(
      `kiwix-mcp started in stdio mode (kiwix-serve: ${config.baseUrl})`,
    );
  }

  return handle;
}

function resolveComparablePath(path: string): string | undefined {
  if (path.length === 0) {
    return undefined;
  }
  try {
    return realpathSync(path);
  } catch {
    try {
      return resolve(path);
    } catch {
      return undefined;
    }
  }
}

function isDirectEntryPoint(): boolean {
  const argvPath = process.argv[1];
  if (argvPath === undefined) {
    return false;
  }
  const invoked = resolveComparablePath(argvPath);
  const modulePath = resolveComparablePath(fileURLToPath(import.meta.url));
  return invoked !== undefined && modulePath !== undefined && invoked === modulePath;
}

if (isDirectEntryPoint()) {
  void (async () => {
    try {
      const handle = await main();
      let shuttingDown = false;
      const shutdown = (): void => {
        if (shuttingDown) {
          return;
        }
        shuttingDown = true;
        void handle
          .close()
          .catch((err: unknown) => {
            console.error(
              `kiwix-mcp shutdown error: ${err instanceof Error ? err.message : String(err)}`,
            );
          })
          .finally(() => {
            process.exit(0);
          });
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`kiwix-mcp failed to start: ${message}`);
      process.exit(1);
    }
  })();
}

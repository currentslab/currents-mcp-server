#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createCurrentsServer } from "./server.js";

async function main(): Promise<void> {
  const server = createCurrentsServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  if (!process.env.CURRENTS_API_KEY?.trim()) {
    console.error(
      "currents-mcp: CURRENTS_API_KEY is not set. Tools will return API key setup instructions until it is configured.",
    );
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`currents-mcp: fatal error: ${message}`);
  process.exit(1);
});

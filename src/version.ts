import { readFileSync } from "node:fs";

function readPackageVersion(): string {
  try {
    const packageUrl = new URL("../package.json", import.meta.url);
    const parsed = JSON.parse(readFileSync(packageUrl, "utf8")) as {
      version?: unknown;
    };
    return typeof parsed.version === "string" && parsed.version.trim()
      ? parsed.version.trim()
      : "0.1.0";
  } catch {
    return "0.1.0";
  }
}

export const VERSION = readPackageVersion();

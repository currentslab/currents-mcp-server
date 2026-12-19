import { describe, expect, it } from "vitest";
import {
  CurrentsApiError,
  CurrentsClient,
  DEFAULT_BASE_URL,
  PRICING_URL,
  SIGNUP_URL,
} from "../src/client.js";
import { VERSION } from "../src/version.js";
import { createMockFetch, jsonResponse, requestHeaders } from "./helpers.js";

function makeClient(
  responder?: Parameters<typeof createMockFetch>[0],
  options: { apiKey?: string; baseUrl?: string; version?: string } = {},
) {
  const mock = createMockFetch(
    responder ?? (() => jsonResponse({ status: "ok" })),
  );
  const client = new CurrentsClient({
    apiKey: "apiKey" in options ? options.apiKey : "secret-key",
    baseUrl: options.baseUrl,
    version: options.version,
    fetchImpl: mock.fetchImpl,
  });
  return { client, calls: mock.calls };
}

async function expectApiError(
  promise: Promise<unknown>,
): Promise<CurrentsApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(CurrentsApiError);
    return error as CurrentsApiError;
  }
  throw new Error("Expected CurrentsApiError");
}

describe("CurrentsClient URL building", () => {
  it("uses the default base URL and trims trailing slashes", () => {
    const { client } = makeClient(undefined, { baseUrl: "https://example.test///" });
    expect(client.buildUrl("/v2/search")).toBe("https://example.test/v2/search");
    expect(DEFAULT_BASE_URL).toBe("https://api.currentsapi.services");
  });

  it("serializes defined params and skips undefined, null, and empty strings", () => {
    const { client } = makeClient();
    const url = client.buildUrl("/v2/search", {
      keywords: "ai news",
      language: "en",
      limit: 10,
      highlights: true,
      cursor: undefined,
      country: null,
      category: "",
    });
    expect(url).toBe(
      "https://api.currentsapi.services/v2/search?keywords=ai+news&language=en&limit=10&highlights=true",
    );
  });

  it("adds no question mark when there are no query params", () => {
    const { client } = makeClient();
    expect(client.buildUrl("/v2/available/categories")).toBe(
      "https://api.currentsapi.services/v2/available/categories",
    );
  });
});

describe("CurrentsClient attribution and auth headers", () => {
  it("sends Bearer auth and attribution headers on every request", async () => {
    const { client, calls } = makeClient(() =>
      jsonResponse({ status: "ok" }),
    );

    await client.request("/v2/latest-news", { page_size: 10 });
    await client.request("/v2/search", { keywords: "ai" });

    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const headers = requestHeaders(call);
      expect(headers.Authorization).toBe("Bearer secret-key");
      expect(headers["X-Currents-Integration"]).toBe("currents-mcp");
      expect(headers["User-Agent"]).toBe(`currents-mcp/${VERSION}`);
      expect(headers.Accept).toBe("application/json");
    }
  });

  it("uses a custom version in User-Agent when configured", async () => {
    const { client, calls } = makeClient(
      () => jsonResponse({ status: "ok" }),
      { version: "9.8.7" },
    );
    await client.request("/v2/available/languages");
    expect(requestHeaders(calls[0]!)["User-Agent"]).toBe(
      "currents-mcp/9.8.7",
    );
  });

  it("returns actionable setup instructions without fetching when CURRENTS_API_KEY is missing", async () => {
    const { client, calls } = makeClient(undefined, { apiKey: "" });
    const error = await expectApiError(client.request("/v2/search"));
    expect(calls).toHaveLength(0);
    expect(error.status).toBe(401);
    expect(error.message).toContain("CURRENTS_API_KEY");
    expect(error.message).toContain(SIGNUP_URL);
  });

  it("reads CURRENTS_API_KEY and CURRENTS_API_BASE_URL from the environment by default", async () => {
    const previousKey = process.env.CURRENTS_API_KEY;
    const previousBase = process.env.CURRENTS_API_BASE_URL;
    process.env.CURRENTS_API_KEY = "env-key";
    process.env.CURRENTS_API_BASE_URL = "https://env.example.test";
    const fetchMock = createMockFetch(() => jsonResponse({ status: "ok" }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock.fetchImpl;
    try {
      const client = new CurrentsClient();
      expect(client.buildUrl("/v2/search")).toBe(
        "https://env.example.test/v2/search",
      );
      await client.request("/v2/search");
      expect(requestHeaders(fetchMock.calls[0]!).Authorization).toBe(
        "Bearer env-key",
      );
    } finally {
      globalThis.fetch = originalFetch;
      if (previousKey === undefined) {
        delete process.env.CURRENTS_API_KEY;
      } else {
        process.env.CURRENTS_API_KEY = previousKey;
      }
      if (previousBase === undefined) {
        delete process.env.CURRENTS_API_BASE_URL;
      } else {
        process.env.CURRENTS_API_BASE_URL = previousBase;
      }
    }
  });
});

describe("CurrentsClient API error formatting", () => {
  it("formats 401 with registration link and API detail", async () => {
    const { client } = makeClient(() =>
      jsonResponse(
        { status: "401", code: "UNAUTHORIZED", message: "Invalid token" },
        { status: 401 },
      ),
    );
    const error = await expectApiError(client.request("/v2/search"));
    expect(error.status).toBe(401);
    expect(error.message).toContain("401");
    expect(error.message).toContain("Invalid token");
    expect(error.message).toContain("CURRENTS_API_KEY");
    expect(error.message).toContain(SIGNUP_URL);
  });

  it("formats 403 with paid plan guidance and pricing link", async () => {
    const { client } = makeClient(() =>
      jsonResponse(
        {
          status: "403",
          code: "FORBIDDEN",
          message: "Story drill-down requires a paid plan",
        },
        { status: 403 },
      ),
    );
    const error = await expectApiError(client.request("/v2/stories/sty_x"));
    expect(error.status).toBe(403);
    expect(error.message).toContain("paid plan");
    expect(error.message).toContain(PRICING_URL);
    expect(error.message).toContain("Story drill-down requires a paid plan");
  });

  it("formats 404 with feature flag and not-found guidance", async () => {
    const { client } = makeClient(() =>
      jsonResponse(
        {
          status: "error",
          code: "NOT_FOUND",
          message: "endpoint does not exist",
        },
        { status: 404 },
      ),
    );
    const error = await expectApiError(client.request("/v2/stories"));
    expect(error.status).toBe(404);
    expect(error.message).toContain("feature flag");
    expect(error.message).toContain("endpoint does not exist");
  });

  it("formats 429 with the Retry-After header", async () => {
    const { client } = makeClient(() =>
      jsonResponse(
        {
          status: "429",
          code: "RATE_LIMIT_EXCEEDED",
          message: "API quota exceeded.",
        },
        { status: 429, headers: { "Retry-After": "45" } },
      ),
    );
    const error = await expectApiError(client.request("/v2/latest-news"));
    expect(error.status).toBe(429);
    expect(error.message).toContain("Rate limit exceeded");
    expect(error.message).toContain("Retry-After: 45");
    expect(error.message).toContain("API quota exceeded.");
  });

  it("formats 400 with field error details", async () => {
    const { client } = makeClient(() =>
      jsonResponse(
        {
          status: "400",
          code: "INVALID_QUERY",
          message: "Invalid parameters",
          details: { errors: { company_id: "malformed id" } },
        },
        { status: 400 },
      ),
    );
    const error = await expectApiError(client.request("/v2/search"));
    expect(error.status).toBe(400);
    expect(error.message).toContain("Request rejected (400)");
    expect(error.message).toContain("company_id: malformed id");
  });

  it("formats 503 with Retry-After when present", async () => {
    const { client } = makeClient(() =>
      jsonResponse(
        {
          status: "503",
          code: "SERVICE_BUSY",
          message: "Please retry shortly.",
        },
        { status: 503, headers: { "Retry-After": "2" } },
      ),
    );
    const error = await expectApiError(client.request("/v2/latest-news"));
    expect(error.message).toContain("Service unavailable (503)");
    expect(error.message).toContain("Retry-After: 2");
  });

  it("formats network failures with base URL guidance", async () => {
    const { client } = makeClient(async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    });
    const error = await expectApiError(client.request("/v2/search"));
    expect(error.status).toBeUndefined();
    expect(error.message).toContain("Failed to reach the Currents API");
    expect(error.message).toContain("CURRENTS_API_BASE_URL");
  });

  it("formats non-JSON success responses", async () => {
    const { client } = makeClient(
      () => new Response("<html>ok</html>", { status: 200 }),
    );
    const error = await expectApiError(client.request("/v2/search"));
    expect(error.message).toContain("non-JSON response");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { PRICING_URL, SIGNUP_URL } from "../src/client.js";
import { createCurrentsServer } from "../src/server.js";
import { VERSION } from "../src/version.js";
import {
  connectClient,
  createMockFetch,
  isToolError,
  jsonResponse,
  requestHeaders,
  toolText,
  type FetchCall,
} from "./helpers.js";

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    const close = cleanup.pop();
    if (close) {
      await close();
    }
  }
});

async function setup(
  responder: (call: FetchCall) => Response | Promise<Response>,
  options: { apiKey?: string; baseUrl?: string; version?: string } = {},
) {
  const mock = createMockFetch(responder);
  const server = createCurrentsServer({
    apiKey: "apiKey" in options ? options.apiKey : "test-key",
    baseUrl: options.baseUrl,
    version: options.version ?? VERSION,
    fetchImpl: mock.fetchImpl,
  });
  const { client, close } = await connectClient(server);
  cleanup.push(close);
  return { client, calls: mock.calls };
}

function parseUrl(raw: string): URL {
  return new URL(raw);
}

const baseArticle = {
  id: "11111111-1111-1111-1111-111111111111",
  title: "Test headline",
  description: "Short summary of the story.",
  url: "https://news.example.com/story",
  author: "Jane Doe",
  image: "https://img.example.com/secret-image.jpg",
  language: "en",
  category: ["technology"],
  source_category: "secret-source-category",
  domain: "news.example.com",
  source: { id: "src-secret", name: "Secret Source Name" },
  published: "2026-12-19 10:00:00 +0000",
  meta: { secret_key: "should-not-appear" },
};

describe("tool registration", () => {
  it("registers exactly the six expected tools", async () => {
    const { client } = await setup(() => jsonResponse({ status: "ok" }));
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    expect(names).toEqual([
      "count_news_volume",
      "get_latest_news",
      "get_news_stories",
      "list_news_filters",
      "resolve_company",
      "search_news",
    ]);
    for (const tool of listed.tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.description).toBeTruthy();
    }
  });
});

describe("get_latest_news", () => {
  it("uses default language en and page_size 10, sends attribution headers, and shapes slim output", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        news: [baseArticle],
        page: 1,
        delta_cursor: "delta-token-1",
        has_more_updates: false,
        notices: [{ message: "Plan window applied." }],
      }),
    );

    const result = await client.callTool({
      name: "get_latest_news",
      arguments: {},
    });

    expect(isToolError(result)).toBe(false);
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    const url = parseUrl(call.url);
    expect(url.origin).toBe("https://api.currentsapi.services");
    expect(url.pathname).toBe("/v2/latest-news");
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      language: "en",
      page_size: "10",
    });
    const headers = requestHeaders(call);
    expect(headers.Authorization).toBe("Bearer test-key");
    expect(headers["X-Currents-Integration"]).toBe("currents-mcp");
    expect(headers["User-Agent"]).toBe(`currents-mcp/${VERSION}`);

    const text = toolText(result);
    expect(text).toContain("Latest news — 1 article, page 1");
    expect(text).toContain("Test headline");
    expect(text).toContain("url: https://news.example.com/story");
    expect(text).toContain("id: 11111111-1111-1111-1111-111111111111");
    expect(text).toContain("published: 2026-12-19 10:00:00 +0000");
    expect(text).toContain("author: Jane Doe");
    expect(text).toContain("category: technology");
    expect(text).toContain("domain: news.example.com");
    expect(text).toContain("description: Short summary of the story.");
    expect(text).toContain("delta_cursor: delta-token-1");
    expect(text).toContain("has_more_updates: false");
    expect(text).toContain("- Plan window applied.");
    expect(text).not.toContain("secret-image");
    expect(text).not.toContain("secret-source-category");
    expect(text).not.toContain("Secret Source Name");
    expect(text).not.toContain("should-not-appear");
  });

  it("forwards all supported filters and optional delta parameters", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        news: [
          {
            ...baseArticle,
            story_id: "sty_1234",
            highlights: ["AI stocks rose."],
          },
        ],
        page: 2,
      }),
    );

    const result = await client.callTool({
      name: "get_latest_news",
      arguments: {
        language: "fr",
        country: "FR",
        category: "business",
        domain: "example.com",
        domain_not: "spam.com",
        page_size: 25,
        page_number: 2,
        include_story_id: true,
        since_cursor: "delta-token-0",
        delta_overlap_minutes: 15,
      },
    });

    expect(isToolError(result)).toBe(false);
    const url = parseUrl(calls[0]!.url);
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      language: "fr",
      country: "FR",
      category: "business",
      domain: "example.com",
      domain_not: "spam.com",
      page_size: "25",
      page_number: "2",
      include_story_id: "true",
      since_cursor: "delta-token-0",
      delta_overlap_minutes: "15",
    });
    const text = toolText(result);
    expect(text).toContain("story_id: sty_1234");
    expect(text).toContain("highlights: AI stocks rose.");
    expect(text).toContain("page 2");
  });
});

describe("search_news", () => {
  it("uses default language en and limit 10 and formats slim search results", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        news: [
          {
            ...baseArticle,
            story_id: "sty_search",
            highlights: ["Highlight one.", "Highlight two."],
          },
        ],
        page: 1,
        next_cursor: "next-token-1",
        delta_cursor: "delta-token-2",
        has_more_updates: true,
        query_matched: "ai",
        reason: "matched",
        partial: true,
        searched_start_date: "2026-12-01T00:00:00Z",
        searched_end_date: "2026-12-10T00:00:00Z",
        notices: [{ message: "Result cap applied." }],
      }),
    );

    const result = await client.callTool({
      name: "search_news",
      arguments: {},
    });

    expect(isToolError(result)).toBe(false);
    const url = parseUrl(calls[0]!.url);
    expect(url.pathname).toBe("/v2/search");
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      language: "en",
      limit: "10",
    });

    const text = toolText(result);
    expect(text).toContain("Search results — 1 article");
    expect(text).toContain("query_matched: ai");
    expect(text).toContain("next_cursor: next-token-1");
    expect(text).toContain("delta_cursor: delta-token-2");
    expect(text).toContain("has_more_updates: true");
    expect(text).toContain("partial: true");
    expect(text).toContain("searched_start_date: 2026-12-01T00:00:00Z");
    expect(text).toContain("searched_end_date: 2026-12-10T00:00:00Z");
    expect(text).toContain("highlights: Highlight one. | Highlight two.");
    expect(text).toContain("story_id: sty_search");
    expect(text).toContain("- Result cap applied.");
    expect(text).not.toContain("secret-image");
  });

  it("forwards search filters, pagination, highlights, and company options", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({ status: "ok", news: [], page: 1, next_cursor: null }),
    );

    const result = await client.callTool({
      name: "search_news",
      arguments: {
        keywords: "nvidia",
        query: "AI chips",
        language: "de",
        country: "DE",
        category: "technology",
        domain: "example.com",
        domain_not: "spam.com",
        start_date: "2026-12-01",
        end_date: "2026-12-10",
        limit: 7,
        cursor: "cursor-1",
        since_cursor: "delta-0",
        delta_overlap_minutes: 30,
        highlights: true,
        company_id: "cmp_us_sec_0001045810",
        company_prominence: "primary",
        include_story_id: true,
      },
    });

    expect(isToolError(result)).toBe(false);
    const url = parseUrl(calls[0]!.url);
    expect(url.pathname).toBe("/v2/search");
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      keywords: "nvidia",
      query: "AI chips",
      language: "de",
      country: "DE",
      category: "technology",
      domain: "example.com",
      domain_not: "spam.com",
      start_date: "2026-12-01",
      end_date: "2026-12-10",
      limit: "7",
      cursor: "cursor-1",
      since_cursor: "delta-0",
      delta_overlap_minutes: "30",
      highlights: "true",
      company_id: "cmp_us_sec_0001045810",
      company_prominence: "primary",
      include_story_id: "true",
    });
    expect(toolText(result)).toContain("No articles returned.");
  });
});

describe("resolve_company", () => {
  it("calls /v2/companies/resolve with query (not q) and formats candidates", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        query: "NVDA",
        market: "US",
        resolution: {
          input_type: "ticker",
          normalized_input: "nvda",
          state: "unique",
          state_reason: "single_candidate",
          risk_class: "plain",
          expansion_policy: "allow",
          candidate_count: 1,
        },
        candidates: [
          {
            company_id: "cmp_us_sec_0001045810",
            legal_name: "NVIDIA CORP",
            display_name: "NVIDIA Corporation",
            entity_type: "operating_issuer",
            company_status: "active",
            company_status_reason: null,
            match: {
              type: "current_ticker",
              value: "NVDA",
              confidence: "high",
              risk_class: "plain",
            },
            primary_security: {
              ticker: "NVDA",
              exchange: "NASDAQ",
              market: "US",
              security_type: "common_stock",
              status: "active",
              is_primary: true,
              valid_from: null,
              valid_to: null,
              successor_ticker: null,
              figi: "secret-figi",
              composite_figi: "secret-composite-figi",
              share_class_figi: null,
              provenance: [
                {
                  source: "sec_edgar_company_tickers_exchange",
                  observed_at: "2026-12-01T00:00:00Z",
                  confidence: "high",
                  source_url: null,
                },
              ],
            },
            input_security: null,
            coverage: {
              market: "US",
              evidence_status: "validated",
              reference_updated_at: "2026-12-01T00:00:00Z",
            },
            risk_flags: ["low_confidence_match"],
          },
        ],
      }),
    );

    const result = await client.callTool({
      name: "resolve_company",
      arguments: { query: "NVDA", input_type: "ticker" },
    });

    expect(isToolError(result)).toBe(false);
    const url = parseUrl(calls[0]!.url);
    expect(url.pathname).toBe("/v2/companies/resolve");
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      query: "NVDA",
      market: "US",
      limit: "5",
      input_type: "ticker",
    });

    const text = toolText(result);
    expect(text).toContain('Company resolution: "NVDA" (market US)');
    expect(text).toContain("state: unique");
    expect(text).toContain("state_reason: single_candidate");
    expect(text).toContain("candidates: 1");
    expect(text).toContain("expansion_policy: allow");
    expect(text).toContain("[1] NVIDIA CORP (NVIDIA Corporation)");
    expect(text).toContain("company_id: cmp_us_sec_0001045810");
    expect(text).toContain("ticker: NVDA (NASDAQ)");
    expect(text).toContain("status: active");
    expect(text).toContain("confidence: high");
    expect(text).toContain('match: current_ticker "NVDA"');
    expect(text).toContain("risk_flags: low_confidence_match");
    expect(text).not.toContain("secret-figi");
    expect(text).not.toContain("provenance");
  });

  it("reports no candidates cleanly and supports custom limit", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        query: "NOBODY",
        market: "US",
        resolution: {
          input_type: "name",
          normalized_input: "nobody",
          state: "no_match",
          state_reason: "no_candidates",
          risk_class: null,
          expansion_policy: null,
          candidate_count: 0,
        },
        candidates: [],
      }),
    );

    const result = await client.callTool({
      name: "resolve_company",
      arguments: { query: "NOBODY", limit: 10 },
    });

    expect(isToolError(result)).toBe(false);
    const url = parseUrl(calls[0]!.url);
    expect(url.searchParams.get("limit")).toBe("10");
    expect(toolText(result)).toContain("No candidates matched.");
  });
});

describe("get_news_stories", () => {
  it("lists stories with limit mapped to page_size and formats slim summaries", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        stories: [
          {
            story_id: "sty_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            language: "en",
            article_count: 4,
            unique_domain_count: 3,
            first_published: "2026-12-19T08:00:00Z",
            last_published: "2026-12-19T10:00:00Z",
            categories: ["technology", "business"],
            countries: ["US"],
            lead_article: {
              ...baseArticle,
              title: "Lead story title",
              url: "https://news.example.com/lead",
            },
            sample_articles: [
              {
                id: "sample-1",
                title: "Sample story title",
                url: "https://sample.example.com/story",
                domain: "sample.example.com",
                published: "2026-12-19T09:00:00Z",
                extra_secret: "sample-secret",
              },
            ],
          },
        ],
        next_cursor: "stories-next-1",
        delta_cursor: "stories-delta-1",
        has_more_updates: false,
        notices: [],
      }),
    );

    const result = await client.callTool({
      name: "get_news_stories",
      arguments: {
        keywords: "ai",
        country: "US",
        min_articles: 2,
        limit: 15,
      },
    });

    expect(isToolError(result)).toBe(false);
    const url = parseUrl(calls[0]!.url);
    expect(url.pathname).toBe("/v2/stories");
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      language: "en",
      country: "US",
      keywords: "ai",
      min_articles: "2",
      page_size: "15",
    });
    expect(url.searchParams.has("limit")).toBe(false);

    const text = toolText(result);
    expect(text).toContain("News stories — 1 story");
    expect(text).toContain(
      "[1] Story sty_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    );
    expect(text).toContain("articles: 4 | domains: 3 | language: en");
    expect(text).toContain(
      "published: 2026-12-19T08:00:00Z -> 2026-12-19T10:00:00Z",
    );
    expect(text).toContain("categories: technology, business");
    expect(text).toContain("countries: US");
    expect(text).toContain("lead: Lead story title");
    expect(text).toContain("lead_url: https://news.example.com/lead");
    expect(text).toContain("Sample story title");
    expect(text).toContain("next_cursor: stories-next-1");
    expect(text).toContain("delta_cursor: stories-delta-1");
    expect(text).not.toContain("secret-image");
    expect(text).not.toContain("sample-secret");
  });

  it("fetches a story drill-down when story_id is provided", async () => {
    const story = {
      story_id: "sty_drill",
      language: "en",
      article_count: 2,
      unique_domain_count: 2,
      first_published: "2026-12-19T08:00:00Z",
      last_published: "2026-12-19T10:00:00Z",
      categories: ["technology"],
      countries: ["US"],
      lead_article: baseArticle,
      sample_articles: [],
    };
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        ...story,
        story,
        articles: [
          { ...baseArticle, id: "member-1", title: "Member one" },
          { ...baseArticle, id: "member-2", title: "Member two" },
        ],
        next_cursor: "member-next",
        notices: [{ message: "Free preview note." }],
      }),
    );

    const result = await client.callTool({
      name: "get_news_stories",
      arguments: { story_id: "sty_drill", limit: 5, cursor: "member-cursor" },
    });

    expect(isToolError(result)).toBe(false);
    const url = parseUrl(calls[0]!.url);
    expect(url.pathname).toBe("/v2/stories/sty_drill");
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      page_size: "5",
      cursor: "member-cursor",
    });

    const text = toolText(result);
    expect(text).toContain("Story sty_drill");
    expect(text).toContain("members: 2");
    expect(text).toContain("next_cursor: member-next");
    expect(text).toContain("Member one");
    expect(text).toContain("Member two");
    expect(text).toContain("- Free preview note.");
  });
});

describe("count_news_volume", () => {
  it("calls /v2/search/count with granularity and formats total, window, buckets, and notices", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        total: 1234,
        count_mode: "exact",
        count_cap: null,
        granularity: "day",
        window: {
          start_date: "2026-12-18T00:00:00Z",
          end_date: "2026-12-19T00:00:00Z",
          timezone: "UTC",
        },
        buckets: [
          {
            bucket_start: "2026-12-18T00:00:00Z",
            bucket_end: "2026-12-19T00:00:00Z",
            count: 1234,
          },
        ],
        notices: [{ message: "Count cached." }],
      }),
    );

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T12:34:56Z"));
    let result;
    try {
      result = await client.callTool({
        name: "count_news_volume",
        arguments: { keywords: "ai", granularity: "day" },
      });
    } finally {
      vi.useRealTimers();
    }

    expect(isToolError(result)).toBe(false);
    const url = parseUrl(calls[0]!.url);
    expect(url.pathname).toBe("/v2/search/count");
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      keywords: "ai",
      language: "en",
      start_date: "2026-12-19T12:34:56Z",
      granularity: "day",
    });

    const text = toolText(result);
    expect(text).toContain("News volume: 1234");
    expect(text).toContain("count_mode: exact | granularity: day");
    expect(text).toContain(
      "window: 2026-12-18T00:00:00Z to 2026-12-19T00:00:00Z (UTC)",
    );
    expect(text).toContain("buckets:");
    expect(text).toContain(
      "- 2026-12-18T00:00:00Z -> 2026-12-19T00:00:00Z: 1234",
    );
    expect(text).toContain("- Count cached.");
  });

  it("defaults granularity to none, supports language=all, and forwards count filters", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        total: 0,
        count_mode: "exact",
        count_cap: null,
        granularity: "none",
        window: {
          start_date: "2026-12-01T00:00:00Z",
          end_date: "2026-12-02T00:00:00Z",
          timezone: "UTC",
        },
        buckets: [],
        notices: [],
      }),
    );

    const result = await client.callTool({
      name: "count_news_volume",
      arguments: {
        query: "election",
        language: "all",
        country: "US",
        category: "politics",
        domain: "example.com",
        domain_not: "spam.com",
        company_id: "cmp_us_sec_0001045810",
        start_date: "2026-12-01",
        end_date: "2026-12-02",
      },
    });

    expect(isToolError(result)).toBe(false);
    const url = parseUrl(calls[0]!.url);
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      query: "election",
      language: "all",
      country: "US",
      category: "politics",
      domain: "example.com",
      domain_not: "spam.com",
      company_id: "cmp_us_sec_0001045810",
      start_date: "2026-12-01",
      end_date: "2026-12-02",
      granularity: "none",
    });
    expect(toolText(result)).toContain("News volume: 0");
    expect(toolText(result)).not.toContain("buckets:");
  });

  it("defaults start_date to 24 hours ago in RFC 3339 UTC and treats empty string as omitted", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        total: 5,
        count_mode: "exact",
        count_cap: null,
        granularity: "none",
        window: {
          start_date: "2026-12-17T00:00:00Z",
          end_date: "2026-12-20T00:00:00Z",
          timezone: "UTC",
        },
        buckets: [],
        notices: [],
      }),
    );

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T23:59:00Z"));
    try {
      const omitted = await client.callTool({
        name: "count_news_volume",
        arguments: { keywords: "AI" },
      });
      expect(isToolError(omitted)).toBe(false);

      const empty = await client.callTool({
        name: "count_news_volume",
        arguments: { keywords: "AI", start_date: "" },
      });
      expect(isToolError(empty)).toBe(false);
    } finally {
      vi.useRealTimers();
    }

    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const url = parseUrl(call.url);
      expect(url.searchParams.get("start_date")).toBe("2026-12-19T23:59:00Z");
    }
  });

  it("preserves an explicit caller-provided start_date untouched", async () => {
    const { client, calls } = await setup(() =>
      jsonResponse({
        status: "ok",
        total: 2,
        count_mode: "exact",
        count_cap: null,
        granularity: "none",
        window: {
          start_date: "2026-11-01T00:00:00Z",
          end_date: "2026-11-05T00:00:00Z",
          timezone: "UTC",
        },
        buckets: [],
        notices: [],
      }),
    );

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    try {
      const result = await client.callTool({
        name: "count_news_volume",
        arguments: {
          keywords: "AI",
          start_date: "2026-11-01T00:00:00Z",
        },
      });
      expect(isToolError(result)).toBe(false);
    } finally {
      vi.useRealTimers();
    }

    const url = parseUrl(calls[0]!.url);
    expect(url.searchParams.get("start_date")).toBe("2026-11-01T00:00:00Z");
  });
});

describe("list_news_filters", () => {
  const responses: Record<string, unknown> = {
    "/v2/available/categories": {
      categories: ["technology", "business"],
      status: "ok",
    },
    "/v2/available/languages": { languages: ["en", "fr"], status: "ok" },
    "/v2/available/regions": { regions: ["US", "GB"], status: "ok" },
  };

  it("fetches all three resources once and reuses the session cache", async () => {
    const { client, calls } = await setup((call) => {
      const url = parseUrl(call.url);
      return jsonResponse(responses[url.pathname]);
    });

    const first = await client.callTool({
      name: "list_news_filters",
      arguments: {},
    });
    expect(isToolError(first)).toBe(false);
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      const headers = requestHeaders(call);
      expect(headers.Authorization).toBe("Bearer test-key");
      expect(headers["X-Currents-Integration"]).toBe("currents-mcp");
      expect(headers["User-Agent"]).toBe(`currents-mcp/${VERSION}`);
    }
    const firstText = toolText(first);
    expect(firstText).toContain("categories (2): technology, business");
    expect(firstText).toContain("languages (2): en, fr");
    expect(firstText).toContain("regions (2): US, GB");

    const second = await client.callTool({
      name: "list_news_filters",
      arguments: { resource: "all" },
    });
    expect(isToolError(second)).toBe(false);
    expect(calls).toHaveLength(3);
    expect(toolText(second)).toBe(firstText);

    const third = await client.callTool({
      name: "list_news_filters",
      arguments: { resource: "categories" },
    });
    expect(isToolError(third)).toBe(false);
    expect(calls).toHaveLength(3);
    expect(toolText(third)).toBe(
      "News filter values (cached for this session):\ncategories (2): technology, business",
    );
  });

  it("caches each resource independently and does not cache failures", async () => {
    let failRegions = true;
    const { client, calls } = await setup((call) => {
      const url = parseUrl(call.url);
      if (url.pathname === "/v2/available/regions" && failRegions) {
        return jsonResponse(
          { status: "503", code: "SERVICE_BUSY", message: "temporarily busy" },
          { status: 503 },
        );
      }
      return jsonResponse(responses[url.pathname]);
    });

    const categories = await client.callTool({
      name: "list_news_filters",
      arguments: { resource: "categories" },
    });
    expect(isToolError(categories)).toBe(false);
    expect(calls).toHaveLength(1);

    const languages = await client.callTool({
      name: "list_news_filters",
      arguments: { resource: "languages" },
    });
    expect(isToolError(languages)).toBe(false);
    expect(calls).toHaveLength(2);

    const failedRegions = await client.callTool({
      name: "list_news_filters",
      arguments: { resource: "regions" },
    });
    expect(isToolError(failedRegions)).toBe(true);
    expect(calls).toHaveLength(3);

    failRegions = false;
    const all = await client.callTool({
      name: "list_news_filters",
      arguments: { resource: "all" },
    });
    expect(isToolError(all)).toBe(false);
    expect(calls).toHaveLength(4);
    const text = toolText(all);
    expect(text).toContain("categories (2): technology, business");
    expect(text).toContain("languages (2): en, fr");
    expect(text).toContain("regions (2): US, GB");
  });
});

describe("actionable tool errors", () => {
  it("formats 401 responses through a tool", async () => {
    const { client } = await setup(() =>
      jsonResponse(
        { status: "401", code: "UNAUTHORIZED", message: "Invalid token" },
        { status: 401 },
      ),
    );
    const result = await client.callTool({
      name: "get_latest_news",
      arguments: {},
    });
    expect(isToolError(result)).toBe(true);
    const text = toolText(result);
    expect(text).toContain("401");
    expect(text).toContain("Invalid token");
    expect(text).toContain(SIGNUP_URL);
  });

  it("returns setup instructions through a tool when the API key is missing", async () => {
    const { client, calls } = await setup(
      () => jsonResponse({ status: "ok" }),
      { apiKey: "" },
    );
    const result = await client.callTool({
      name: "search_news",
      arguments: { keywords: "ai" },
    });
    expect(isToolError(result)).toBe(true);
    expect(calls).toHaveLength(0);
    const text = toolText(result);
    expect(text).toContain("CURRENTS_API_KEY");
    expect(text).toContain(SIGNUP_URL);
  });

  it("formats 403 paid-plan responses through a tool", async () => {
    const { client } = await setup(() =>
      jsonResponse(
        {
          status: "403",
          code: "FORBIDDEN",
          message:
            "Story drill-down (/v2/stories/<story_id>) requires a paid plan",
        },
        { status: 403 },
      ),
    );
    const result = await client.callTool({
      name: "get_news_stories",
      arguments: { story_id: "sty_drill" },
    });
    expect(isToolError(result)).toBe(true);
    const text = toolText(result);
    expect(text).toContain("paid plan");
    expect(text).toContain(PRICING_URL);
  });

  it("formats 404 feature-flag responses through a tool", async () => {
    const { client } = await setup(() =>
      jsonResponse(
        {
          status: "error",
          code: "NOT_FOUND",
          message: "endpoint does not exist",
        },
        { status: 404 },
      ),
    );
    const result = await client.callTool({
      name: "count_news_volume",
      arguments: { keywords: "ai" },
    });
    expect(isToolError(result)).toBe(true);
    const text = toolText(result);
    expect(text).toContain("feature flag");
    expect(text).toContain("endpoint does not exist");
  });

  it("formats 429 responses with Retry-After through a tool", async () => {
    const { client } = await setup(() =>
      jsonResponse(
        {
          status: "429",
          code: "RATE_LIMIT_EXCEEDED",
          message: "API quota exceeded.",
          upgrade_url: "https://currentsapi.services/en/product/price",
        },
        { status: 429, headers: { "Retry-After": "120" } },
      ),
    );
    const result = await client.callTool({
      name: "resolve_company",
      arguments: { query: "NVDA" },
    });
    expect(isToolError(result)).toBe(true);
    const text = toolText(result);
    expect(text).toContain("Rate limit exceeded");
    expect(text).toContain("Retry-After: 120");
    expect(text).toContain("API quota exceeded.");
  });
});

describe("description truncation", () => {
  it("caps long article descriptions to keep model context compact", async () => {
    const longBody = "Quarterly revenue beat analyst estimates across data center and enterprise segments. ".repeat(
      40,
    );
    const { client } = await setup(() =>
      jsonResponse({
        status: "ok",
        news: [
          {
            ...baseArticle,
            description: longBody,
          },
        ],
      }),
    );

    const result = await client.callTool({
      name: "search_news",
      arguments: { keywords: "revenue", limit: 1 },
    });

    expect(isToolError(result)).toBe(false);
    const text = toolText(result);
    const descLine = text.split("\n").find((line) => line.startsWith("description: "));
    expect(descLine).toBeDefined();
    const descBody = descLine!.slice("description: ".length);
    expect(descBody.endsWith("...")).toBe(true);
    expect(descBody.length).toBeLessThanOrEqual(503);
    expect(text.length).toBeLessThan(1200);
  });

  it("caps long lead_article descriptions in get_news_stories", async () => {
    const longLead = "Central bank officials signaled steady interest rates amid easing inflation readings. ".repeat(
      35,
    );
    const { client } = await setup(() =>
      jsonResponse({
        status: "ok",
        stories: [
          {
            story_id: "sty_trunc-test",
            language: "en",
            article_count: 2,
            unique_domain_count: 2,
            lead_article: {
              ...baseArticle,
              description: longLead,
            },
          },
        ],
      }),
    );

    const result = await client.callTool({
      name: "get_news_stories",
      arguments: { limit: 1 },
    });

    expect(isToolError(result)).toBe(false);
    const text = toolText(result);
    const descLine = text.split("\n").find((line) => line.startsWith("description: "));
    expect(descLine).toBeDefined();
    const descBody = descLine!.slice("description: ".length);
    expect(descBody.endsWith("...")).toBe(true);
    expect(descBody.length).toBeLessThanOrEqual(503);
  });
});

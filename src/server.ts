import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  CurrentsApiError,
  CurrentsClient,
  DEFAULT_BASE_URL,
  type QueryValue,
} from "./client.js";
import {
  formatCompanyResolution,
  formatFilterValues,
  formatLatestNews,
  formatNewsCount,
  formatSearchResults,
  formatStories,
  formatStoryDetail,
} from "./format.js";
import { VERSION } from "./version.js";

export interface CurrentsServerOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  version?: string;
}

type JsonRecord = Record<string, unknown>;

const FILTER_RESOURCES = ["categories", "languages", "regions"] as const;
type FilterResource = (typeof FILTER_RESOURCES)[number];

function compactParams(
  params: Record<string, QueryValue>,
): Record<string, QueryValue> {
  const compact: Record<string, QueryValue> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      compact[key] = value;
    }
  }
  return compact;
}

const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_COUNT_WINDOW_HOURS = 24;

function defaultCountStartDate(now: Date = new Date()): string {
  return new Date(now.getTime() - DEFAULT_COUNT_WINDOW_HOURS * HOUR_MS)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
}

function toolErrorText(error: unknown): string {
  if (error instanceof CurrentsApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return `Unexpected error: ${error.message}`;
  }
  return `Unexpected error: ${String(error)}`;
}

export function createCurrentsServer(
  options: CurrentsServerOptions = {},
): McpServer {
  const apiKey =
    "apiKey" in options ? options.apiKey : process.env.CURRENTS_API_KEY;
  const baseUrl =
    options.baseUrl?.trim() ||
    process.env.CURRENTS_API_BASE_URL?.trim() ||
    DEFAULT_BASE_URL;
  const version = options.version?.trim() || VERSION;

  const client = new CurrentsClient({
    apiKey,
    baseUrl,
    version,
    fetchImpl: options.fetchImpl,
  });

  const filterCache = new Map<FilterResource, string[]>();

  async function runTool(
    action: () => Promise<string>,
  ): Promise<CallToolResult> {
    try {
      const text = await action();
      return { content: [{ type: "text", text }] };
    } catch (error) {
      return {
        isError: true,
        content: [{ type: "text", text: toolErrorText(error) }],
      };
    }
  }

  async function loadFilter(resource: FilterResource): Promise<string[]> {
    const cached = filterCache.get(resource);
    if (cached) {
      return cached;
    }
    const data = await client.request<JsonRecord>(
      `/v2/available/${resource}`,
    );
    const raw = data[resource];
    const values = Array.isArray(raw)
      ? raw.map((item) =>
          typeof item === "string" ? item : JSON.stringify(item),
        )
      : [];
    filterCache.set(resource, values);
    return values;
  }

  const server = new McpServer({
    name: "currents-mcp",
    version,
  });

  server.registerTool(
    "get_latest_news",
    {
      title: "Get latest news",
      description:
        "Get the latest news articles from the Currents News API v2. Returns a slim list with id, title, url, published, author, category, description, and optional story_id. Defaults to 10 articles.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: {
        language: z
          .string()
          .optional()
          .describe("ISO 639-1 language code (default: en)"),
        country: z
          .string()
          .optional()
          .describe("ISO 3166-1 alpha-2 country code, e.g. US"),
        category: z.string().optional().describe("V2 category name"),
        domain: z
          .string()
          .optional()
          .describe("Only include articles from this domain"),
        domain_not: z
          .string()
          .optional()
          .describe("Exclude articles from this domain"),
        page_size: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(10)
          .describe("Number of articles to return (default: 10)"),
        page_number: z
          .number()
          .int()
          .min(1)
          .max(180)
          .optional()
          .describe("Page number for latest-news pagination"),
        include_story_id: z
          .boolean()
          .optional()
          .describe("Attach nullable story_id to each article"),
        since_cursor: z
          .string()
          .optional()
          .describe("Delta polling cursor returned as delta_cursor"),
        delta_overlap_minutes: z
          .number()
          .int()
          .min(0)
          .max(360)
          .optional()
          .describe("Delta overlap window in minutes (paid plans)"),
      },
    },
    async (args) =>
      runTool(async () => {
        const params = compactParams({
          language: args.language ?? "en",
          country: args.country,
          category: args.category,
          domain: args.domain,
          domain_not: args.domain_not,
          page_size: args.page_size ?? 10,
          page_number: args.page_number,
          include_story_id: args.include_story_id,
          since_cursor: args.since_cursor,
          delta_overlap_minutes: args.delta_overlap_minutes,
        });
        const data = await client.request<JsonRecord>(
          "/v2/latest-news",
          params,
        );
        return formatLatestNews(data);
      }),
  );

  server.registerTool(
    "search_news",
    {
      title: "Search news",
      description:
        "Search Currents News API v2 articles by keywords or query with optional filters. Returns slim articles, highlights, and pagination cursors. Defaults to 10 results.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: {
        keywords: z
          .string()
          .optional()
          .describe("Exact keyword terms to search for"),
        query: z
          .string()
          .optional()
          .describe("Full-text search query"),
        language: z
          .string()
          .optional()
          .describe("ISO 639-1 language code (default: en)"),
        country: z
          .string()
          .optional()
          .describe("ISO 3166-1 alpha-2 country code"),
        category: z.string().optional().describe("V2 category name"),
        domain: z
          .string()
          .optional()
          .describe("Only include articles from this domain"),
        domain_not: z
          .string()
          .optional()
          .describe("Exclude articles from this domain"),
        start_date: z
          .string()
          .optional()
          .describe("Start of the date window (ISO date or datetime)"),
        end_date: z
          .string()
          .optional()
          .describe("End of the date window (ISO date or datetime)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(10)
          .describe("Maximum number of results to return (default: 10)"),
        cursor: z
          .string()
          .optional()
          .describe("Pagination cursor from next_cursor"),
        since_cursor: z
          .string()
          .optional()
          .describe("Delta polling cursor from delta_cursor"),
        delta_overlap_minutes: z
          .number()
          .int()
          .min(0)
          .max(360)
          .optional()
          .describe("Delta overlap window in minutes (paid plans)"),
        highlights: z
          .boolean()
          .optional()
          .describe("Include matching highlight snippets"),
        company_id: z
          .string()
          .optional()
          .describe(
            "Company filter from resolve_company, format cmp_us_sec_<10 digits>",
          ),
        company_prominence: z
          .enum(["all", "primary"])
          .optional()
          .describe("Company mention prominence (primary requires a paid plan)"),
        include_story_id: z
          .boolean()
          .optional()
          .describe("Attach nullable story_id to each article"),
      },
    },
    async (args) =>
      runTool(async () => {
        const params = compactParams({
          keywords: args.keywords,
          query: args.query,
          language: args.language ?? "en",
          country: args.country,
          category: args.category,
          domain: args.domain,
          domain_not: args.domain_not,
          start_date: args.start_date,
          end_date: args.end_date,
          limit: args.limit ?? 10,
          cursor: args.cursor,
          since_cursor: args.since_cursor,
          delta_overlap_minutes: args.delta_overlap_minutes,
          highlights: args.highlights,
          company_id: args.company_id,
          company_prominence: args.company_prominence,
          include_story_id: args.include_story_id,
        });
        const data = await client.request<JsonRecord>(
          "/v2/search",
          params,
        );
        return formatSearchResults(data);
      }),
  );

  server.registerTool(
    "resolve_company",
    {
      title: "Resolve company",
      description:
        "Resolve a US public company name or ticker to a Currents company_id. Returns canonical name, ticker, match confidence, and risk flags.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: {
        query: z
          .string()
          .min(1)
          .max(200)
          .describe("Company name or ticker to resolve"),
        market: z
          .string()
          .optional()
          .describe("Market code (currently only US; default: US)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(10)
          .default(5)
          .describe("Maximum candidates to return (default: 5, max: 10)"),
        input_type: z
          .enum(["ticker", "name"])
          .optional()
          .describe("Hint whether the query is a ticker or company name"),
      },
    },
    async (args) =>
      runTool(async () => {
        const params = compactParams({
          query: args.query,
          market: args.market ?? "US",
          limit: args.limit ?? 5,
          input_type: args.input_type,
        });
        const data = await client.request<JsonRecord>(
          "/v2/companies/resolve",
          params,
        );
        return formatCompanyResolution(data);
      }),
  );

  server.registerTool(
    "get_news_stories",
    {
      title: "Get news stories",
      description:
        "Get grouped news stories from Currents News API v2. Lists stories with filters, or pass story_id to fetch a story drill-down with member articles (paid plans; returns 403 otherwise). Defaults to 10 per page.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: {
        story_id: z
          .string()
          .optional()
          .describe(
            "Story ID (sty_<uuid>) to fetch /v2/stories/{story_id} drill-down instead of the story list",
          ),
        keywords: z
          .string()
          .optional()
          .describe("Keyword filter for the story list"),
        language: z
          .string()
          .optional()
          .describe("ISO 639-1 language code (default: en)"),
        country: z
          .string()
          .optional()
          .describe("ISO 3166-1 alpha-2 country code"),
        category: z.string().optional().describe("V2 category name"),
        company_id: z
          .string()
          .optional()
          .describe(
            "Company filter from resolve_company, format cmp_us_sec_<10 digits>",
          ),
        min_articles: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("Minimum article count per story (values > 1 require a paid plan)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(10)
          .describe("Stories or member articles per page (default: 10)"),
        cursor: z
          .string()
          .optional()
          .describe("Pagination cursor from next_cursor"),
        since_cursor: z
          .string()
          .optional()
          .describe("Delta polling cursor from delta_cursor"),
      },
    },
    async (args) =>
      runTool(async () => {
        const limit = args.limit ?? 10;
        if (args.story_id) {
          const params = compactParams({
            page_size: limit,
            cursor: args.cursor,
          });
          const data = await client.request<JsonRecord>(
            `/v2/stories/${encodeURIComponent(args.story_id)}`,
            params,
          );
          return formatStoryDetail(data);
        }
        const params = compactParams({
          language: args.language ?? "en",
          country: args.country,
          category: args.category,
          keywords: args.keywords,
          company_id: args.company_id,
          min_articles: args.min_articles,
          page_size: limit,
          cursor: args.cursor,
          since_cursor: args.since_cursor,
        });
        const data = await client.request<JsonRecord>(
          "/v2/stories",
          params,
        );
        return formatStories(data);
      }),
  );

  server.registerTool(
    "count_news_volume",
    {
      title: "Count news volume",
      description:
        "Count articles matching search filters in Currents News API v2. Returns total, count_mode, the UTC window, and optional day or hour buckets. Defaults to 24 hours ago when omitted.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: {
        keywords: z
          .string()
          .optional()
          .describe("Exact keyword terms to count"),
        query: z
          .string()
          .optional()
          .describe("Full-text query to count"),
        language: z
          .string()
          .optional()
          .describe("ISO 639-1 language code, or 'all' (default: en)"),
        country: z
          .string()
          .optional()
          .describe("ISO 3166-1 alpha-2 country code"),
        category: z.string().optional().describe("V2 category name"),
        domain: z
          .string()
          .optional()
          .describe("Only count articles from this domain"),
        domain_not: z
          .string()
          .optional()
          .describe("Exclude articles from this domain"),
        company_id: z
          .string()
          .optional()
          .describe(
            "Company filter from resolve_company, format cmp_us_sec_<10 digits>",
          ),
        start_date: z
          .string()
          .optional()
          .describe(
            "Start of the count window (ISO date or datetime). Defaults to 24 hours ago when omitted.",
          ),
        end_date: z
          .string()
          .optional()
          .describe("End of the count window (ISO date or datetime)"),
        granularity: z
          .enum(["none", "day", "hour"])
          .default("none")
          .describe(
            "Bucket granularity: none, day, or hour (hour requires a paid plan)",
          ),
      },
    },
    async (args) =>
      runTool(async () => {
        const params = compactParams({
          keywords: args.keywords,
          query: args.query,
          language: args.language ?? "en",
          country: args.country,
          category: args.category,
          domain: args.domain,
          domain_not: args.domain_not,
          company_id: args.company_id,
          start_date: args.start_date?.trim()
            ? args.start_date
            : defaultCountStartDate(),
          end_date: args.end_date,
          granularity: args.granularity ?? "none",
        });
        const data = await client.request<JsonRecord>(
          "/v2/search/count",
          params,
        );
        return formatNewsCount(data);
      }),
  );

  server.registerTool(
    "list_news_filters",
    {
      title: "List news filters",
      description:
        "List supported Currents News API v2 filter values: categories, languages, and regions/country codes. Results are cached for the current MCP session.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: {
        resource: z
          .enum(["all", "categories", "languages", "regions"])
          .default("all")
          .describe("Which filter values to return (default: all)"),
      },
    },
    async (args) =>
      runTool(async () => {
        const requested = args.resource ?? "all";
        const resources: FilterResource[] =
          requested === "all" ? [...FILTER_RESOURCES] : [requested];
        const loaded = await Promise.all(
          resources.map(
            async (resource) =>
              [resource, await loadFilter(resource)] as const,
          ),
        );
        const output: Record<string, string[]> = {};
        for (const [resource, values] of loaded) {
          output[resource] = values;
        }
        return formatFilterValues(output);
      }),
  );

  return server;
}

import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://api.currentsapi.services";
export const SIGNUP_URL = "https://currentsapi.services/en/register";
export const PRICING_URL = "https://currentsapi.services/en/product/price";

export type QueryValue = string | number | boolean | null | undefined;

export class CurrentsApiError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "CurrentsApiError";
    this.status = status;
  }
}

export interface CurrentsClientOptions {
  apiKey?: string;
  baseUrl?: string;
  version?: string;
  fetchImpl?: typeof fetch;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringField(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === "number") {
    return String(value);
  }
  return undefined;
}

function formatDetails(details: unknown): string | undefined {
  if (details === undefined || details === null) {
    return undefined;
  }
  if (typeof details === "string") {
    const trimmed = details.trim();
    return trimmed ? trimmed.slice(0, 400) : undefined;
  }
  const record = asRecord(details);
  const errors = asRecord(record.errors);
  if (Object.keys(errors).length > 0) {
    const text = Object.entries(errors)
      .map(([key, value]) => {
        const message =
          typeof value === "string" ? value : JSON.stringify(value);
        return `${key}: ${message}`;
      })
      .join("; ");
    return text.slice(0, 400);
  }
  try {
    return JSON.stringify(details).slice(0, 400);
  } catch {
    return undefined;
  }
}

function errorDetail(
  body: Record<string, unknown>,
  rawText: string,
): string {
  return (
    stringField(body, "message") ??
    stringField(body, "msg") ??
    stringField(body, "error") ??
    (rawText.trim() ? rawText.trim().slice(0, 200) : undefined) ??
    "The API returned no error message."
  );
}

export function formatApiError(
  status: number,
  body: Record<string, unknown>,
  rawText: string,
  retryAfterHeader: string | null,
): string {
  const detail = errorDetail(body, rawText);
  const code = stringField(body, "code");
  const codeSuffix = code ? ` [${code}]` : "";
  const bodyRetryAfter = stringField(body, "retry_after");
  const retryAfter = retryAfterHeader?.trim() || bodyRetryAfter;
  const detailsText = formatDetails(body.details);
  const withDetails = (base: string): string =>
    detailsText ? `${base} Details: ${detailsText}` : base;

  switch (status) {
    case 401:
      return withDetails(
        `Authentication failed (401): ${detail}${codeSuffix}. Check CURRENTS_API_KEY; it is missing or invalid. Get an API key at ${SIGNUP_URL}.`,
      );
    case 403:
      return withDetails(
        `Access forbidden (403): ${detail}${codeSuffix}. This endpoint, parameter, or plan level requires a paid plan. Compare plans at ${PRICING_URL}.`,
      );
    case 404:
      return withDetails(
        `Not found (404): ${detail}${codeSuffix}. The endpoint may be disabled by a server feature flag, or the requested resource does not exist.`,
      );
    case 429: {
      const retryText = retryAfter
        ? `Retry-After: ${retryAfter}. Wait before retrying.`
        : "No Retry-After header was provided; wait before retrying.";
      return `${withDetails(
        `Rate limit exceeded (429): ${detail}${codeSuffix}.`,
      )} ${retryText}`;
    }
    case 400:
      return withDetails(
        `Request rejected (400): ${detail}${codeSuffix}. Check the parameter names and values.`,
      );
    case 503: {
      const wait = retryAfter
        ? ` Retry-After: ${retryAfter}.`
        : " Retry shortly.";
      return `${withDetails(
        `Service unavailable (503): ${detail}${codeSuffix}.`,
      )}${wait}`;
    }
    default:
      return withDetails(
        `Currents API error (${status}): ${detail}${codeSuffix}.`,
      );
  }
}

export class CurrentsClient {
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly version: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: CurrentsClientOptions = {}) {
    const configuredKey = options.apiKey ?? process.env.CURRENTS_API_KEY;
    this.apiKey = configuredKey?.trim() || undefined;
    const configuredBase =
      options.baseUrl?.trim() ||
      process.env.CURRENTS_API_BASE_URL?.trim() ||
      DEFAULT_BASE_URL;
    this.baseUrl = configuredBase.replace(/\/+$/, "");
    this.version = options.version?.trim() || VERSION;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  buildUrl(
    path: string,
    params: Record<string, QueryValue> = {},
  ): string {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) {
        continue;
      }
      if (typeof value === "string" && value === "") {
        continue;
      }
      search.set(key, String(value));
    }
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const query = search.toString();
    return `${this.baseUrl}${normalizedPath}${query ? `?${query}` : ""}`;
  }

  async request<T = Record<string, unknown>>(
    path: string,
    params: Record<string, QueryValue> = {},
  ): Promise<T> {
    if (!this.apiKey) {
      throw new CurrentsApiError(
        `Authentication failed (401): CURRENTS_API_KEY is not set. Get an API key at ${SIGNUP_URL} and set CURRENTS_API_KEY for the MCP server.`,
        401,
      );
    }

    const url = this.buildUrl(path, params);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${this.apiKey}`,
          "X-Currents-Integration": "currents-mcp",
          "User-Agent": `currents-mcp/${this.version}`,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error);
      throw new CurrentsApiError(
        `Failed to reach the Currents API: ${message}. Check network access or CURRENTS_API_BASE_URL.`,
      );
    }

    const rawText = await response.text();
    let parsed: unknown = undefined;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = undefined;
      }
    } else {
      parsed = {};
    }

    if (!response.ok) {
      const body = asRecord(parsed);
      const rawForError = parsed === undefined ? rawText : "";
      throw new CurrentsApiError(
        formatApiError(
          response.status,
          body,
          rawForError,
          response.headers.get("retry-after"),
        ),
        response.status,
      );
    }

    if (parsed === undefined) {
      throw new CurrentsApiError(
        `The Currents API returned a non-JSON response (${response.status}).`,
        response.status,
      );
    }

    return parsed as T;
  }
}

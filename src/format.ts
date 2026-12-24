type JsonObject = Record<string, unknown>;

export const MAX_DESCRIPTION_CHARS = 500;

export function truncateDescription(
  text: string,
  maxChars: number = MAX_DESCRIPTION_CHARS,
): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }
  const slice = normalized.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  const cut =
    lastSpace > maxChars - 80 && lastSpace > 0 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[.…\s]+$/, "")}...`;
}

function asObject(value: unknown): JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
}

function formatList(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const items = value
      .map((item) =>
        typeof item === "string" ? item.trim() : asString(item),
      )
      .filter((item): item is string => Boolean(item));
    return items.length > 0 ? items.join(", ") : undefined;
  }
  if (typeof value === "string") {
    return asString(value);
  }
  return undefined;
}

function formatNotices(notices: unknown): string[] {
  const lines: string[] = [];
  for (const item of asArray(notices)) {
    const notice = asObject(item);
    const message =
      asString(notice.message) ??
      asString(notice.msg) ??
      JSON.stringify(item);
    lines.push(`- ${message}`);
  }
  return lines;
}

function appendCommonMeta(lines: string[], data: JsonObject): void {
  const nextCursor = asString(data.next_cursor);
  if (nextCursor) {
    lines.push(`next_cursor: ${nextCursor}`);
  }
  const deltaCursor = asString(data.delta_cursor);
  if (deltaCursor) {
    lines.push(`delta_cursor: ${deltaCursor}`);
  }
  if (typeof data.has_more_updates === "boolean") {
    lines.push(`has_more_updates: ${data.has_more_updates}`);
  }
  const notices = formatNotices(data.notices);
  if (notices.length > 0) {
    lines.push("notices:");
    lines.push(...notices);
  }
}

export function formatArticle(article: unknown, index: number): string {
  const item = asObject(article);
  const title = asString(item.title) ?? "(untitled)";
  const lines = [`[${index + 1}] ${title}`];

  const url = asString(item.url);
  if (url) {
    lines.push(`url: ${url}`);
  }

  const meta: string[] = [];
  const id = asString(item.id);
  if (id) meta.push(`id: ${id}`);
  const published = asString(item.published);
  if (published) meta.push(`published: ${published}`);
  const author = asString(item.author);
  if (author) meta.push(`author: ${author}`);
  const category = formatList(item.category);
  if (category) meta.push(`category: ${category}`);
  const domain = asString(item.domain);
  if (domain) meta.push(`domain: ${domain}`);
  const storyId = asString(item.story_id);
  if (storyId) meta.push(`story_id: ${storyId}`);
  if (meta.length > 0) {
    lines.push(meta.join(" | "));
  }

  const description = asString(item.description);
  if (description) {
    lines.push(`description: ${truncateDescription(description)}`);
  }

  const highlights = asArray(item.highlights)
    .map((highlight) => asString(highlight))
    .filter((highlight): highlight is string => Boolean(highlight));
  if (highlights.length > 0) {
    lines.push(`highlights: ${highlights.join(" | ")}`);
  }

  return lines.join("\n");
}

export function formatArticles(articles: unknown[]): string {
  if (articles.length === 0) {
    return "No articles returned.";
  }
  return articles
    .map((article, index) => formatArticle(article, index))
    .join("\n\n");
}

export function formatLatestNews(data: JsonObject): string {
  const news = asArray(data.news);
  const page = asString(data.page);
  const noun = news.length === 1 ? "article" : "articles";
  const lines = [
    `Latest news — ${news.length} ${noun}${page ? `, page ${page}` : ""}`,
  ];
  appendCommonMeta(lines, data);
  return `${lines.join("\n")}\n\n${formatArticles(news)}`;
}

export function formatSearchResults(data: JsonObject): string {
  const news = asArray(data.news);
  const noun = news.length === 1 ? "article" : "articles";
  const lines = [`Search results — ${news.length} ${noun}`];

  const queryMatched = asString(data.query_matched);
  if (queryMatched) {
    lines.push(`query_matched: ${queryMatched}`);
  }
  const reason = asString(data.reason);
  if (reason) {
    lines.push(`reason: ${reason}`);
  }
  const page = asString(data.page);
  if (page && page !== "1") {
    lines.push(`page: ${page}`);
  }
  appendCommonMeta(lines, data);
  if (data.partial === true) {
    lines.push("partial: true");
    const searchedStart = asString(data.searched_start_date);
    if (searchedStart) {
      lines.push(`searched_start_date: ${searchedStart}`);
    }
    const searchedEnd = asString(data.searched_end_date);
    if (searchedEnd) {
      lines.push(`searched_end_date: ${searchedEnd}`);
    }
  }
  return `${lines.join("\n")}\n\n${formatArticles(news)}`;
}

function securityTicker(candidate: JsonObject): {
  ticker?: string;
  exchange?: string;
} {
  for (const key of ["primary_security", "input_security"]) {
    const security = asObject(candidate[key]);
    const ticker = asString(security.ticker);
    if (ticker) {
      return { ticker, exchange: asString(security.exchange) };
    }
  }
  return {};
}

export function formatCompanyResolution(data: JsonObject): string {
  const query = asString(data.query) ?? "";
  const market = asString(data.market) ?? "US";
  const resolution = asObject(data.resolution);
  const candidates = asArray(data.candidates);
  const lines = [`Company resolution: "${query}" (market ${market})`];

  const meta: string[] = [];
  const state = asString(resolution.state);
  if (state) meta.push(`state: ${state}`);
  const reason = asString(resolution.state_reason);
  if (reason) meta.push(`state_reason: ${reason}`);
  const count =
    asString(resolution.candidate_count) ?? String(candidates.length);
  meta.push(`candidates: ${count}`);
  const expansionPolicy = asString(resolution.expansion_policy);
  if (expansionPolicy) {
    meta.push(`expansion_policy: ${expansionPolicy}`);
  }
  if (meta.length > 0) {
    lines.push(meta.join(" | "));
  }

  if (candidates.length === 0) {
    lines.push("No candidates matched.");
    return lines.join("\n");
  }

  candidates.forEach((item, index) => {
    const candidate = asObject(item);
    const legal = asString(candidate.legal_name) ?? "(unknown)";
    const display = asString(candidate.display_name);
    const heading =
      display && display !== legal
        ? `[${index + 1}] ${legal} (${display})`
        : `[${index + 1}] ${legal}`;
    const block = [heading];

    const companyId = asString(candidate.company_id);
    if (companyId) {
      block.push(`company_id: ${companyId}`);
    }

    const detail: string[] = [];
    const { ticker, exchange } = securityTicker(candidate);
    if (ticker) {
      detail.push(`ticker: ${ticker}${exchange ? ` (${exchange})` : ""}`);
    }
    const status = asString(candidate.company_status);
    if (status) detail.push(`status: ${status}`);
    const match = asObject(candidate.match);
    const confidence = asString(match.confidence);
    if (confidence) detail.push(`confidence: ${confidence}`);
    const matchType = asString(match.type);
    const matchValue = asString(match.value);
    if (matchType || matchValue) {
      detail.push(
        `match: ${matchType ?? "match"}${
          matchValue ? ` "${matchValue}"` : ""
        }`,
      );
    }
    if (detail.length > 0) {
      block.push(detail.join(" | "));
    }

    const riskFlags = asArray(candidate.risk_flags)
      .map((flag) => asString(flag))
      .filter((flag): flag is string => Boolean(flag));
    if (riskFlags.length > 0) {
      block.push(`risk_flags: ${riskFlags.join(", ")}`);
    }

    lines.push("", block.join("\n"));
  });

  return lines.join("\n");
}

function storyDetailLines(story: JsonObject): string[] {
  const lines: string[] = [];
  const meta: string[] = [];
  const articleCount = asString(story.article_count);
  if (articleCount) meta.push(`articles: ${articleCount}`);
  const domainCount = asString(story.unique_domain_count);
  if (domainCount) meta.push(`domains: ${domainCount}`);
  const language = asString(story.language);
  if (language) meta.push(`language: ${language}`);
  if (meta.length > 0) {
    lines.push(meta.join(" | "));
  }

  const firstPublished = asString(story.first_published);
  const lastPublished = asString(story.last_published);
  if (firstPublished || lastPublished) {
    lines.push(
      `published: ${firstPublished ?? "?"} -> ${lastPublished ?? "?"}`,
    );
  }

  const categories = formatList(story.categories);
  if (categories) {
    lines.push(`categories: ${categories}`);
  }
  const countries = formatList(story.countries);
  if (countries) {
    lines.push(`countries: ${countries}`);
  }

  const lead = asObject(story.lead_article);
  if (Object.keys(lead).length > 0) {
    const title = asString(lead.title) ?? "(untitled)";
    lines.push(`lead: ${title}`);
    const leadUrl = asString(lead.url);
    if (leadUrl) {
      lines.push(`lead_url: ${leadUrl}`);
    }
    const leadDescription = asString(lead.description);
    if (leadDescription) {
      lines.push(`description: ${truncateDescription(leadDescription)}`);
    }
    const leadMeta: string[] = [];
    const leadId = asString(lead.id);
    if (leadId) leadMeta.push(`id: ${leadId}`);
    const leadPublished = asString(lead.published);
    if (leadPublished) leadMeta.push(`published: ${leadPublished}`);
    const leadAuthor = asString(lead.author);
    if (leadAuthor) leadMeta.push(`author: ${leadAuthor}`);
    const leadDomain = asString(lead.domain);
    if (leadDomain) leadMeta.push(`domain: ${leadDomain}`);
    if (leadMeta.length > 0) {
      lines.push(leadMeta.join(" | "));
    }
  }

  const samples = asArray(story.sample_articles);
  if (samples.length > 0) {
    lines.push("samples:");
    for (const item of samples) {
      const sample = asObject(item);
      const title = asString(sample.title) ?? "(untitled)";
      const url = asString(sample.url);
      const sampleMeta: string[] = [];
      const published = asString(sample.published);
      if (published) sampleMeta.push(published);
      const domain = asString(sample.domain);
      if (domain) sampleMeta.push(domain);
      lines.push(
        `- ${title}${url ? ` — ${url}` : ""}${
          sampleMeta.length > 0 ? ` (${sampleMeta.join(", ")})` : ""
        }`,
      );
    }
  }

  return lines;
}

function formatStory(story: unknown, index: number): string {
  const item = asObject(story);
  const id = asString(item.story_id) ?? "(unknown id)";
  return [
    `[${index + 1}] Story ${id}`,
    ...storyDetailLines(item),
  ].join("\n");
}

export function formatStories(data: JsonObject): string {
  const stories = asArray(data.stories);
  const noun = stories.length === 1 ? "story" : "stories";
  const lines = [`News stories — ${stories.length} ${noun}`];
  appendCommonMeta(lines, data);
  if (stories.length === 0) {
    lines.push("", "No stories returned.");
    return lines.join("\n");
  }
  return `${lines.join("\n")}\n\n${stories
    .map((story, index) => formatStory(story, index))
    .join("\n\n")}`;
}

export function formatStoryDetail(data: JsonObject): string {
  const nestedStory = asObject(data.story);
  const summary =
    Object.keys(nestedStory).length > 0 ? nestedStory : asObject(data);
  const storyId =
    asString(summary.story_id) ??
    asString(data.story_id) ??
    "(unknown id)";
  const articles = asArray(data.articles);
  const lines = [
    `Story ${storyId}`,
    ...storyDetailLines(summary),
    `members: ${articles.length}`,
  ];

  const nextCursor = asString(data.next_cursor);
  if (nextCursor) {
    lines.push(`next_cursor: ${nextCursor}`);
  }
  const notices = formatNotices(data.notices);
  if (notices.length > 0) {
    lines.push("notices:");
    lines.push(...notices);
  }
  lines.push("", formatArticles(articles));
  return lines.join("\n");
}

export function formatNewsCount(data: JsonObject): string {
  const total = asString(data.total) ?? "0";
  const lines = [`News volume: ${total}`];

  const meta: string[] = [];
  const countMode = asString(data.count_mode);
  if (countMode) meta.push(`count_mode: ${countMode}`);
  if (data.count_cap !== null && data.count_cap !== undefined) {
    meta.push(`count_cap: ${asString(data.count_cap) ?? "null"}`);
  }
  const granularity = asString(data.granularity);
  if (granularity) meta.push(`granularity: ${granularity}`);
  if (meta.length > 0) {
    lines.push(meta.join(" | "));
  }

  const window = asObject(data.window);
  const start = asString(window.start_date);
  const end = asString(window.end_date);
  if (start || end) {
    const timezone = asString(window.timezone);
    lines.push(
      `window: ${start ?? "?"} to ${end ?? "?"}${
        timezone ? ` (${timezone})` : ""
      }`,
    );
  }

  const notices = formatNotices(data.notices);
  if (notices.length > 0) {
    lines.push("notices:");
    lines.push(...notices);
  }

  const buckets = asArray(data.buckets);
  if (buckets.length > 0) {
    lines.push("buckets:");
    for (const item of buckets) {
      const bucket = asObject(item);
      const bucketStart = asString(bucket.bucket_start) ?? "?";
      const bucketEnd = asString(bucket.bucket_end) ?? "?";
      const count = asString(bucket.count) ?? "0";
      lines.push(`- ${bucketStart} -> ${bucketEnd}: ${count}`);
    }
  }

  return lines.join("\n");
}

export function formatFilterValues(
  resources: Record<string, string[]>,
): string {
  const lines = ["News filter values (cached for this session):"];
  for (const [label, values] of Object.entries(resources)) {
    lines.push(
      `${label} (${values.length}): ${values.length > 0 ? values.join(", ") : "(none)"}`,
    );
  }
  return lines.join("\n");
}

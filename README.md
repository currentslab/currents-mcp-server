# @currentslab/mcp-server

Model Context Protocol (MCP) server for the Currents News API (v2). It runs over stdio and exposes six read-only tools for latest news, search, company resolution, grouped stories, volume counts, and filter metadata.

- npm package: `@currentslab/mcp-server`
- MCP Registry name: `services.currentsapi/mcp-server`
- Repository: `currentslab/currents-mcp-server`
- Requires Node.js 20 or newer

## Quick start

Set `CURRENTS_API_KEY` to your Currents API key. The server sends it as `Authorization: Bearer <key>`.

```bash
CURRENTS_API_KEY=your_api_key npx -y @currentslab/mcp-server
```

Get a key at [https://currentsapi.services/en/register](https://currentsapi.services/en/register).

## Configuration

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `CURRENTS_API_KEY` | Yes | none | Currents API key. If missing, tools return setup instructions with the registration link. |
| `CURRENTS_API_BASE_URL` | No | `https://api.currentsapi.services` | Base URL for the Currents API. |

Every request sends `X-Currents-Integration: currents-mcp` and `User-Agent: currents-mcp/<version>`.

## Tools

All tools return compact plain text so responses stay small in model context.

| Tool | Endpoint | Key inputs | Notes |
| --- | --- | --- | --- |
| `get_latest_news` | `GET /v2/latest-news` | `language` (`en`), `country`, `category`, `domain`, `domain_not`, `page_size` (`10`), `page_number`, `include_story_id`, `since_cursor`, `delta_overlap_minutes` | Returns slim article list plus `delta_cursor` when available. |
| `search_news` | `GET /v2/search` | `keywords`, `query`, `language` (`en`), `country`, `category`, `domain`, `domain_not`, `start_date`, `end_date`, `limit` (`10`), `cursor`, `since_cursor`, `delta_overlap_minutes`, `highlights`, `company_id`, `company_prominence`, `include_story_id` | Returns slim articles, highlights, `next_cursor`, `delta_cursor`, and notices. |
| `resolve_company` | `GET /v2/companies/resolve` | `query` (required), `market` (`US`), `limit` (`5`), `input_type` | Maps a company name or ticker to a `company_id` for search, stories, and counts. |
| `get_news_stories` | `GET /v2/stories`, `GET /v2/stories/{story_id}` | `story_id`, `keywords`, `language` (`en`), `country`, `category`, `company_id`, `min_articles`, `limit` (`10`), `cursor`, `since_cursor` | `limit` is sent as the API's `page_size`. Story drill-down and `min_articles > 1` require a paid plan. |
| `count_news_volume` | `GET /v2/search/count` | `keywords`, `query`, `language` (`en`), `country`, `category`, `domain`, `domain_not`, `company_id`, `start_date`, `end_date`, `granularity` (`none`) | Supports `granularity` values `none`, `day`, and `hour` (`hour` requires a paid plan). |
| `list_news_filters` | `GET /v2/available/{categories,languages,regions}` | `resource` (`all`) | Results are cached for the MCP session; later calls make no HTTP requests for cached resources. |

Slim article fields: `id`, `title`, `url`, `published`, `author`, `category`, `domain`, `description` (trimmed to 500 characters to keep context compact) or `highlights`, and `story_id`. Pagination fields include `next_cursor` and `delta_cursor` when the API returns them.

## Client setup

All examples use the published npm package through `npx`. Replace `YOUR_API_KEY` with your Currents API key.

### Claude Desktop

Add this to `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, or `%APPDATA%\Claude\claude_desktop_config.json` on Windows:

```json
{
  "mcpServers": {
    "currents": {
      "command": "npx",
      "args": ["-y", "@currentslab/mcp-server"],
      "env": {
        "CURRENTS_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

Restart Claude Desktop after saving the file.

### Claude Code

Add the server with the CLI:

```bash
claude mcp add currents -e CURRENTS_API_KEY=YOUR_API_KEY -- npx -y @currentslab/mcp-server
```

Or add a project `.mcp.json` file:

```json
{
  "mcpServers": {
    "currents": {
      "command": "npx",
      "args": ["-y", "@currentslab/mcp-server"],
      "env": {
        "CURRENTS_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

### Cursor

Add this to `.cursor/mcp.json` in a project or `~/.cursor/mcp.json` globally:

```json
{
  "mcpServers": {
    "currents": {
      "command": "npx",
      "args": ["-y", "@currentslab/mcp-server"],
      "env": {
        "CURRENTS_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

### VS Code

Add this to `.vscode/mcp.json` in a project:

```json
{
  "servers": {
    "currents": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@currentslab/mcp-server"],
      "env": {
        "CURRENTS_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

## Error responses

Tool failures return an MCP tool error with a short action hint.

| Status | Meaning | Included hint |
| --- | --- | --- |
| `401` | Missing or invalid API key | Registration link: `https://currentsapi.services/en/register` |
| `403` | Paid plan required for this endpoint, parameter, or plan level | Pricing link: `https://currentsapi.services/en/product/price` |
| `404` | Endpoint disabled by a server feature flag, or resource not found | Check the endpoint availability or resource ID |
| `429` | Rate limit or quota exceeded | `Retry-After` header value when present |
| `400` | Invalid query parameters | API error details for the rejected fields |

Some `/v2/*` routes depend on server-side feature flags and plan entitlements. During a staged rollout, a route can return `404` before it is enabled and `403` when the current plan does not include it.

## Development

```bash
npm install
npm run build
npm test
```

The build compiles `src/` to `dist/` and marks `dist/index.js` executable. The entry point exposes the `currents-mcp-server` bin. Tests use mocked `fetch` calls and the MCP SDK in-memory transport; they do not call live APIs.

## License

MIT

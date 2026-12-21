import { z } from "zod";
import type { AgentToolMeta } from "@codefly/protocol";
import type { LlmToolDefinition } from "../llm/client.js";
import type { ToolResult } from "../agent/tools.js";

export const DEFAULT_SEARCH_COUNT = 10;
export const MAX_SEARCH_COUNT = 50;
const MAX_SEARCH_CONTENT_CHARS = 4_000;
const MAX_SEARCH_ERROR_CHARS = 2_000;
const MAX_TOOL_CONTENT_CHARS = 30_000;

const webSearchArgs = z
  .object({
    /** Search query; DeepSeek supports site:, lang:, after:, before:, quotes. */
    query: z.string().trim().min(1).max(128),
    count: z.number().int().min(1).max(MAX_SEARCH_COUNT).optional(),
    /** Return full page text in addition to the ~600-800 char summary. */
    need_content: z.boolean().optional(),
    /** Optional original user question that motivated the search. */
    ori_question: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

const searchResultSchema = z
  .object({
    title: z.string().optional(),
    url: z.string().optional(),
    snippet: z.string().optional(),
    summary: z.string().optional(),
    content: z.string().optional(),
    site_name: z.string().nullable().optional(),
    date: z.string().nullable().optional(),
    rerank_score: z.number().optional(),
    authority: z.number().optional(),
  })
  .passthrough();

const searchResponseSchema = z
  .object({
    results: z.array(searchResultSchema).default([]),
  })
  .passthrough();

export const WEB_SEARCH_DEFINITION: LlmToolDefinition = {
  type: "function",
  function: {
    name: "web_search",
    description:
      "Search the live web through the search API configured in Settings → Search API. Returns ranked results with title, URL, summary, site, date and score. Use it for current information outside the workspace: library releases, official docs, package versions, error messages, news, recent research updates, conference or journal announcements, and authors. Supports search operators in query: site:, -site:, \"exact phrase\", -word, lang:zh,en, after:2025-01-01, before:2026-01-01. Full page text is omitted by default because summaries are written for models; set need_content=true only when the summary is not enough. Requires a DeepSeek-compatible search API configured separately from the model provider.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Search query of 1-128 characters, optionally using DeepSeek search operators.",
        },
        count: {
          type: "integer",
          minimum: 1,
          maximum: MAX_SEARCH_COUNT,
          description: `Number of results to return (default ${DEFAULT_SEARCH_COUNT}).`,
        },
        need_content: {
          type: "boolean",
          description:
            "Also return each page's body as Markdown. Use sparingly: bodies can be long.",
        },
        ori_question: {
          type: "string",
          description:
            "Optional original user question (1-128 characters) that helps the search engine understand intent.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
};

export interface WebSearchEndpoint {
  /** POST target, e.g. https://api.deepseek.com/v1/tools/search. */
  url: string;
  apiKey: string;
  /** Per-request timeout from the independently configured search API. */
  timeoutMs: number;
}

function parseArgs<T>(
  schema: z.ZodType<T>,
  raw: string,
): { ok: true; data: T } | { ok: false; message: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim() === "" ? "{}" : raw);
  } catch {
    return { ok: false, message: "Tool arguments must be valid JSON." };
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return { ok: false, message: `Invalid tool arguments: ${details}` };
  }
  return { ok: true, data: result.data };
}

function toolError(message: string, meta?: AgentToolMeta): ToolResult {
  return { content: message, status: "error", meta };
}

function truncateContent(content: string): string {
  if (content.length <= MAX_TOOL_CONTENT_CHARS) return content;
  const head = content.slice(0, 4_000);
  const tail = content.slice(-(MAX_TOOL_CONTENT_CHARS - 4_000 - 200));
  return `${head}\n\n[... ${content.length - head.length - tail.length} characters omitted; showing the beginning and end ...]\n\n${tail}`;
}

function redactText(text: string, secret: string): string {
  return secret === "" ? text : text.split(secret).join("[redacted]");
}

function searchHttpMessage(status: number): string {
  if (status === 400) return "Search API request is invalid (HTTP 400)";
  if (status === 401) {
    return "Search API authentication failed (HTTP 401); check the API key";
  }
  if (status === 402) {
    return "Search API account balance is insufficient (HTTP 402)";
  }
  if (status === 403) {
    return "Search API request was rejected by the security policy (HTTP 403)";
  }
  if (status === 408) {
    return "Search API upstream read timed out (HTTP 408); retry later";
  }
  if (status === 413) {
    return "Search API request body is too large (HTTP 413)";
  }
  if (status === 429) {
    return "Search API rate limit exceeded (HTTP 429); retry later";
  }
  if (status >= 500) {
    return `Search API service error (HTTP ${status}); retry later`;
  }
  return `Search API returned an error (HTTP ${status})`;
}

async function readSearchErrorBody(
  response: Response,
  apiKey: string,
): Promise<string> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return "";
  }
  const trimmed = redactText(text.trim(), apiKey).slice(
    0,
    MAX_SEARCH_ERROR_CHARS,
  );
  if (trimmed === "") return "";
  try {
    const parsed = JSON.parse(trimmed) as { error?: unknown };
    const error = parsed.error;
    if (typeof error === "object" && error !== null && "message" in error) {
      const message = (error as { message?: unknown }).message;
      if (typeof message === "string" && message.trim() !== "") {
        return message.trim().slice(0, MAX_SEARCH_ERROR_CHARS);
      }
    }
  } catch {
    // Not an OpenAI-style error body; use the raw text.
  }
  return trimmed;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function formatSearchResults(
  query: string,
  results: Array<z.infer<typeof searchResultSchema>>,
  needContent: boolean,
): string {
  if (results.length === 0) return `No web results for "${query}".`;

  const blocks = results.map((result, index) => {
    const title = collapseWhitespace(result.title ?? "") || "(untitled)";
    const lines = [`${index + 1}. ${title}`, `   URL: ${result.url ?? ""}`];

    const details: string[] = [];
    if (result.site_name) details.push(result.site_name);
    if (result.date) details.push(result.date.slice(0, 10));
    if (typeof result.rerank_score === "number") {
      details.push(`score ${result.rerank_score.toFixed(2)}`);
    }
    if (typeof result.authority === "number" && result.authority >= 0) {
      details.push(`authority ${result.authority}`);
    }
    if (details.length > 0) lines.push(`   ${details.join(" · ")}`);

    const summary =
      collapseWhitespace(result.summary ?? "") ||
      collapseWhitespace(result.snippet ?? "");
    if (summary !== "") lines.push(`   Summary: ${summary}`);

    const body = result.content ?? "";
    if (needContent && body.trim() !== "") {
      const capped =
        body.length > MAX_SEARCH_CONTENT_CHARS
          ? `${body.slice(0, MAX_SEARCH_CONTENT_CHARS)}\n[... page content truncated]`
          : body;
      lines.push(
        "   Content:",
        ...capped.split("\n").map((line) => `   ${line}`),
      );
    }
    return lines.join("\n");
  });

  return `Web search: "${query}" — ${results.length} result(s)\n\n${blocks.join("\n\n")}`;
}

function cancelledSearch(
  meta: AgentToolMeta,
  startedAt: number,
): ToolResult {
  return {
    content: "Web search cancelled.",
    status: "cancelled",
    meta: { ...meta, durationMs: Date.now() - startedAt },
  };
}

/** Shared `web_search` handler used by both Code and Paper sessions. */
export async function runWebSearch(
  rawArgs: string,
  options: {
    signal: AbortSignal;
    resolveEndpoint: () => WebSearchEndpoint | null;
  },
): Promise<ToolResult> {
  const parsed = parseArgs(webSearchArgs, rawArgs);
  if (!parsed.ok) return toolError(parsed.message, { kind: "search" });
  const args = parsed.data;
  const startedAt = Date.now();
  const meta: AgentToolMeta = { kind: "search", query: args.query };

  const endpoint = options.resolveEndpoint();
  if (endpoint === null) {
    return toolError(
      "web_search is unavailable: configure a search API (Settings → Search API) with a DeepSeek-compatible endpoint and API key, or disable this tool.",
      meta,
    );
  }

  const timeoutSignal = AbortSignal.timeout(endpoint.timeoutMs);
  const signal = AbortSignal.any([options.signal, timeoutSignal]);

  let response: Response;
  try {
    response = await fetch(endpoint.url, {
      method: "POST",
      headers: {
        ...(endpoint.apiKey === ""
          ? {}
          : { Authorization: `Bearer ${endpoint.apiKey}` }),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        query: args.query,
        count: args.count ?? DEFAULT_SEARCH_COUNT,
        need_content: args.need_content === true,
        ...(args.ori_question === undefined
          ? {}
          : { ori_question: args.ori_question }),
      }),
      signal,
    });
  } catch (error) {
    if (options.signal.aborted) return cancelledSearch(meta, startedAt);
    if (timeoutSignal.aborted) {
      return toolError(
        `Search API timed out after ${endpoint.timeoutMs} ms.`,
        { ...meta, durationMs: Date.now() - startedAt },
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    return toolError(
      `Cannot reach Search API: ${redactText(message, endpoint.apiKey)}`,
      { ...meta, durationMs: Date.now() - startedAt },
    );
  }

  if (!response.ok) {
    const detail = await readSearchErrorBody(response, endpoint.apiKey);
    return toolError(
      `${searchHttpMessage(response.status)}${detail === "" ? "" : `\n${detail}`}`,
      { ...meta, durationMs: Date.now() - startedAt },
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    if (options.signal.aborted) return cancelledSearch(meta, startedAt);
    if (timeoutSignal.aborted) {
      return toolError(
        `Search API timed out after ${endpoint.timeoutMs} ms.`,
        { ...meta, durationMs: Date.now() - startedAt },
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    return toolError(
      `Search API returned an invalid response: ${redactText(message, endpoint.apiKey)}`,
      { ...meta, durationMs: Date.now() - startedAt },
    );
  }

  const parsedResponse = searchResponseSchema.safeParse(payload);
  if (!parsedResponse.success) {
    return toolError("Search API returned an unexpected response shape.", {
      ...meta,
      durationMs: Date.now() - startedAt,
    });
  }

  const results = parsedResponse.data.results;
  const storedResults = results.slice(0, 20).map((result) => ({
    title: collapseWhitespace(result.title ?? ""),
    url: result.url ?? "",
    summary: collapseWhitespace(
      result.summary ?? result.snippet ?? "",
    ).slice(0, 1000),
    siteName: result.site_name ?? null,
    date: result.date ?? null,
    score:
      typeof result.rerank_score === "number" ? result.rerank_score : null,
    content:
      args.need_content === true
        ? (result.content ?? "").slice(0, 2000)
        : null,
  }));
  return {
    content: truncateContent(
      formatSearchResults(args.query, results, args.need_content === true),
    ),
    status: "complete",
    meta: {
      ...meta,
      resultCount: results.length,
      durationMs: Date.now() - startedAt,
      contentReturned: args.need_content === true,
      data: { results: storedResults },
    },
  };
}

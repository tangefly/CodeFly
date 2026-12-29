import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

function num(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Reads `--flag` (bare) or `--flag=value` from the process arguments. */
function cliValue(name: string): string | undefined {
  const prefix = `${name}=`;
  for (const arg of process.argv.slice(2)) {
    if (arg === name) return "";
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
  }
  return undefined;
}

function pathList(value: string | undefined): string[] {
  if (value === undefined || value.trim() === "") return [];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => path.isAbsolute(entry));
}

const repoDataDir = fileURLToPath(new URL("../../../data", import.meta.url));

/**
 * Token auth is opt-in: the default local server needs no token. Pass
 * `--token` (or `--token=<value>`) to require one; setting CODEFLY_TOKEN
 * also enables it and supplies the fixed value.
 */
const arxivContact = process.env.CODEFLY_ARXIV_CONTACT?.trim() ?? "";
const scholarContact =
  process.env.CODEFLY_SCHOLAR_CONTACT?.trim() || arxivContact;

const envToken = process.env.CODEFLY_TOKEN?.trim() || null;
const tokenFlag = cliValue("--token");
const authToken =
  tokenFlag === undefined
    ? envToken
    : tokenFlag.trim() ||
      envToken ||
      crypto.randomBytes(24).toString("base64url");

export const config = {
  host: process.env.CODEFLY_HOST ?? "127.0.0.1",
  port: num(process.env.CODEFLY_PORT, 8787),
  /**
   * When the configured port is busy the server falls back to the next free
   * port; set CODEFLY_STRICT_PORT=1 to fail instead.
   */
  strictPort: process.env.CODEFLY_STRICT_PORT === "1",
  dataDir: process.env.CODEFLY_DATA_DIR
    ? path.resolve(process.env.CODEFLY_DATA_DIR)
    : repoDataDir,
  devWebUrl: process.env.CODEFLY_DEV_WEB_URL?.replace(/\/+$/, "") ?? null,
  /** Markdown file whose content is the chat-mode system prompt. */
  chatPromptFile:
    process.env.CODEFLY_CHAT_PROMPT_FILE?.trim() ||
    "/home/tanger/workspace/Docs/systemprompt.md",
  /** null disables bearer-token auth; otherwise the required token. */
  token: authToken,
  version: "0.1.0",
  approvalTimeoutMs: num(process.env.CODEFLY_APPROVAL_TIMEOUT_MS, 120_000),
  sandbox: {
    // Default-on: workspace-write still fences filesystem writes, but GPU
    // devices and /dev/shm are granted so ordinary local development works
    // without extra environment variables. Set CODEFLY_ALLOW_GPU=0 to opt out.
    gpuAccess: process.env.CODEFLY_ALLOW_GPU !== "0",
    extraReadWritePaths: pathList(process.env.CODEFLY_SANDBOX_RW_PATHS),
  },
  exec: {
    defaultTimeoutMs: 60_000,
    maxTimeoutMs: 600_000,
    outputLimitBytes: 2 * 1024 * 1024,
    /** Hard cap before a spill-writing process is stopped. */
    spillLimitBytes: num(process.env.CODEFLY_EXEC_SPILL_LIMIT_BYTES, 64 * 1024 * 1024),
    flushIntervalMs: 30,
    denialTtlMs: 10 * 60_000,
  },
  fs: {
    maxReadBytes: 2 * 1024 * 1024,
    maxPreviewBytes: 32 * 1024 * 1024,
    maxWriteBytes: 5 * 1024 * 1024,
  },
  llm: {
    defaultTimeoutMs: 120_000,
    maxTimeoutMs: 600_000,
    testMaxTokens: 32,
  },
  agent: {
    /** ask_user_question waits this long before returning a timeout. */
    questionTimeoutMs: num(process.env.CODEFLY_QUESTION_TIMEOUT_MS, 300_000),
    delegation: {
      maxActiveSubagents: num(process.env.CODEFLY_MAX_ACTIVE_SUBAGENTS, 2),
      maxTotalAgents: num(process.env.CODEFLY_MAX_TOTAL_AGENTS, 16),
      executionTimeoutMs: num(
        process.env.CODEFLY_AGENT_EXECUTION_TIMEOUT_MS,
        600_000,
      ),
      maxSteps: num(process.env.CODEFLY_AGENT_MAX_STEPS, 40),
    },
  },
  papers: {
    arxivMinIntervalMs: num(process.env.CODEFLY_ARXIV_MIN_INTERVAL_MS, 3000),
    arxivContact,
    /** Contact email for OpenAlex/Crossref polite pools. */
    scholarContact,
    semanticScholarApiKey:
      process.env.CODEFLY_SEMANTIC_SCHOLAR_API_KEY?.trim() ?? "",
    openAlexApiKey: process.env.CODEFLY_OPENALEX_API_KEY?.trim() ?? "",
    scholarTimeoutMs: num(process.env.CODEFLY_SCHOLAR_TIMEOUT_MS, 20_000),
    maxPdfBytes: num(process.env.CODEFLY_PAPER_MAX_PDF_BYTES, 25 * 1024 * 1024),
    maxPdfPages: num(process.env.CODEFLY_PAPER_MAX_PAGES, 200),
    extractionTimeoutMs: num(
      process.env.CODEFLY_PAPER_EXTRACT_TIMEOUT_MS,
      60_000,
    ),
    maxReadChars: num(process.env.CODEFLY_PAPER_MAX_READ_CHARS, 20_000),
    maxSteps: num(process.env.CODEFLY_PAPER_MAX_STEPS, 80),
    downloadTimeoutMs: num(
      process.env.CODEFLY_PAPER_DOWNLOAD_TIMEOUT_MS,
      120_000,
    ),
  },
  schedule: {
    maxSteps: num(process.env.CODEFLY_SCHEDULE_MAX_STEPS, 80),
  },
} as const;

export const paths = {
  audit: path.join(config.dataDir, "audit.jsonl"),
  sessions: path.join(config.dataDir, "sessions.json"),
  settings: path.join(config.dataDir, "settings.json"),
  messages: path.join(config.dataDir, "messages.json"),
  llm: path.join(config.dataDir, "llm.json"),
  search: path.join(config.dataDir, "search.json"),
  agent: path.join(config.dataDir, "agent.json"),
  agentTasks: path.join(config.dataDir, "agent-tasks.json"),
  agentsDir: path.join(config.dataDir, "agents"),
  papersDir: path.join(config.dataDir, "papers"),
  papers: path.join(config.dataDir, "papers", "library.json"),
  paperPdfs: path.join(config.dataDir, "papers", "pdf"),
  paperTexts: path.join(config.dataDir, "papers", "text"),
  scheduleDir: path.join(config.dataDir, "schedule"),
  scheduleEmail: path.join(config.dataDir, "schedule", "email.json"),
  spills: path.join(config.dataDir, "spills"),
  webDist: fileURLToPath(new URL("../../web/dist", import.meta.url)),
} as const;

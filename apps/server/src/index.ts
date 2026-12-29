import { existsSync } from "node:fs";
import { chmod, mkdir } from "node:fs/promises";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyMultipart from "@fastify/multipart";
import { ZodError } from "zod";
import { config, paths } from "./config.js";
import { registerSecurity } from "./auth.js";
import { AppError, errnoCode } from "./http/errors.js";
import { AuditLog } from "./audit/log.js";
import { SessionStore } from "./session/store.js";
import { SettingsStore } from "./settings/store.js";
import { ApprovalService } from "./approval/service.js";
import { SandboxManager } from "./sandbox/runner.js";
import { gpuReadWritePaths } from "./sandbox/devices.js";
import { ExecService } from "./exec/service.js";
import { registerHealthRoute } from "./routes/health.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import { registerExecRoutes } from "./routes/exec.js";
import { registerFsRoutes } from "./routes/fs.js";
import { registerAuditRoutes } from "./routes/audit.js";
import { registerMockChatRoutes } from "./routes/mock-chat.js";
import { registerLlmRoutes } from "./routes/llm.js";
import { registerTranslateRoutes } from "./routes/translate.js";
import { registerSearchRoutes } from "./routes/search.js";
import { registerAgentRoutes } from "./routes/agent.js";
import { registerPaperRoutes } from "./routes/papers.js";
import { registerPaperRunRoutes } from "./routes/paper.js";
import { LlmConfigStore } from "./llm/config-store.js";
import { SearchConfigStore } from "./search/config-store.js";
import { MessageStore } from "./llm/messages.js";
import { LlmClient } from "./llm/client.js";
import { ChatService } from "./llm/service.js";
import { SessionTitler } from "./llm/title.js";
import { SessionRunLock } from "./llm/run-lock.js";
import { RunHub } from "./llm/run-hub.js";
import { SteerInbox } from "./llm/steer-inbox.js";
import { AgentConfigStore } from "./agent/config-store.js";
import { AgentToolExecutor } from "./agent/tools.js";
import { AgentService } from "./agent/service.js";
import { AgentTaskStore } from "./agent/task-store.js";
import { AgentDelegationManager } from "./agent/delegation.js";
import type { AgentDelegationPort } from "./agent/delegation-port.js";
import { registerDelegationRoutes } from "./routes/delegations.js";
import { FileVersionStore } from "./fs/file-versions.js";
import { QuestionService } from "./interaction/questions.js";
import { PaperLibraryStore } from "./paper/library-store.js";
import { ArxivClient } from "./paper/arxiv-client.js";
import { PdfExtractor } from "./paper/pdf-extractor.js";
import { downloadPdfFromUrl } from "./paper/pdf-download.js";
import { ScholarClient } from "./paper/scholar-client.js";
import { PaperTextStore } from "./paper/text-store.js";
import { PaperToolExecutor } from "./paper/tools.js";
import { PaperService } from "./paper/service.js";
import { ScheduleStore } from "./schedule/store.js";
import { ScheduleEmailConfigStore, ScheduleEmailService } from "./schedule/email.js";
import { ScheduleToolExecutor } from "./schedule/tools.js";
import { ScheduleService } from "./schedule/service.js";
import {
  registerScheduleRoutes,
  registerScheduleRunRoutes,
} from "./routes/schedule.js";

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Ports tried before giving up: preferred, preferred+1, … preferred+19. */
const PORT_BIND_ATTEMPTS = 20;

function isAddressInUse(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error as NodeJS.ErrnoException).code === "EADDRINUSE"
  );
}

/**
 * Binds to the configured port; when it is already in use, falls back to the
 * next free port so a second instance can start side by side instead of
 * crashing. Returns the port actually bound. CODEFLY_STRICT_PORT=1 disables
 * the fallback and rethrows the original error.
 */
async function listenWithPortFallback(
  app: FastifyInstance,
  host: string,
  preferredPort: number,
): Promise<number> {
  for (let attempt = 0; attempt < PORT_BIND_ATTEMPTS; attempt++) {
    const port = preferredPort + attempt;
    try {
      await app.listen({ host, port });
      if (port !== preferredPort) {
        console.warn(
          `[codefly] port ${preferredPort} is in use; listening on ${port} instead`,
        );
      }
      return port;
    } catch (error) {
      if (!isAddressInUse(error) || config.strictPort) throw error;
      if (attempt === PORT_BIND_ATTEMPTS - 1) throw error;
    }
  }
  throw new Error("unreachable");
}

async function main(): Promise<void> {
  await mkdir(config.dataDir, { recursive: true });
  try {
    // Audit + chat history and the provider key live here.
    await chmod(config.dataDir, 0o700);
  } catch {
    // Best effort on filesystems without POSIX modes.
  }
  await mkdir(paths.spills, { recursive: true });

  const audit = new AuditLog(paths.audit);
  await audit.init();

  const sessions = new SessionStore(paths.sessions);
  await sessions.init();

  const settings = new SettingsStore(paths.settings);
  await settings.init();

  const llmConfig = new LlmConfigStore(paths.llm);
  await llmConfig.init();

  const searchConfig = new SearchConfigStore(paths.search);
  await searchConfig.init();

  const agentConfig = new AgentConfigStore(paths.agent);
  await agentConfig.init();

  const paperLibrary = new PaperLibraryStore(paths.papers);
  await paperLibrary.init();
  const arxiv = new ArxivClient({
    minIntervalMs: config.papers.arxivMinIntervalMs,
    contactEmail: config.papers.arxivContact,
    maxPdfBytes: config.papers.maxPdfBytes,
    downloadTimeoutMs: config.papers.downloadTimeoutMs,
  });
  const scholar = new ScholarClient({
    arxiv,
    contactEmail: config.papers.scholarContact,
    semanticScholarApiKey: config.papers.semanticScholarApiKey,
    openAlexApiKey: config.papers.openAlexApiKey,
    timeoutMs: config.papers.scholarTimeoutMs,
  });
  const pdfExtractor = new PdfExtractor({
    maxPages: config.papers.maxPdfPages,
    timeoutMs: config.papers.extractionTimeoutMs,
  });
  const paperText = new PaperTextStore({
    pdfDir: paths.paperPdfs,
    textDir: paths.paperTexts,
    library: paperLibrary,
    arxiv,
    downloadPdf: (url, targetPath, options) =>
      downloadPdfFromUrl(url, targetPath, {
        maxBytes: config.papers.maxPdfBytes,
        timeoutMs: config.papers.downloadTimeoutMs,
        signal: options.signal,
      }),
    extractor: pdfExtractor,
    maxPdfBytes: config.papers.maxPdfBytes,
    maxReadChars: config.papers.maxReadChars,
  });

  const scheduleStore = new ScheduleStore(config.dataDir);
  await scheduleStore.init();
  const scheduleEmailConfig = new ScheduleEmailConfigStore(
    paths.scheduleEmail,
  );
  await scheduleEmailConfig.init();
  const scheduleEmail = new ScheduleEmailService(scheduleEmailConfig);

  const messageStore = new MessageStore(paths.messages);
  await messageStore.init();
  const agentTasks = new AgentTaskStore(paths.agentTasks);
  await agentTasks.init();
  await mkdir(paths.agentsDir, { recursive: true });

  const runLock = new SessionRunLock();
  const runHub = new RunHub();
  const steerInbox = new SteerInbox(messageStore);
  const chat = new ChatService({
    messages: messageStore,
    llmConfig,
    audit,
    client: new LlmClient(),
    lock: runLock,
    options: {
      testMaxTokens: config.llm.testMaxTokens,
    },
  });

  const titler = new SessionTitler({
    sessions,
    messages: messageStore,
    llmConfig,
    client: new LlmClient(),
    audit,
  });

  const sandbox = new SandboxManager();
  sandbox.init();

  const sandboxExtraReadWritePaths = [
    ...new Set([
      ...(config.sandbox.gpuAccess ? gpuReadWritePaths() : []),
      ...config.sandbox.extraReadWritePaths,
    ]),
  ];

  const approvals = new ApprovalService(audit);
  const questions = new QuestionService(audit, {
    timeoutMs: config.agent.questionTimeoutMs,
  });
  const fileVersions = new FileVersionStore();
  const exec = new ExecService({
    sessions,
    approvals,
    audit,
    sandbox,
    options: {
      defaultTimeoutMs: config.exec.defaultTimeoutMs,
      maxTimeoutMs: config.exec.maxTimeoutMs,
      outputLimitBytes: config.exec.outputLimitBytes,
      spillLimitBytes: config.exec.spillLimitBytes,
      flushIntervalMs: config.exec.flushIntervalMs,
      approvalTimeoutMs: config.approvalTimeoutMs,
      denialTtlMs: config.exec.denialTtlMs,
      spillDir: paths.spills,
      extraReadWritePaths: sandboxExtraReadWritePaths,
    },
  });

  let delegationManager: AgentDelegationManager | null = null;
  const requireDelegationManager = (): AgentDelegationManager => {
    if (delegationManager === null) {
      throw new Error("Agent delegation manager is not initialized");
    }
    return delegationManager;
  };
  const delegations: AgentDelegationPort = {
    spawn: (input) => requireDelegationManager().spawn(input),
    wait: (input) => requireDelegationManager().wait(input),
    list: (parent) => requireDelegationManager().list(parent),
    output: (input) => requireDelegationManager().output(input),
    send: (input) => requireDelegationManager().send(input),
    stop: (input) => requireDelegationManager().stop(input),
    cancelTree: (sessionId) =>
      requireDelegationManager().cancelTree(sessionId),
  };

  const agent = new AgentService({
    messages: messageStore,
    llmConfig,
    agentConfig,
    audit,
    client: new LlmClient(),
    tools: new AgentToolExecutor({
      // web_search uses its own provider/key, configured independently of
      // the model API. It stays hidden until a search base URL is saved.
      searchEndpoint: () => searchConfig.getEndpoint(),
    }),
    delegations,
    lock: runLock,
    exec,
    approvals,
    questions,
    fileVersions,
    steerInbox,
    approvalTimeoutMs: config.approvalTimeoutMs,
    dataDir: config.dataDir,
    maxReadBytes: config.fs.maxReadBytes,
    maxWriteBytes: config.fs.maxWriteBytes,
  });

  const paperTools = new PaperToolExecutor({
    library: paperLibrary,
    text: paperText,
    arxiv,
    scholar,
    searchEndpoint: () => searchConfig.getEndpoint(),
  });
  const paper = new PaperService({
    messages: messageStore,
    delegations,
    llmConfig,
    audit,
    client: new LlmClient(),
    lock: runLock,
    sessions,
    library: paperLibrary,
    text: paperText,
    arxiv,
    tools: paperTools,
    steerInbox,
    maxSteps: config.papers.maxSteps,
    maxReadChars: config.papers.maxReadChars,
  });

  const scheduleTools = new ScheduleToolExecutor({
    store: scheduleStore,
    email: scheduleEmail,
    audit,
  });
  const schedule = new ScheduleService({
    messages: messageStore,
    delegations,
    llmConfig,
    audit,
    client: new LlmClient(),
    lock: runLock,
    sessions,
    store: scheduleStore,
    email: scheduleEmailConfig,
    tools: scheduleTools,
    questions,
    steerInbox,
    maxSteps: config.schedule.maxSteps,
  });

  const manager = new AgentDelegationManager({
    agent,
    paper,
    schedule,
    agentConfig,
    sessions,
    tasks: agentTasks,
    messages: messageStore,
    runHub,
    lock: runLock,
    steerInbox,
    audit,
    agentsDir: paths.agentsDir,
    options: config.agent.delegation,
  });
  delegationManager = manager;

  const app = Fastify({
    logger: false,
    bodyLimit: 16 * 1024 * 1024,
    forceCloseConnections: true,
    trustProxy: false,
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      });
    }

    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "invalid request payload",
          details: error.issues,
        },
      });
    }

    const errno = errnoCode(error);
    if (errno === "ENOENT") {
      return reply
        .code(404)
        .send({ error: { code: "FS_NOT_FOUND", message: formatError(error) } });
    }
    if (errno === "EACCES" || errno === "EPERM") {
      return reply
        .code(403)
        .send({ error: { code: "FS_DENIED", message: formatError(error) } });
    }
    if (errno === "EISDIR" || errno === "ENOTDIR" || errno === "ELOOP") {
      return reply
        .code(400)
        .send({ error: { code: "FS_ERROR", message: formatError(error) } });
    }

    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : 500;
    if (statusCode >= 400 && statusCode < 500) {
      const code = (error as { code?: unknown }).code;
      return reply.code(statusCode).send({
        error: {
          code: typeof code === "string" ? code : "BAD_REQUEST",
          message: formatError(error),
        },
      });
    }

    console.error("[server] unhandled error", error);
    return reply
      .code(500)
      .send({ error: { code: "INTERNAL", message: "internal server error" } });
  });

  await app.register(fastifyMultipart, {
    limits: {
      fileSize: config.papers.maxPdfBytes,
      files: 1,
      fields: 20,
    },
  });

  registerSecurity(app, config.token);

  registerHealthRoute(app, {
    sandbox,
    version: config.version,
    dev: Boolean(config.devWebUrl),
  });
  registerSessionRoutes(app, {
    sessions,
    settings,
    llmConfig,
    audit,
    messages: messageStore,
    lock: runLock,
    runHub,
    steerInbox,
    exec,
    delegations,
    tasks: agentTasks,
  });
  registerExecRoutes(app, { sessions, exec });
  registerFsRoutes(app, {
    sessions,
    audit,
    dataDir: config.dataDir,
    maxReadBytes: config.fs.maxReadBytes,
    maxPreviewBytes: config.fs.maxPreviewBytes,
    maxWriteBytes: config.fs.maxWriteBytes,
  });
  registerAuditRoutes(app, { sessions, audit });
  registerMockChatRoutes(app, { sessions });
  registerLlmRoutes(app, {
    sessions,
    messages: messageStore,
    llmConfig,
    chat,
    titler,
    audit,
    runHub,
  });
  registerTranslateRoutes(app, { llmConfig });
  registerSearchRoutes(app, { searchConfig, audit });
  registerAgentRoutes(app, {
    sessions,
    agentConfig,
    agent,
    approvals,
    questions,
    titler,
    audit,
    runHub,
  });
  registerDelegationRoutes(app, {
    sessions,
    tasks: agentTasks,
    manager,
  });
  registerPaperRoutes(app, {
    sessions,
    library: paperLibrary,
    text: paperText,
    arxiv,
    scholar,
    audit,
    maxPdfBytes: config.papers.maxPdfBytes,
  });
  registerPaperRunRoutes(app, {
    sessions,
    paper,
    titler,
    audit,
    runHub,
  });
  const scheduleRouteDeps = {
    sessions,
    store: scheduleStore,
    emailConfig: scheduleEmailConfig,
    email: scheduleEmail,
    schedule,
    titler,
    audit,
    runHub,
  };
  registerScheduleRoutes(app, scheduleRouteDeps);
  registerScheduleRunRoutes(app, scheduleRouteDeps);

  // With auth disabled the root URL carries no token.
  const rootPath = config.token
    ? `/?token=${encodeURIComponent(config.token)}`
    : "/";

  if (config.devWebUrl) {
    app.get("/", async (_request, reply) => {
      return reply.redirect(`${config.devWebUrl}${rootPath}`);
    });
  } else if (existsSync(paths.webDist)) {
    await app.register(fastifyStatic, { root: paths.webDist, prefix: "/" });
    app.setNotFoundHandler((request, reply) => {
      if (
        (request.method === "GET" || request.method === "HEAD") &&
        !request.url.startsWith("/api")
      ) {
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "not found" },
      });
    });
  } else {
    app.get("/", async () => ({
      name: "CodeFly",
      message: "Web build not found. Run `pnpm build` or start with `pnpm dev`.",
    }));
  }

  const boundPort = await listenWithPortFallback(app, config.host, config.port);

  const status = sandbox.status();
  const llmStatus = llmConfig.getPublic();
  const searchStatus = searchConfig.getPublic();
  const displayHost = config.host === "0.0.0.0" ? "127.0.0.1" : config.host;
  const url = `http://${displayHost}:${boundPort}${rootPath}`;

  console.log("");
  console.log(`  CodeFly v${config.version}`);
  console.log(
    `  auth    : ${
      config.token
        ? "token required (--token)"
        : "disabled (pass --token to enable)"
    }`,
  );
  console.log(
    `  sandbox : ${status.runner ?? "unavailable"} (${status.probe})` +
      (config.devWebUrl ? "  [dev: redirecting to Vite]" : ""),
  );
  const deviceStatus =
    sandboxExtraReadWritePaths.length > 0
      ? `${sandboxExtraReadWritePaths.length} path(s) granted read-write`
      : config.sandbox.gpuAccess
        ? "no device paths found"
        : "device access disabled";
  console.log(`  devices : ${deviceStatus}`);
  console.log(
    `  llm     : ${
      llmStatus.configured
        ? `${llmStatus.model} @ ${llmStatus.baseUrl}`
        : "not configured (chat disabled)"
    }`,
  );
  console.log(
    `  search  : ${
      searchStatus.configured
        ? (searchStatus.endpoint ?? "configured")
        : "not configured (web_search disabled)"
    }`,
  );
  console.log(
    `  papers  : ${paperLibrary.list({ limit: 1 }).total} in library · ${paths.papersDir}`,
  );
  const scheduleOverview = scheduleStore.overview();
  console.log(
    `  schedule: ${scheduleOverview.tasks.length} tasks · ${
      scheduleOverview.preferences.rules.length
    } rules · buffer ${Math.round(
      scheduleOverview.preferences.bufferRatio * 100,
    )}% · gap ${scheduleOverview.preferences.gapMinutes}m · email ${
      scheduleEmailConfig.isConfigured() ? "configured" : "not configured"
    } · ${paths.scheduleDir}`,
  );
  console.log(`  data    : ${config.dataDir}`);
  console.log(`  open    : ${url}`);
  console.log("");

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`\n[codefly] ${signal} received, shutting down...`);
    const hardExit = setTimeout(() => process.exit(1), 2000);
    hardExit.unref();
    try {
      await exec.shutdown();
      await app.close();
    } catch (error) {
      console.error("[codefly] shutdown error", error);
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (reason) => {
    console.error("[process] unhandled rejection", reason);
  });
}

main().catch((error) => {
  console.error("[codefly] failed to start", error);
  process.exit(1);
});

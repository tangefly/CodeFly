import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AgentSession,
  ApprovalPolicy,
  ChatSession,
  DelegationSession,
  DenialRecord,
  PaperSession,
  SandboxMode,
  ScheduleSession,
  Session,
  SessionKind,
  SessionLlmUpdateInput,
} from "@codefly/protocol";
import { AppError, isNotFound } from "../http/errors.js";
import { canonicalizeExisting } from "../fs/canonicalize.js";
import { presetForMode } from "../policy/presets.js";

interface StoredSession {
  id?: unknown;
  title?: unknown;
  titleSource?: unknown;
  kind?: unknown;
  workspaceRoot?: unknown;
  paperIds?: unknown;
  mode?: unknown;
  approvalPolicy?: unknown;
  llmProfileId?: unknown;
  llmThinking?: unknown;
  llmReasoningEffort?: unknown;
  origin?: unknown;
  parentSessionId?: unknown;
  rootSessionId?: unknown;
  delegationDepth?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  lastDenial?: unknown;
}

interface SessionFile {
  sessions?: StoredSession[];
}

const CHAT_DEFAULT_TITLE = "新对话";
const PAPER_DEFAULT_TITLE = "新论文会话";
const SCHEDULE_DEFAULT_TITLE = "新日程会话";

function asPaperIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (item): item is string => typeof item === "string" && item.trim() !== "",
      ),
    ),
  ];
}

function isMode(value: unknown): value is SandboxMode {
  return value === "read-only" || value === "workspace-write" || value === "danger-full-access";
}

function isTitleSource(
  value: unknown,
): value is "default" | "user" | "auto" {
  return value === "default" || value === "user" || value === "auto";
}

interface SessionLlmFields {
  llmProfileId: string | null;
  llmThinking: boolean | null;
  llmReasoningEffort: string | null;
}

const DEFAULT_SESSION_LLM: SessionLlmFields = {
  llmProfileId: null,
  llmThinking: null,
  llmReasoningEffort: null,
};

function asLlmProfileId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return id === "" ? null : id;
}

function asLlmReasoningEffort(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const effort = value.trim();
  return effort !== "" && effort.length <= 64 && /^[A-Za-z0-9._-]+$/.test(effort)
    ? effort
    : null;
}

function readSessionLlm(session: StoredSession): SessionLlmFields {
  return {
    llmProfileId: asLlmProfileId(session.llmProfileId),
    llmThinking:
      typeof session.llmThinking === "boolean" ? session.llmThinking : null,
    llmReasoningEffort: asLlmReasoningEffort(session.llmReasoningEffort),
  };
}

function asOptionalId(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function asDelegationDepth(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : 0;
}

function asIso(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function asDenial(value: unknown): DenialRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Partial<DenialRecord>;
  if (
    typeof record.command !== "string" ||
    !isMode(record.mode) ||
    typeof record.at !== "string"
  ) {
    return null;
  }
  return { command: record.command, mode: record.mode, at: record.at };
}

export class SessionStore {
  private readonly sessions = new Map<string, Session>();
  private persistQueue: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  async init(): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (error) {
      if (isNotFound(error)) return;
      throw error;
    }

    const now = new Date().toISOString();
    try {
      const parsed = JSON.parse(raw) as SessionFile;
      for (const session of parsed.sessions ?? []) {
        if (typeof session.id !== "string") continue;
        // Sessions written before the chat/agent split always have a
        // workspace and are treated as agent sessions.
        const kind =
          session.kind === "chat"
            ? "chat"
            : session.kind === "paper"
              ? "paper"
              : session.kind === "schedule"
                ? "schedule"
                : "agent";
        const approvalPolicy =
          session.approvalPolicy === "never" ? "never" : "ask";
        const mode = isMode(session.mode) ? session.mode : "workspace-write";
        const createdAt = asIso(session.createdAt, now);
        const updatedAt = asIso(session.updatedAt, now);

        if (kind === "chat") {
          const title =
            typeof session.title === "string" && session.title.trim() !== ""
              ? session.title
              : CHAT_DEFAULT_TITLE;
          const titleSource = isTitleSource(session.titleSource)
            ? session.titleSource
            : title === CHAT_DEFAULT_TITLE
              ? "default"
              : "user";
          this.sessions.set(session.id, {
            id: session.id,
            kind: "chat",
            title,
            titleSource,
            workspaceRoot: null,
            mode,
            approvalPolicy,
            ...readSessionLlm(session),
            createdAt,
            updatedAt,
            lastDenial: null,
          });
          continue;
        }

        if (kind === "paper") {
          const title =
            typeof session.title === "string" && session.title.trim() !== ""
              ? session.title
              : PAPER_DEFAULT_TITLE;
          const titleSource = isTitleSource(session.titleSource)
            ? session.titleSource
            : title === PAPER_DEFAULT_TITLE
              ? "default"
              : "user";
          this.sessions.set(session.id, {
            id: session.id,
            kind: "paper",
            title,
            titleSource,
            workspaceRoot: null,
            paperIds: asPaperIds(session.paperIds),
            mode: "read-only",
            approvalPolicy: "never",
            origin: session.origin === "subagent" ? "subagent" : "user",
            parentSessionId: asOptionalId(session.parentSessionId),
            rootSessionId: asOptionalId(session.rootSessionId),
            delegationDepth: asDelegationDepth(session.delegationDepth),
            ...readSessionLlm(session),
            createdAt,
            updatedAt,
            lastDenial: null,
          });
          continue;
        }

        if (kind === "schedule") {
          const title =
            typeof session.title === "string" && session.title.trim() !== ""
              ? session.title
              : SCHEDULE_DEFAULT_TITLE;
          const titleSource = isTitleSource(session.titleSource)
            ? session.titleSource
            : title === SCHEDULE_DEFAULT_TITLE
              ? "default"
              : "user";
          this.sessions.set(session.id, {
            id: session.id,
            kind: "schedule",
            title,
            titleSource,
            workspaceRoot: null,
            mode: "read-only",
            approvalPolicy: "never",
            origin: session.origin === "subagent" ? "subagent" : "user",
            parentSessionId: asOptionalId(session.parentSessionId),
            rootSessionId: asOptionalId(session.rootSessionId),
            delegationDepth: asDelegationDepth(session.delegationDepth),
            ...readSessionLlm(session),
            createdAt,
            updatedAt,
            lastDenial: null,
          });
          continue;
        }

        if (typeof session.workspaceRoot !== "string") continue;
        const workspaceRoot = session.workspaceRoot;
        // Older records have no titleSource: treat a title equal to the
        // folder name as the untouched default so it can be auto-titled.
        const folderName = path.basename(workspaceRoot);
        const title =
          typeof session.title === "string" && session.title.trim() !== ""
            ? session.title
            : folderName || workspaceRoot;
        const titleSource = isTitleSource(session.titleSource)
          ? session.titleSource
          : title === folderName
            ? "default"
            : "user";
        this.sessions.set(session.id, {
          id: session.id,
          kind: "agent",
          title,
          titleSource,
          workspaceRoot,
          mode,
          approvalPolicy,
          origin: session.origin === "subagent" ? "subagent" : "user",
          parentSessionId: asOptionalId(session.parentSessionId),
          rootSessionId: asOptionalId(session.rootSessionId),
          delegationDepth: asDelegationDepth(session.delegationDepth),
          ...readSessionLlm(session),
          createdAt,
          updatedAt,
          lastDenial: asDenial(session.lastDenial),
        });
      }
    } catch (error) {
      console.error("[sessions] ignoring corrupt sessions.json", error);
    }
  }

  list(): Session[] {
    return [...this.sessions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  getOrThrow(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) throw new AppError("SESSION_NOT_FOUND", `unknown session: ${id}`, 404);
    return session;
  }

  getAgentOrThrow(id: string): AgentSession {
    const session = this.getOrThrow(id);
    if (session.kind !== "agent") {
      throw new AppError(
        "WRONG_SESSION_KIND",
        "该会话不是 Code 会话，不能执行 Code 操作。",
        400,
      );
    }
    return session;
  }

  getChatOrThrow(id: string): ChatSession {
    const session = this.getOrThrow(id);
    if (session.kind !== "chat") {
      throw new AppError(
        "WRONG_SESSION_KIND",
        "该会话不是普通对话会话。",
        400,
      );
    }
    return session;
  }

  getPaperOrThrow(id: string): PaperSession {
    const session = this.getOrThrow(id);
    if (session.kind !== "paper") {
      throw new AppError(
        "WRONG_SESSION_KIND",
        "该会话不是论文助手会话。",
        400,
      );
    }
    return session;
  }

  getScheduleOrThrow(id: string): ScheduleSession {
    const session = this.getOrThrow(id);
    if (session.kind !== "schedule") {
      throw new AppError(
        "WRONG_SESSION_KIND",
        "该会话不是日程助手会话。",
        400,
      );
    }
    return session;
  }

  /**
   * Creates a chat session (no workspace) or an agent session (a workspace
   * directory is required and canonicalized).
   */
  async create(
    workspaceRootInput: string | undefined,
    title: string | undefined,
    defaultMode: SandboxMode,
    kind: SessionKind = "agent",
  ): Promise<Session> {
    const preset = presetForMode(defaultMode);
    const now = new Date().toISOString();
    const customTitle = title?.trim() ?? "";

    if (kind === "schedule") {
      const session: ScheduleSession = {
        id: `s_${randomUUID()}`,
        kind: "schedule",
        title: customTitle !== "" ? customTitle : SCHEDULE_DEFAULT_TITLE,
        titleSource: customTitle !== "" ? "user" : "default",
        workspaceRoot: null,
        mode: "read-only",
        approvalPolicy: "never",
        origin: "user",
        delegationDepth: 0,
        ...DEFAULT_SESSION_LLM,
        createdAt: now,
        updatedAt: now,
        lastDenial: null,
      };
      this.sessions.set(session.id, session);
      await this.persist();
      return session;
    }

    if (kind === "paper") {
      const session: PaperSession = {
        id: `s_${randomUUID()}`,
        kind: "paper",
        title: customTitle !== "" ? customTitle : PAPER_DEFAULT_TITLE,
        titleSource: customTitle !== "" ? "user" : "default",
        workspaceRoot: null,
        paperIds: [],
        mode: "read-only",
        approvalPolicy: "never",
        origin: "user",
        delegationDepth: 0,
        ...DEFAULT_SESSION_LLM,
        createdAt: now,
        updatedAt: now,
        lastDenial: null,
      };
      this.sessions.set(session.id, session);
      await this.persist();
      return session;
    }

    if (kind === "chat") {
      const session: ChatSession = {
        id: `s_${randomUUID()}`,
        kind: "chat",
        title: customTitle !== "" ? customTitle : CHAT_DEFAULT_TITLE,
        titleSource: customTitle !== "" ? "user" : "default",
        workspaceRoot: null,
        mode: preset.mode,
        approvalPolicy: preset.approvalPolicy,
        origin: "user",
        delegationDepth: 0,
        ...DEFAULT_SESSION_LLM,
        createdAt: now,
        updatedAt: now,
        lastDenial: null,
      };
      this.sessions.set(session.id, session);
      await this.persist();
      return session;
    }

    if (
      workspaceRootInput === undefined ||
      workspaceRootInput.trim() === ""
    ) {
      throw new AppError(
        "INVALID_WORKSPACE",
        "agent sessions require a workspace directory",
        400,
      );
    }
    if (!path.isAbsolute(workspaceRootInput)) {
      throw new AppError("INVALID_WORKSPACE", "workspaceRoot must be an absolute path", 400);
    }

    let workspaceRoot: string;
    try {
      workspaceRoot = await canonicalizeExisting(workspaceRootInput);
    } catch {
      throw new AppError(
        "INVALID_WORKSPACE",
        `workspaceRoot does not exist or is not accessible: ${workspaceRootInput}`,
        400,
      );
    }

    const info = await stat(workspaceRoot);
    if (!info.isDirectory()) {
      throw new AppError("INVALID_WORKSPACE", "workspaceRoot must be a directory", 400);
    }
    if (workspaceRoot === path.parse(workspaceRoot).root) {
      throw new AppError(
        "INVALID_WORKSPACE",
        "workspaceRoot must not be the filesystem root; choose a project directory",
        400,
      );
    }

    const session: AgentSession = {
      id: `s_${randomUUID()}`,
      kind: "agent",
      title:
        customTitle !== ""
          ? customTitle
          : path.basename(workspaceRoot) || workspaceRoot,
      titleSource: customTitle !== "" ? "user" : "default",
      workspaceRoot,
      mode: preset.mode,
      approvalPolicy: preset.approvalPolicy,
      origin: "user",
      delegationDepth: 0,
      ...DEFAULT_SESSION_LLM,
      createdAt: now,
      updatedAt: now,
      lastDenial: null,
    };

    this.sessions.set(session.id, session);
    await this.persist();
    return session;
  }

  /** Creates an isolated child session of the same kind as its parent. */
  async createChild(parent: AgentSession, title?: string): Promise<AgentSession>;
  async createChild(parent: PaperSession, title?: string): Promise<PaperSession>;
  async createChild(
    parent: ScheduleSession,
    title?: string,
  ): Promise<ScheduleSession>;
  async createChild(
    parent: DelegationSession,
    title?: string,
  ): Promise<DelegationSession>;
  async createChild(
    parent: DelegationSession,
    title?: string,
  ): Promise<DelegationSession> {
    const now = new Date().toISOString();
    const depth = (parent.delegationDepth ?? 0) + 1;
    const base = {
      id: `s_${randomUUID()}`,
      title: title?.trim() || `子 Agent ${depth}`,
      titleSource: "auto" as const,
      mode: parent.mode,
      approvalPolicy: parent.approvalPolicy,
      origin: "subagent" as const,
      parentSessionId: parent.id,
      rootSessionId: parent.rootSessionId ?? parent.id,
      delegationDepth: depth,
      llmProfileId: parent.llmProfileId ?? null,
      llmThinking: parent.llmThinking ?? null,
      llmReasoningEffort: parent.llmReasoningEffort ?? null,
      createdAt: now,
      updatedAt: now,
      lastDenial: null,
    };
    let child: DelegationSession;
    if (parent.kind === "agent") {
      child = {
        ...base,
        kind: "agent",
        workspaceRoot: parent.workspaceRoot,
      };
    } else if (parent.kind === "paper") {
      child = {
        ...base,
        kind: "paper",
        workspaceRoot: null,
        paperIds: [...parent.paperIds],
      };
    } else {
      child = {
        ...base,
        kind: "schedule",
        workspaceRoot: null,
      };
    }
    this.sessions.set(child.id, child);
    await this.persist();
    return child;
  }

  /** Returns all descendant sessions, deepest first. */
  descendants(sessionId: string): Session[] {
    const result: Session[] = [];
    const visit = (parentId: string): void => {
      for (const session of this.sessions.values()) {
        if (session.parentSessionId === parentId) {
          result.push(session);
          visit(session.id);
        }
      }
    };
    visit(sessionId);
    return result.reverse();
  }

  /** Replaces the title (auto-generated from the first exchange). */
  async updateTitle(id: string, title: string): Promise<Session> {
    const session = this.getOrThrow(id);
    const trimmed = title.trim();
    if (trimmed === "") return session;
    session.title = trimmed.slice(0, 120);
    session.titleSource = "auto";
    session.updatedAt = new Date().toISOString();
    await this.persist();
    return session;
  }

  async delete(id: string): Promise<void> {
    if (!this.sessions.delete(id)) return;
    await this.persist();
  }

  /**
   * Appends one paper id synchronously before persisting, so concurrent
   * read-only tool calls cannot lose each other's additions.
   */
  async addPaperToContext(id: string, paperId: string): Promise<PaperSession> {
    const session = this.getPaperOrThrow(id);
    if (!session.paperIds.includes(paperId)) {
      session.paperIds = [...session.paperIds, paperId];
      session.updatedAt = new Date().toISOString();
      await this.persist();
    }
    return session;
  }

  /** Replaces the paper working set of a paper session. */
  async updatePaperContext(id: string, paperIds: string[]): Promise<PaperSession> {
    const session = this.getPaperOrThrow(id);
    session.paperIds = asPaperIds(paperIds);
    session.updatedAt = new Date().toISOString();
    await this.persist();
    return session;
  }

  /** Updates only this session's model/thinking overrides. */
  async updateLlm(
    id: string,
    input: SessionLlmUpdateInput,
  ): Promise<Session> {
    const session = this.getOrThrow(id);
    if (input.llmProfileId !== undefined) {
      session.llmProfileId = input.llmProfileId;
      // A different profile starts with that profile's thinking defaults.
      session.llmThinking = null;
      session.llmReasoningEffort = null;
    }
    if (input.llmThinking !== undefined) {
      session.llmThinking = input.llmThinking;
    }
    if (input.llmReasoningEffort !== undefined) {
      session.llmReasoningEffort = input.llmReasoningEffort;
    }
    await this.persist();
    return session;
  }

  async updatePermissions(
    id: string,
    mode: SandboxMode,
    approvalPolicy: ApprovalPolicy,
  ): Promise<Session> {
    const session = this.getOrThrow(id);
    session.mode = mode;
    session.approvalPolicy = approvalPolicy;
    session.updatedAt = new Date().toISOString();
    await this.persist();
    return session;
  }

  async recordDenial(id: string, command: string, mode: SandboxMode): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) return;
    session.lastDenial = { command, mode, at: new Date().toISOString() };
    session.updatedAt = new Date().toISOString();
    await this.persist();
  }

  async clearDenial(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) return;
    session.lastDenial = null;
    session.updatedAt = new Date().toISOString();
    await this.persist();
  }

  private persist(): Promise<void> {
    const snapshot: SessionFile = { sessions: this.list() };
    const data = JSON.stringify(snapshot, null, 2);
    this.persistQueue = this.persistQueue
      .then(async () => {
        const tmp = `${this.file}.tmp`;
        await writeFile(tmp, data, "utf8");
        await rename(tmp, this.file);
      })
      .catch((error: unknown) => {
        console.error("[sessions] failed to persist", error);
      });
    return this.persistQueue;
  }
}

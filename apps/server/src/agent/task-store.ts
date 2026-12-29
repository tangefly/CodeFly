import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  AGENT_TASK_STATUSES,
  type AgentTask,
  type AgentTaskStatus,
} from "@codefly/protocol";
import { isNotFound } from "../http/errors.js";

interface AgentTaskFile {
  tasks?: AgentTask[];
}

const ACTIVE_STATUSES = new Set<AgentTaskStatus>(["pending", "running"]);

function isTask(value: unknown): value is AgentTask {
  if (typeof value !== "object" || value === null) return false;
  const task = value as Partial<AgentTask>;
  return (
    typeof task.id === "string" &&
    typeof task.executionId === "string" &&
    typeof task.rootSessionId === "string" &&
    typeof task.parentSessionId === "string" &&
    typeof task.childSessionId === "string" &&
    typeof task.title === "string" &&
    typeof task.status === "string" &&
    AGENT_TASK_STATUSES.includes(task.status as AgentTaskStatus) &&
    typeof task.background === "boolean" &&
    typeof task.depth === "number" &&
    typeof task.createdAt === "string" &&
    typeof task.updatedAt === "string"
  );
}

function copy(task: AgentTask): AgentTask {
  return {
    ...task,
    result: task.result
      ? { ...task.result, messageIds: [...task.result.messageIds] }
      : undefined,
    error: task.error ? { ...task.error } : undefined,
  };
}

/** Durable task facts; in-memory runtime handles are kept separately. */
export class AgentTaskStore {
  private readonly tasks = new Map<string, AgentTask>();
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

    let changed = false;
    try {
      const parsed = JSON.parse(raw) as AgentTaskFile;
      const now = new Date().toISOString();
      for (const value of parsed.tasks ?? []) {
        if (!isTask(value)) continue;
        const task = copy(value);
        if (ACTIVE_STATUSES.has(task.status)) {
          task.status = "interrupted";
          task.error = {
            code: "AGENT_TASK_INTERRUPTED",
            message: "服务重启，子任务已中断。",
          };
          task.finishedAt = now;
          task.updatedAt = now;
          changed = true;
        }
        this.tasks.set(task.id, task);
      }
    } catch {
      console.error("[agents] ignoring corrupt agent-tasks.json");
      return;
    }

    if (changed) await this.persist();
  }

  list(): AgentTask[] {
    return [...this.tasks.values()]
      .map(copy)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): AgentTask | undefined {
    const task = this.tasks.get(id);
    return task === undefined ? undefined : copy(task);
  }

  async create(task: AgentTask): Promise<AgentTask> {
    if (this.tasks.has(task.id)) {
      throw new Error(`agent task already exists: ${task.id}`);
    }
    this.tasks.set(task.id, copy(task));
    await this.persist();
    return copy(task);
  }

  /**
   * Updates a task synchronously in memory before queuing the file write.
   * Session identity fields are immutable. executionId may advance only via
   * an explicit expectedExecutionId; late updates from an older run fail.
   */
  async update(
    id: string,
    patch: Partial<AgentTask>,
    expectedExecutionId?: string,
  ): Promise<AgentTask | null> {
    const current = this.tasks.get(id);
    if (
      current === undefined ||
      (expectedExecutionId !== undefined &&
        current.executionId !== expectedExecutionId)
    ) {
      return null;
    }
    const next: AgentTask = {
      ...current,
      ...patch,
      id: current.id,
      executionId: patch.executionId ?? current.executionId,
      rootSessionId: current.rootSessionId,
      parentSessionId: current.parentSessionId,
      childSessionId: current.childSessionId,
      updatedAt: new Date().toISOString(),
    };
    this.tasks.set(id, next);
    await this.persist();
    return copy(next);
  }

  async deleteForSessions(sessionIds: readonly string[]): Promise<void> {
    const ids = new Set(sessionIds);
    let changed = false;
    for (const [id, task] of this.tasks) {
      if (
        ids.has(task.rootSessionId) ||
        ids.has(task.parentSessionId) ||
        ids.has(task.childSessionId)
      ) {
        this.tasks.delete(id);
        changed = true;
      }
    }
    if (changed) await this.persist();
  }

  private persist(): Promise<void> {
    const snapshot: AgentTaskFile = { tasks: this.list() };
    const data = JSON.stringify(snapshot, null, 2);
    this.persistQueue = this.persistQueue
      .then(async () => {
        const tmp = `${this.file}.tmp`;
        await writeFile(tmp, data, "utf8");
        await rename(tmp, this.file);
      })
      .catch((error: unknown) => {
        console.error("[agents] failed to persist", error);
      });
    return this.persistQueue;
  }
}

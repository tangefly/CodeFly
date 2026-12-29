import { randomUUID } from "node:crypto";
import { AppError } from "../http/errors.js";

export type RunKind = "chat" | "agent" | "paper" | "schedule";

interface ActiveRun {
  kind: RunKind;
  controller: AbortController;
  executionId: string;
}

/**
 * One LLM turn (chat or agent loop) per session at a time. Both modes write
 * to the same persisted transcript, so they must not interleave.
 *
 * Acquiring also registers an abort controller for the run, so a client can
 * ask the server to stop the turn explicitly instead of relying only on the
 * SSE connection being closed. Aborting that controller cancels the
 * in-flight model request (and any running tool) right away.
 */
export class SessionRunLock {
  private readonly active = new Map<string, ActiveRun>();

  /** Marks the session busy and returns the run's cancel signal. */
  acquire(
    sessionId: string,
    kind: RunKind,
    executionId: string = randomUUID(),
  ): AbortSignal {
    const current = this.active.get(sessionId);
    if (current !== undefined) {
      throw new AppError(
        "SESSION_BUSY",
        `当前会话正在执行 ${
          current.kind === "chat"
            ? "聊天"
            : current.kind === "paper"
              ? "论文助手"
              : current.kind === "schedule"
                ? "日程助手"
                : "Code"
        } 回合，请等待结束或先停止。`,
        409,
      );
    }
    const controller = new AbortController();
    this.active.set(sessionId, { kind, controller, executionId });
    return controller.signal;
  }

  release(sessionId: string, expectedExecutionId?: string): void {
    const current = this.active.get(sessionId);
    if (
      current !== undefined &&
      (expectedExecutionId === undefined ||
        current.executionId === expectedExecutionId)
    ) {
      this.active.delete(sessionId);
    }
  }

  isBusy(sessionId: string): boolean {
    return this.active.has(sessionId);
  }

  kind(sessionId: string): RunKind | null {
    return this.active.get(sessionId)?.kind ?? null;
  }

  executionId(sessionId: string): string | null {
    return this.active.get(sessionId)?.executionId ?? null;
  }

  /** Aborts the active run, optionally only for a specific execution. */
  cancel(sessionId: string, expectedExecutionId?: string): RunKind | null {
    const run = this.active.get(sessionId);
    if (
      run === undefined ||
      (expectedExecutionId !== undefined &&
        run.executionId !== expectedExecutionId)
    ) {
      return null;
    }
    run.controller.abort();
    return run.kind;
  }
}

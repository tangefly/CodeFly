import type { AgentEvent, ChatEvent } from "@codefly/protocol";
import { AppError } from "../http/errors.js";
import type { RunKind } from "./run-lock.js";

export type RunEvent = ChatEvent | AgentEvent;

export interface RunEventFrame {
  seq: number;
  event: RunEvent;
}

export interface ActiveRunInfo {
  sessionId: string;
  kind: RunKind;
  executionId?: string;
}

export type RunListener = (frame: RunEventFrame | null) => void;

export interface RunChannel {
  readonly sessionId: string;
  readonly kind: RunKind;
  /** Publish one event to the replay buffer and every attached reader. */
  emit(event: RunEvent): void;
  /** Mark the run finished, close subscribers, and drop the replay buffer. */
  finish(): void;
  /**
   * Attach a reader; it receives every buffered event followed by live
   * events, and `null` when the run finishes. Returns an unsubscribe function.
   */
  subscribe(listener: RunListener): () => void;
}

/**
 * How long a run may have zero attached readers before it is cancelled. This
 * keeps a browser refresh (which briefly drops the old SSE connection) from
 * killing the run while still stopping truly abandoned runs.
 */
export const RUN_IDLE_GRACE_MS = 15_000;

class RunState implements RunChannel {
  readonly channel: RunChannel;
  private seq = 0;
  private readonly events: RunEventFrame[] = [];
  private readonly listeners = new Set<RunListener>();
  private finished = false;
  private idleTimer: NodeJS.Timeout | undefined;

  constructor(
    readonly sessionId: string,
    readonly kind: RunKind,
    private readonly abort: () => void,
    private readonly idleGraceMs: number,
    private readonly onFinish: () => void,
    readonly executionId?: string,
    private readonly background = false,
  ) {
    this.channel = {
      sessionId,
      kind,
      emit: (event) => this.emit(event),
      finish: () => this.finish(),
      subscribe: (listener) => this.subscribe(listener),
    };
  }

  emit(event: RunEvent): void {
    if (this.finished) return;
    const frame = { seq: (this.seq += 1), event };
    this.events.push(frame);
    for (const listener of [...this.listeners]) listener(frame);
  }

  subscribe(listener: RunListener): () => void {
    if (this.finished) {
      listener(null);
      return () => undefined;
    }
    for (const frame of this.events) listener(frame);
    this.listeners.add(listener);
    this.clearIdleTimer();
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.listeners.delete(listener);
        if (
          !this.finished &&
          !this.background &&
          this.listeners.size === 0
        ) {
          this.startIdleTimer();
        }
    };
  }

  finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.clearIdleTimer();
    this.onFinish();
    const listeners = [...this.listeners];
    this.listeners.clear();
    for (const listener of listeners) listener(null);
    this.events.length = 0;
  }

  private startIdleTimer(): void {
    if (this.background) return;
    if (this.idleGraceMs <= 0) {
      this.abort();
      return;
    }
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (!this.finished && this.listeners.size === 0) this.abort();
    }, this.idleGraceMs);
    this.idleTimer.unref?.();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== undefined) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }
}

/**
 * In-memory registry of active LLM runs. The SSE route that starts a run and
 * any later reader (for example, a browser page refreshed mid-run) both attach
 * to the same channel, which buffers events so a reconnecting client can
 * rebuild the live transcript and keep streaming.
 */
export class RunHub {
  private readonly runs = new Map<string, RunState>();

  constructor(private readonly idleGraceMs = RUN_IDLE_GRACE_MS) {}

  begin(
    sessionId: string,
    kind: RunKind,
    abort: () => void,
    options: { executionId?: string; background?: boolean } = {},
  ): RunChannel {
    if (this.runs.has(sessionId)) {
      throw new AppError(
        "SESSION_BUSY",
        "当前会话正在执行回合，请等待结束或先停止。",
        409,
      );
    }
    const run = new RunState(
      sessionId,
      kind,
      abort,
      this.idleGraceMs,
      () => {
        if (this.runs.get(sessionId) === run) this.runs.delete(sessionId);
      },
      options.executionId,
      options.background === true,
    );
    this.runs.set(sessionId, run);
    return run.channel;
  }

  get(sessionId: string): RunChannel | null {
    return this.runs.get(sessionId)?.channel ?? null;
  }

  kind(sessionId: string): RunKind | null {
    return this.runs.get(sessionId)?.kind ?? null;
  }

  list(): ActiveRunInfo[] {
      return [...this.runs.values()].map((run) => ({
        sessionId: run.sessionId,
        kind: run.kind,
        ...(run.executionId === undefined
          ? {}
          : { executionId: run.executionId }),
      }));
  }
}

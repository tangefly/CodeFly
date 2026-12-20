import { randomUUID } from "node:crypto";
import type { ChatImage, ChatMessageRecord } from "@codefly/protocol";
import type { MessageStore } from "./messages.js";

/** The messages queued for the run currently open on one session. */
interface OpenRun {
  queue: ChatMessageRecord[];
}

/** The part of {@link SteerInbox} the tool loop needs. */
export interface SteerInboxLike {
  /** Allow steering into this session; called once per tool-loop run. */
  open(sessionId: string): void;
  /** Stop accepting steering for this session. */
  close(sessionId: string): void;
  /** Remove and return the messages queued since the last drain. */
  take(sessionId: string): ChatMessageRecord[];
}

/**
 * In-memory steering queue for the single active tool-loop run per session.
 * The tool loop opens the slot when it acquires the session lock, so a client
 * can insert a user message while the model is still streaming. Queued
 * messages are persisted right away (the transcript keeps them even if the
 * turn ends first) and drained at the next step boundary by
 * {@link SteerInbox.take}.
 */
export class SteerInbox implements SteerInboxLike {
  private readonly runs = new Map<string, OpenRun>();

  constructor(private readonly messages: MessageStore) {}

  open(sessionId: string): void {
    this.runs.set(sessionId, { queue: [] });
  }

  close(sessionId: string): void {
    this.runs.delete(sessionId);
  }

  /**
   * Queue and persist one steering message. Returns null when no tool-loop
   * run is open, so the caller can tell the client to send a normal turn.
   */
  async enqueue(
    sessionId: string,
    content: string,
    images: readonly ChatImage[] = [],
  ): Promise<ChatMessageRecord | null> {
    const run = this.runs.get(sessionId);
    if (run === undefined) return null;

    const now = new Date().toISOString();
    const record: ChatMessageRecord = {
      id: `m_${randomUUID()}`,
      sessionId,
      role: "user",
      content,
      ...(images.length > 0
        ? { images: images.map((image) => ({ ...image })) }
        : {}),
      status: "complete",
      createdAt: now,
      updatedAt: now,
    };
    // Queue before awaiting: the drain runs on the loop's own turn, and this
    // synchronous push guarantees a message accepted while the run is open
    // reaches the next step boundary. Persist right after so the transcript
    // keeps the message even if the turn is cancelled or ends first.
    run.queue.push(record);
    await this.messages.appendMany(sessionId, [record]);
    return record;
  }

  take(sessionId: string): ChatMessageRecord[] {
    const run = this.runs.get(sessionId);
    if (run === undefined || run.queue.length === 0) return [];
    return run.queue.splice(0, run.queue.length);
  }
}

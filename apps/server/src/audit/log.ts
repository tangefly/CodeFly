import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AuditEvent } from "@codefly/protocol";

/**
 * Append-only JSONL audit log. Appends are serialized so concurrent execs
 * never interleave partial lines.
 */
export class AuditLog {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  async init(): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
  }

  append(event: Omit<AuditEvent, "ts"> & { ts?: string }): Promise<void> {
    const line = `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`;
    this.queue = this.queue
      .then(() => appendFile(this.file, line, "utf8"))
      .catch((error: unknown) => {
        console.error("[audit] failed to append event", error);
      });
    return this.queue;
  }

  /**
   * Removes every event belonging to a deleted session so no record of the
   * conversation remains on disk. Serialized with appends and rewritten
   * atomically.
   */
  removeSession(sessionId: string): Promise<void> {
    this.queue = this.queue
      .then(async () => {
        let raw: string;
        try {
          raw = await readFile(this.file, "utf8");
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ENOENT") return;
          throw error;
        }
        const kept = raw.split("\n").filter((line) => {
          if (!line.trim()) return false;
          try {
            const parsed = JSON.parse(line) as AuditEvent;
            return parsed.sessionId !== sessionId;
          } catch {
            return true;
          }
        });
        const tmp = `${this.file}.tmp`;
        await writeFile(tmp, kept.length > 0 ? `${kept.join("\n")}\n` : "", "utf8");
        await rename(tmp, this.file);
      })
      .catch((error: unknown) => {
        console.error("[audit] failed to remove session events", error);
      });
    return this.queue;
  }

  async recent(sessionId: string, limit: number): Promise<AuditEvent[]> {
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch {
      return [];
    }

    const events: AuditEvent[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as AuditEvent;
        if (parsed.sessionId === sessionId) events.push(parsed);
      } catch {
        // Ignore a torn line from a crash rather than failing the API.
      }
    }
    return events.slice(-limit);
  }
}

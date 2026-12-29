import {
  mkdir,
  readFile,
  readdir,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { ChatMessageRecord, ChatMessageStatus, ChatRole } from "@codefly/protocol";
import { isNotFound } from "../http/errors.js";

interface MessagesFile {
  messages: Record<string, ChatMessageRecord[]>;
}

const ROLES = new Set<ChatRole>(["system", "user", "assistant", "tool"]);
const STATUSES = new Set<ChatMessageStatus>([
  "complete",
  "streaming",
  "error",
  "cancelled",
]);

function isRecord(value: unknown): value is ChatMessageRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<ChatMessageRecord>;
  return (
    typeof record.id === "string" &&
    typeof record.sessionId === "string" &&
    typeof record.role === "string" &&
    ROLES.has(record.role as ChatRole) &&
    typeof record.content === "string" &&
    typeof record.status === "string" &&
    STATUSES.has(record.status as ChatMessageStatus) &&
    typeof record.createdAt === "string" &&
    typeof record.updatedAt === "string"
  );
}

function copy(record: ChatMessageRecord): ChatMessageRecord {
  return { ...record };
}

/** Validates loaded records and turns interrupted streams into cancelled ones. */
function normalizeRecords(
  sessionId: string,
  records: unknown[],
): { records: ChatMessageRecord[]; changed: boolean } {
  const valid: ChatMessageRecord[] = [];
  let changed = false;
  const now = new Date().toISOString();
  for (const record of records) {
    if (!isRecord(record) || record.sessionId !== sessionId) continue;
    if (record.status === "streaming") {
      valid.push({
        ...record,
        status: "cancelled",
        error: record.error ?? "服务重启，生成已中断",
        updatedAt: now,
      });
      changed = true;
    } else {
      valid.push(copy(record));
    }
  }
  return { records: valid, changed };
}

/**
 * Persisted chat history per session. Only chat messages live here; exec
 * cards are UI-only for now. History is never truncated by a fixed message
 * count: model-facing compaction handles context limits, while the persisted
 * transcript stays complete.
 *
 * Each session gets its own file under `<file basename>.d/`, so appending or
 * updating one conversation only rewrites that session instead of the whole
 * cross-session history (which grows large enough that a single global file
 * stalls every run). Writes within a session are serialized and atomic.
 * A legacy single-file `messages.json` is migrated on startup and archived.
 */
export class MessageStore {
  private readonly bySession = new Map<string, ChatMessageRecord[]>();
  private readonly persistQueues = new Map<string, Promise<void>>();
  private readonly dir: string;

  constructor(private readonly file: string) {
    const base = path.basename(file, path.extname(file));
    this.dir = path.join(path.dirname(file), `${base}.d`);
  }

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await this.loadSessionFiles();
    await this.migrateLegacyFile();
  }

  private sessionFile(sessionId: string): string {
    return path.join(this.dir, `${encodeURIComponent(sessionId)}.json`);
  }

  private async loadSessionFiles(): Promise<void> {
    let entries: string[] = [];
    try {
      entries = await readdir(this.dir);
    } catch (error) {
      if (!isNotFound(error)) console.error("[messages] cannot read messages dir", error);
      return;
    }

    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      let sessionId: string;
      try {
        sessionId = decodeURIComponent(entry.slice(0, -".json".length));
      } catch {
        continue;
      }
      let raw: string;
      try {
        raw = await readFile(path.join(this.dir, entry), "utf8");
      } catch (error) {
        if (!isNotFound(error)) {
          console.error(`[messages] ignoring unreadable ${entry}`, error);
        }
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as MessagesFile;
        const records = parsed.messages?.[sessionId];
        if (!Array.isArray(records)) continue;
        const normalized = normalizeRecords(sessionId, records);
        if (normalized.records.length > 0) {
          this.bySession.set(sessionId, normalized.records);
        }
        if (normalized.changed) await this.persistSession(sessionId);
      } catch {
        console.error(`[messages] ignoring corrupt ${entry}`);
      }
    }
  }

  /**
   * One-time migration from the legacy single `messages.json` file. Records
   * already present in per-session files win on id collisions, so an
   * interrupted migration can resume safely. The legacy file is archived
   * only after every session file has been written.
   */
  private async migrateLegacyFile(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (error) {
      if (!isNotFound(error)) {
        console.error("[messages] ignoring unreadable messages.json", error);
      }
      return;
    }

    let parsed: MessagesFile;
    try {
      parsed = JSON.parse(raw) as MessagesFile;
    } catch {
      console.error("[messages] ignoring corrupt messages.json");
      return;
    }

    let failed = false;
    for (const [sessionId, records] of Object.entries(parsed.messages ?? {})) {
      if (!Array.isArray(records)) continue;
      const existing = this.bySession.get(sessionId) ?? [];
      const knownIds = new Set(existing.map((record) => record.id));
      const normalized = normalizeRecords(sessionId, records);
      const additions = normalized.records.filter(
        (record) => !knownIds.has(record.id),
      );
      if (additions.length === 0) continue;
      const merged = [...existing, ...additions];
      this.bySession.set(sessionId, merged);
      try {
        await this.writeSessionFile(sessionId, merged);
      } catch (error) {
        failed = true;
        console.error(`[messages] failed to migrate session ${sessionId}`, error);
      }
    }
    if (failed) return;

    try {
      await rename(this.file, `${this.file}.migrated`);
    } catch (error) {
      console.error("[messages] failed to archive legacy messages.json", error);
    }
  }

  list(sessionId: string): ChatMessageRecord[] {
    return (this.bySession.get(sessionId) ?? []).map(copy);
  }

  async appendMany(sessionId: string, records: ChatMessageRecord[]): Promise<void> {
    if (records.length === 0) return;
    const existing = this.bySession.get(sessionId) ?? [];
    this.bySession.set(sessionId, [...existing, ...records.map(copy)]);
    await this.persistSession(sessionId);
  }

  async delete(sessionId: string): Promise<void> {
    this.bySession.delete(sessionId);
    const file = this.sessionFile(sessionId);
    const previous = this.persistQueues.get(sessionId) ?? Promise.resolve();
    const next = previous
      .then(async () => {
        try {
          await unlink(file);
        } catch (error) {
          if (!isNotFound(error)) {
            console.error(`[messages] failed to delete ${sessionId}`, error);
          }
        }
      })
      .catch((error: unknown) => {
        console.error(`[messages] failed to delete ${sessionId}`, error);
      });
    this.trackQueue(sessionId, next);
    await next;
  }

  async update(
    sessionId: string,
    messageId: string,
    patch: Partial<ChatMessageRecord>,
  ): Promise<ChatMessageRecord | null> {
    const list = this.bySession.get(sessionId);
    if (!list) return null;
    const index = list.findIndex((record) => record.id === messageId);
    if (index < 0) return null;

    const updated: ChatMessageRecord = {
      ...list[index]!,
      ...patch,
      id: list[index]!.id,
      sessionId,
      updatedAt: new Date().toISOString(),
    };
    list[index] = updated;
    await this.persistSession(sessionId);
    return copy(updated);
  }

  private async writeSessionFile(
    sessionId: string,
    records: ChatMessageRecord[],
  ): Promise<void> {
    const file = this.sessionFile(sessionId);
    const tmp = `${file}.tmp`;
    const data = JSON.stringify({ messages: { [sessionId]: records } });
    await writeFile(tmp, data, "utf8");
    await rename(tmp, file);
  }

  private persistSession(sessionId: string): Promise<void> {
    // Snapshot synchronously so later in-memory mutations cannot leak into
    // this write; queued writes for one session still land in order.
    const records = (this.bySession.get(sessionId) ?? []).map(copy);
    const file = this.sessionFile(sessionId);
    const tmp = `${file}.tmp`;
    const data = JSON.stringify({ messages: { [sessionId]: records } });
    const previous = this.persistQueues.get(sessionId) ?? Promise.resolve();
    const next = previous
      .then(async () => {
        await writeFile(tmp, data, "utf8");
        await rename(tmp, file);
      })
      .catch((error: unknown) => {
        console.error(`[messages] failed to persist ${sessionId}`, error);
      });
    this.trackQueue(sessionId, next);
    return next;
  }

  private trackQueue(sessionId: string, tail: Promise<void>): void {
    this.persistQueues.set(sessionId, tail);
    void tail.then(() => {
      if (this.persistQueues.get(sessionId) === tail) {
        this.persistQueues.delete(sessionId);
      }
    });
  }
}

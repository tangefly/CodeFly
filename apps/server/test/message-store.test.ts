import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ChatMessageRecord } from "@codefly/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageStore } from "../src/llm/messages.js";

function message(
  sessionId: string,
  id: string,
  patch: Partial<ChatMessageRecord> = {},
): ChatMessageRecord {
  const now = new Date().toISOString();
  return {
    id,
    sessionId,
    role: "user",
    content: id,
    status: "complete",
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

describe("MessageStore per-session persistence", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-messages-"));
    file = path.join(dir, "messages.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("persists each session separately and reloads it", async () => {
    const store = new MessageStore(file);
    await store.init();
    await store.appendMany("s1", [message("s1", "m1")]);
    await store.appendMany("s2", [message("s2", "m2")]);
    await store.update("s1", "m1", {
      role: "assistant",
      content: "updated",
      status: "complete",
    });

    const files = await readdir(path.join(dir, "messages.d"));
    expect(files.sort()).toEqual(["s1.json", "s2.json"]);

    const reloaded = new MessageStore(file);
    await reloaded.init();
    expect(reloaded.list("s1")).toHaveLength(1);
    expect(reloaded.list("s1")[0]).toMatchObject({
      id: "m1",
      role: "assistant",
      content: "updated",
    });
    expect(reloaded.list("s2")[0]).toMatchObject({ id: "m2" });
  });

  it("migrates the legacy single-file store and archives it", async () => {
    const legacy = {
      messages: {
        s1: [
          message("s1", "m1"),
          message("s1", "m2", { role: "assistant", status: "streaming" }),
        ],
        s2: [message("s2", "m3")],
      },
    };
    await writeFile(file, JSON.stringify(legacy), "utf8");

    const store = new MessageStore(file);
    await store.init();
    expect(store.list("s1").map((record) => record.id)).toEqual(["m1", "m2"]);
    expect(store.list("s1")[1]).toMatchObject({
      status: "cancelled",
      error: "服务重启，生成已中断",
    });
    expect(store.list("s2").map((record) => record.id)).toEqual(["m3"]);

    await expect(readFile(file, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      readFile(`${file}.migrated`, "utf8"),
    ).resolves.toContain("m3");

    const reloaded = new MessageStore(file);
    await reloaded.init();
    expect(reloaded.list("s1")).toHaveLength(2);
    expect(reloaded.list("s2")).toHaveLength(1);
  });

  it("deletes the session file", async () => {
    const store = new MessageStore(file);
    await store.init();
    await store.appendMany("s1", [message("s1", "m1")]);
    await store.delete("s1");

    expect(store.list("s1")).toEqual([]);
    const files = await readdir(path.join(dir, "messages.d"));
    expect(files).not.toContain("s1.json");

    const reloaded = new MessageStore(file);
    await reloaded.init();
    expect(reloaded.list("s1")).toEqual([]);
  });
});

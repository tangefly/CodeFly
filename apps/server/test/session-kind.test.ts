import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionStore } from "../src/session/store.js";

describe("SessionStore session kinds", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-session-kind-"));
    file = path.join(dir, "sessions.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("creates a chat session without a workspace", async () => {
    const store = new SessionStore(file);
    await store.init();

    const session = await store.create(
      undefined,
      undefined,
      "workspace-write",
      "chat",
    );

    expect(session.kind).toBe("chat");
    expect(session.workspaceRoot).toBeNull();
    expect(session.title).toBe("新对话");
    expect(session.titleSource).toBe("default");
    expect(store.getChatOrThrow(session.id).id).toBe(session.id);
    expect(() => store.getAgentOrThrow(session.id)).toThrowError(
      /不是 Code 会话/,
    );

    const reloaded = new SessionStore(file);
    await reloaded.init();
    const persisted = reloaded.getOrThrow(session.id);
    expect(persisted.kind).toBe("chat");
    expect(persisted.workspaceRoot).toBeNull();
  });

  it("requires a workspace for agent sessions", async () => {
    const store = new SessionStore(file);
    await store.init();

    await expect(
      store.create(undefined, "no workspace", "workspace-write"),
    ).rejects.toMatchObject({ code: "INVALID_WORKSPACE" });
  });

  it("creates a paper session without a workspace", async () => {
    const store = new SessionStore(file);
    await store.init();

    const session = await store.create(
      undefined,
      undefined,
      "workspace-write",
      "paper",
    );

    expect(session.kind).toBe("paper");
    expect(session.workspaceRoot).toBeNull();
    expect(session.title).toBe("新论文会话");
    expect(session.mode).toBe("read-only");
    expect(session.approvalPolicy).toBe("never");
    expect(session.kind === "paper" ? session.paperIds : null).toEqual([]);
    expect(store.getPaperOrThrow(session.id).id).toBe(session.id);
    expect(() => store.getAgentOrThrow(session.id)).toThrowError(
      /不是 Code 会话/,
    );

    await Promise.all([
      store.addPaperToContext(session.id, "p_1"),
      store.addPaperToContext(session.id, "p_2"),
    ]);
    expect(store.getPaperOrThrow(session.id).paperIds).toEqual([
      "p_1",
      "p_2",
    ]);

    const reloaded = new SessionStore(file);
    await reloaded.init();
    const persisted = reloaded.getPaperOrThrow(session.id);
    expect(persisted.paperIds).toEqual(["p_1", "p_2"]);
    expect(persisted.mode).toBe("read-only");
  });

  it("creates a schedule session without a workspace", async () => {
    const store = new SessionStore(file);
    await store.init();

    const session = await store.create(
      undefined,
      undefined,
      "workspace-write",
      "schedule",
    );

    expect(session.kind).toBe("schedule");
    expect(session.workspaceRoot).toBeNull();
    expect(session.title).toBe("新日程会话");
    expect(session.mode).toBe("read-only");
    expect(session.approvalPolicy).toBe("never");
    expect(store.getScheduleOrThrow(session.id).id).toBe(session.id);
    expect(() => store.getAgentOrThrow(session.id)).toThrowError(
      /不是 Code 会话/,
    );
    expect(() => store.getPaperOrThrow(session.id)).toThrowError(
      /不是论文助手会话/,
    );

    const reloaded = new SessionStore(file);
    await reloaded.init();
    const persisted = reloaded.getScheduleOrThrow(session.id);
    expect(persisted.kind).toBe("schedule");
    expect(persisted.workspaceRoot).toBeNull();
    expect(persisted.mode).toBe("read-only");
  });

  it("persists LLM overrides for every session kind", async () => {
    const store = new SessionStore(file);
    await store.init();
    const created = [
      await store.create(undefined, "chat", "workspace-write", "chat"),
      await store.create(undefined, "paper", "read-only", "paper"),
      await store.create(undefined, "schedule", "read-only", "schedule"),
      await store.create(dir, "agent", "workspace-write", "agent"),
    ];

    for (const session of created) {
      const updated = await store.updateLlm(session.id, {
        llmProfileId: "profile-a",
        llmThinking: false,
        llmReasoningEffort: "high",
      });
      expect(updated).toMatchObject({
        llmProfileId: "profile-a",
        llmThinking: false,
        llmReasoningEffort: "high",
      });
    }

    const reloaded = new SessionStore(file);
    await reloaded.init();
    for (const session of created) {
      expect(reloaded.getOrThrow(session.id)).toMatchObject({
        llmProfileId: "profile-a",
        llmThinking: false,
        llmReasoningEffort: "high",
      });
    }

    const cleared = await reloaded.updateLlm(created[0]!.id, {
      llmProfileId: null,
    });
    expect(cleared).toMatchObject({
      llmProfileId: null,
      llmThinking: null,
      llmReasoningEffort: null,
    });
  });

  it("treats legacy workspace sessions as agent sessions", async () => {
    const now = new Date().toISOString();
    await writeFile(
      file,
      JSON.stringify({
        sessions: [
          {
            id: "s_legacy",
            title: "proj",
            workspaceRoot: "/tmp",
            mode: "workspace-write",
            approvalPolicy: "ask",
            createdAt: now,
            updatedAt: now,
            lastDenial: null,
          },
        ],
      }),
      "utf8",
    );

    const store = new SessionStore(file);
    await store.init();

    const session = store.getAgentOrThrow("s_legacy");
    expect(session.kind).toBe("agent");
    expect(session.workspaceRoot).toBe("/tmp");
    expect(session.titleSource).toBe("user");
  });
});

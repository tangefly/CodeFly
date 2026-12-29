import { describe, expect, it } from "vitest";
import type {
  AgentSession,
  AgentTask,
  AgentTaskStatus,
} from "@codefly/protocol";
import {
  agentTasksForSession,
  preferredAgentTask,
  useAppStore,
  type ChatMessage,
} from "../../lib/store.js";
import { buildTimeline } from "./AgentTimeline.js";

const session = {
  id: "s_root",
  kind: "agent",
  title: "主会话",
  workspaceRoot: "/workspace",
  mode: "workspace-write",
  approvalPolicy: "ask",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  lastDenial: null,
} as AgentSession;

function makeTask(id: string, status: AgentTaskStatus): AgentTask {
  const now = new Date().toISOString();
  return {
    id,
    executionId: `e_${id}`,
    rootSessionId: session.id,
    parentSessionId: session.id,
    childSessionId: `child_${id}`,
    title: `任务 ${id}`,
    status,
    background: true,
    depth: 1,
    createdAt: now,
    updatedAt: now,
  };
}

describe("subagent process data", () => {
  it("filters tasks by the current root session", () => {
    const running = makeTask("running", "running");
    const ended = makeTask("ended", "completed");
    const other = {
      ...makeTask("other", "running"),
      rootSessionId: "s_other",
    };
    const state = {
      ...useAppStore.getState(),
      agentTasks: {
        [running.id]: running,
        [ended.id]: ended,
        [other.id]: other,
      },
    };
    expect(agentTasksForSession(state, session).map((task) => task.id)).toEqual([
      "running",
      "ended",
    ]);
  });

  it("prefers a task with output", () => {
    const pending = makeTask("pending", "running");
    const completed = {
      ...makeTask("completed", "completed"),
      result: {
        output: "最终输出",
        stopReason: "completed" as const,
        messageIds: [],
      },
    };
    expect(preferredAgentTask([pending, completed])?.id).toBe(completed.id);
  });

  it("builds a foldable child work timeline", () => {
    const messages: ChatMessage[] = [
      { id: "u1", kind: "user", text: "请总结README", createdAt: 0 },
      {
        id: "a1",
        kind: "assistant",
        text: "",
        streaming: false,
        createdAt: 1,
        toolCalls: [{ id: "call-1", name: "read_file", arguments: "{}" }],
      },
      {
        id: "t1",
        kind: "tool",
        toolCallId: "call-1",
        toolName: "read_file",
        arguments: "{}",
        content: "README contents",
        status: "complete",
        createdAt: 2,
        meta: { kind: "read", path: "README.md" },
      },
      {
        id: "a2",
        kind: "assistant",
        text: "子任务过程已完成",
        streaming: false,
        createdAt: 3,
      },
    ];
    const timeline = buildTimeline(messages);
    expect(timeline).toHaveLength(2);
    expect(timeline[0]?.kind).toBe("message");
    const turn = timeline[1];
    expect(turn?.kind).toBe("turn");
    if (turn?.kind === "turn") {
      expect(turn.activity.some((message) => message.kind === "tool")).toBe(true);
      expect(turn.answer?.text).toBe("子任务过程已完成");
    }
  });

});

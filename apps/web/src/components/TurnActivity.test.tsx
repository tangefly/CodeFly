import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TodoItem } from "@codefly/protocol";
import type {
  AssistantMessage,
  ChatMessage,
  ToolMessage,
} from "../lib/store.js";
import { TurnActivity, buildProcessEntries } from "./TurnActivity.js";

const finalMessage: AssistantMessage = {
  id: "assistant-1",
  kind: "assistant",
  text: "Done",
  streaming: false,
  createdAt: 0,
};

const toolMessage: ToolMessage = {
  id: "tool-1",
  kind: "tool",
  toolCallId: "call-1",
  toolName: "run_command",
  arguments: "{}",
  content: "done",
  status: "complete",
  createdAt: 0,
  meta: { durationMs: 65_000 },
};

function renderActivity(
  messages: ChatMessage[],
  final?: AssistantMessage,
  busy = false,
): string {
  return renderToStaticMarkup(
    createElement(TurnActivity, { messages, final, busy }),
  );
}

describe("TurnActivity completed disclosure", () => {
  it("shows completed duration without the old title or metadata suffix", () => {
    const html = renderActivity([toolMessage], finalMessage);

    expect(html).toContain("已完成，用时 1分5秒");
    expect(html).not.toContain("工作过程");
    expect(html).not.toContain("个失败");
    expect(html).not.toContain("1m 5s");
  });

  it("measures duration to the completion time, including the final answer", () => {
    const html = renderActivity(
      [
        {
          ...toolMessage,
          createdAt: 1_000,
          updatedAt: 2_000,
          meta: { durationMs: 1_000 },
        },
      ],
      {
        ...finalMessage,
        createdAt: 2_000,
        updatedAt: 5_000,
        durationMs: 3_000,
      },
    );

    expect(html).toContain("已完成，用时 4秒");
    expect(html).not.toContain("用时 1秒");
  });

  it("falls back to the reported request duration when completion time is missing", () => {
    const html = renderActivity(
      [{ ...toolMessage, createdAt: 0, updatedAt: 0, meta: undefined }],
      {
        ...finalMessage,
        createdAt: 0,
        durationMs: 4_000,
      },
    );

    expect(html).toContain("已完成，用时 4秒");
  });

  it("shows a live elapsed timer while the turn is active", () => {
    const html = renderActivity(
      [
        {
          ...toolMessage,
          status: "running",
          meta: undefined,
          createdAt: Date.now() - 5_000,
        },
      ],
      undefined,
      true,
    );

    expect(html).toMatch(/正在工作，用时 5秒/);
    expect(html).not.toContain("工作过程");
    expect(html).not.toContain("已完成，用时");
  });

  it("shows failure status without a failure count or duration", () => {
    const html = renderActivity([toolMessage], {
      ...finalMessage,
      error: "failed",
    });

    expect(html).toContain("已失败");
    expect(html).not.toContain("个失败");
    expect(html).not.toContain("已完成，用时");
  });

  it("shows completed duration for reasoning-only turns", () => {
    const reasoningStep: AssistantMessage = {
      ...finalMessage,
      id: "assistant-1__process",
      text: "",
      reasoning: "thinking",
      durationMs: 3200,
    };
    const html = renderToStaticMarkup(
      createElement(TurnActivity, {
        messages: [reasoningStep],
        final: { ...finalMessage, durationMs: 3200 },
        busy: false,
      }),
    );

    expect(html).toContain("已完成，用时 3秒");
    expect(html).not.toContain("工作过程");
  });

  it("renders the running process row with a timer while waiting for the first model output", () => {
    const html = renderActivity([], undefined, true);
    expect(html).toMatch(/正在工作，用时 \d+秒/);
    expect(html).toContain("正在等待模型响应");
  });

  it("does not treat a recoverable tool error as a failed turn", () => {
    const html = renderActivity(
      [{ ...toolMessage, status: "error", content: "failed" }],
      finalMessage,
    );

    expect(html).toContain("已完成，用时 1分5秒");
    expect(html).not.toContain("已失败");
    expect(html).not.toContain("个失败");
  });

  it("uses the live run start time for the elapsed timer", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivity, {
        messages: [],
        busy: true,
        startedAt: Date.now() - 5_000,
        waiting: false,
      }),
    );

    expect(html).toMatch(/正在工作，用时 5秒/);
    expect(html).not.toContain("正在等待模型响应");
  });
});

function todoTool(
  id: string,
  todos: TodoItem[],
  status: ToolMessage["status"] = "complete",
): ToolMessage {
  return {
    id,
    kind: "tool",
    toolCallId: `call_${id}`,
    toolName: "todo_write",
    arguments: JSON.stringify({ todos }),
    content: "Task list updated.",
    status,
    createdAt: 0,
    meta: { kind: "todo", todos },
  };
}

describe("TurnActivity todo_write handling", () => {
  it("omits valid todo_write calls without breaking adjacent tool groups", () => {
    const todo = todoTool("todo-1", [
      { content: "读代码", status: "in_progress" },
    ]);
    const command = plainTool("t1", "run_command", {
      meta: { kind: "command" },
    });
    const read = plainTool("t2", "read_file", {
      meta: { kind: "read", path: "a.ts" },
    });
    const entries = buildProcessEntries([command, todo, read]);

    expect(entries.map((entry) => entry.kind)).toEqual(["toolGroup"]);
    const group = entries[0];
    if (group?.kind !== "toolGroup") throw new Error("expected tool group");
    expect(group.tools).toEqual([command, read]);
  });

  it("keeps failed todo_write calls visible as regular tool entries", () => {
    const failed: ToolMessage = {
      ...todoTool("todo-failed", []),
      status: "error",
      content: "invalid todo args",
      meta: { kind: "todo" },
    };
    const entries = buildProcessEntries([failed]);
    expect(entries.map((entry) => entry.kind)).toEqual(["toolGroup"]);
    const group = entries[0];
    if (group?.kind !== "toolGroup") throw new Error("expected tool group");
    expect(group.tools).toEqual([failed]);
  });

  it("renders no task list card inside the process timeline", () => {
    const html = renderActivity(
      [
        todoTool("todo-1", [
          { content: "读代码", status: "in_progress" },
        ]),
      ],
      undefined,
      true,
    );

    expect(html).not.toContain("任务清单");
    expect(html).not.toContain("读代码");
  });
});

function plainTool(
  id: string,
  toolName: string,
  options: {
    status?: ToolMessage["status"];
    meta?: ToolMessage["meta"];
    args?: Record<string, unknown>;
  } = {},
): ToolMessage {
  const { status = "complete", meta, args = {} } = options;
  return {
    id,
    kind: "tool",
    toolCallId: `call_${id}`,
    toolName,
    arguments: JSON.stringify(args),
    content: "",
    status,
    createdAt: 0,
    meta,
  };
}

function narrativeStep(
  id: string,
  text: string,
  options: { reasoning?: string } = {},
): AssistantMessage {
  return {
    id,
    kind: "assistant",
    text,
    reasoning: options.reasoning,
    streaming: false,
    createdAt: 0,
    toolCalls: [{ id: `call_${id}`, name: "run_command", arguments: "{}" }],
  };
}

describe("TurnActivity tool grouping", () => {
  it("folds consecutive tools and intermediate reasoning between narrative steps", () => {
    const narrative1 = narrativeStep("a1", "先检查工作区");
    const command = plainTool("t1", "run_command", {
      meta: { kind: "command" },
    });
    const reasoning: AssistantMessage = {
      id: "r1",
      kind: "assistant",
      text: "",
      reasoning: "需要并行检查测试",
      streaming: false,
      createdAt: 0,
      toolCalls: [{ id: "call_r1", name: "read_file", arguments: "{}" }],
    };
    const read = plainTool("t2", "read_file", {
      meta: { kind: "read", path: "a.ts" },
    });
    const edit = plainTool("t3", "edit_file", {
      meta: { kind: "edit", path: "a.ts" },
    });
    const narrative2 = narrativeStep("a2", "实现完成");
    const entries = buildProcessEntries([
      narrative1,
      command,
      reasoning,
      read,
      edit,
      narrative2,
    ]);

    expect(entries.map((entry) => entry.kind)).toEqual([
      "message",
      "toolGroup",
      "message",
    ]);
    const group = entries[1];
    if (group?.kind !== "toolGroup") throw new Error("expected tool group");
    expect(group.tools).toEqual([command, read, edit]);
    expect(group.messages).toEqual([command, reasoning, read, edit]);
  });

  it("starts a new group after a visible assistant answer", () => {
    const first = plainTool("t1", "run_command", {
      meta: { kind: "command" },
    });
    const second = plainTool("t2", "read_file", {
      meta: { kind: "read", path: "b.ts" },
    });
    const third = plainTool("t3", "edit_file", {
      meta: { kind: "edit", path: "b.ts" },
    });
    const entries = buildProcessEntries([
      narrativeStep("a1", "第一步"),
      first,
      narrativeStep("a2", "第二步"),
      second,
      third,
    ]);

    expect(entries.map((entry) => entry.kind)).toEqual([
      "message",
      "toolGroup",
      "message",
      "toolGroup",
    ]);
    const firstGroup = entries[1];
    const secondGroup = entries[3];
    expect(firstGroup?.kind === "toolGroup" ? firstGroup.tools : []).toEqual([
      first,
    ]);
    expect(
      secondGroup?.kind === "toolGroup" ? secondGroup.tools : [],
    ).toEqual([second, third]);
  });

  it("keeps reasoning-only turns visible instead of hiding them in an empty group", () => {
    const reasoning: AssistantMessage = {
      id: "r1",
      kind: "assistant",
      text: "",
      reasoning: "只思考不调用工具",
      streaming: false,
      createdAt: 0,
    };
    const entries = buildProcessEntries([reasoning]);
    expect(entries.map((entry) => entry.kind)).toEqual(["message"]);
  });

  it("does not surface orphan reasoning after stage text", () => {
    const narrative = narrativeStep("a1", "先更新任务清单");
    const reasoning: AssistantMessage = {
      id: "r1",
      kind: "assistant",
      text: "",
      reasoning: "只更新计划，不调用可见工具",
      streaming: false,
      createdAt: 0,
    };
    const todo = todoTool("todo-1", [
      { content: "整理结果", status: "in_progress" },
    ]);
    const entries = buildProcessEntries([narrative, reasoning, todo]);
    expect(entries.map((entry) => entry.kind)).toEqual(["message"]);
    const message = entries[0];
    expect(
      message?.kind === "message" && message.message.kind === "assistant"
        ? message.message.reasoning
        : undefined,
    ).toBeUndefined();
  });

  it("renders folded tool summaries between narrative answers", () => {
    const html = renderActivity(
      [
        narrativeStep("a1", "先检查工作区"),
        plainTool("t1", "run_command", { meta: { kind: "command" } }),
        plainTool("t2", "read_file", {
          meta: { kind: "read", path: "/workspace/a.ts" },
        }),
        narrativeStep("a2", "检查完成"),
        plainTool("t3", "edit_file", {
          meta: { kind: "edit", path: "/workspace/a.ts" },
        }),
      ],
      undefined,
      true,
    );

    expect(html).toContain("先检查工作区");
    expect(html).toContain("检查完成");
    expect(html).toContain("已查阅 1 项，已执行 1 命令");
    expect(html).toContain("已修改 1 文件");
    expect(html).not.toContain("运行命令");
    expect(html).not.toContain("读取文件");
    expect(html).toContain('aria-expanded="false"');
  });
});

describe("TurnActivity tool-step reasoning folding", () => {
  it("folds reasoning from a narrative tool step into the preceding tool group", () => {
    const start = narrativeStep("a1", "先检查工作区");
    const command = plainTool("t1", "run_command", {
      meta: { kind: "command" },
    });
    const interim = narrativeStep("a2", "中间汇报正文", {
      reasoning: "检查已完成，准备收尾",
    });
    const hiddenTodo = todoTool("todo-1", [
      { content: "整理结果", status: "in_progress" },
    ]);
    const finalReasoning: AssistantMessage = {
      id: "final__process",
      kind: "assistant",
      text: "",
      reasoning: "最终总结",
      streaming: false,
      createdAt: 0,
    };
    const entries = buildProcessEntries([
      start,
      command,
      interim,
      hiddenTodo,
      finalReasoning,
    ]);

    expect(entries.map((entry) => entry.kind)).toEqual([
      "message",
      "toolGroup",
      "message",
    ]);
    const group = entries[1];
    if (group?.kind !== "toolGroup") throw new Error("expected tool group");
    expect(group.messages.map((message) => message.id)).toEqual([
      "t1",
      "a2",
      "final__process",
    ]);
    expect(group.messages[1]).toMatchObject({
      text: "",
      reasoning: "检查已完成，准备收尾",
    });
    const narrative = entries[2];
    if (narrative?.kind !== "message") throw new Error("expected message");
    expect(narrative.message).toMatchObject({
      id: "a2",
      text: "中间汇报正文",
      reasoning: undefined,
    });
  });

  it("leaves narrative reasoning on the message when no tool group precedes it", () => {
    const narrative = narrativeStep("a1", "先说明思路", {
      reasoning: "先思考一下",
    });
    const entries = buildProcessEntries([narrative]);

    expect(entries).toHaveLength(1);
    const entry = entries[0];
    if (entry?.kind !== "message") throw new Error("expected message");
    expect(entry.message).toMatchObject({
      text: "先说明思路",
      reasoning: "先思考一下",
    });
  });
});

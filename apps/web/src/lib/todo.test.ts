import { describe, expect, it } from "vitest";
import type { TodoItem } from "@codefly/protocol";
import type { ToolMessage } from "./store.js";
import {
  latestTodoItems,
  todoActiveSummary,
  todoChipLabel,
  todoCounts,
  todoSnapshotForMessage,
  todoSummaryText,
} from "./todo.js";

function toolMessage(
  id: string,
  options: {
    metaTodos?: TodoItem[];
    argumentTodos?: TodoItem[];
    status?: ToolMessage["status"];
    args?: string;
  } = {},
): ToolMessage {
  const { metaTodos, argumentTodos, status = "complete", args } = options;
  return {
    id,
    kind: "tool",
    toolCallId: `call_${id}`,
    toolName: "todo_write",
    arguments:
      args ??
      (argumentTodos === undefined
        ? "{}"
        : JSON.stringify({ todos: argumentTodos })),
    content: "",
    status,
    createdAt: 0,
    meta: metaTodos === undefined ? undefined : { todos: metaTodos },
  };
}

describe("latestTodoItems", () => {
  it("uses the latest persisted snapshot", () => {
    const older: TodoItem[] = [{ content: "旧任务", status: "pending" }];
    const newer: TodoItem[] = [{ content: "新任务", status: "completed" }];
    expect(
      latestTodoItems([
        toolMessage("older", { metaTodos: older }),
        toolMessage("newer", { metaTodos: newer }),
      ]),
    ).toEqual(newer);
  });

  it("treats an empty snapshot as a cleared list", () => {
    const older: TodoItem[] = [{ content: "旧任务", status: "pending" }];
    expect(
      latestTodoItems([
        toolMessage("older", { metaTodos: older }),
        toolMessage("clear", { metaTodos: [] }),
      ]),
    ).toEqual([]);
  });

  it("prefers a newer running call's arguments over an older snapshot", () => {
    const older: TodoItem[] = [{ content: "旧任务", status: "pending" }];
    const newer: TodoItem[] = [{ content: "进行中任务", status: "in_progress" }];
    expect(
      latestTodoItems([
        toolMessage("older", { metaTodos: older }),
        toolMessage("newer", { argumentTodos: newer, status: "running" }),
      ]),
    ).toEqual(newer);
  });

  it("ignores failed calls instead of showing their arguments as a plan", () => {
    const older: TodoItem[] = [{ content: "有效任务", status: "in_progress" }];
    const invalid: TodoItem[] = [{ content: "无效任务", status: "pending" }];
    expect(
      latestTodoItems([
        toolMessage("older", { metaTodos: older }),
        toolMessage("failed", {
          argumentTodos: invalid,
          status: "error",
        }),
      ]),
    ).toEqual(older);
    expect(
      latestTodoItems([
        toolMessage("failed", { argumentTodos: invalid, status: "error" }),
      ]),
    ).toBeUndefined();
  });

  it("rejects argument fallbacks with unknown statuses or malformed JSON", () => {
    expect(
      latestTodoItems([
        toolMessage("bad-status", {
          args: JSON.stringify({
            todos: [{ content: "x", status: "bogus" }],
          }),
        }),
      ]),
    ).toBeUndefined();
    expect(
      latestTodoItems([toolMessage("bad-json", { args: "{not json" })]),
    ).toBeUndefined();
  });

  it("prefers persisted meta over arguments within the same message", () => {
    const fromArguments: TodoItem[] = [
      { content: "参数任务", status: "in_progress" },
    ];
    const persisted: TodoItem[] = [{ content: "持久化任务", status: "completed" }];
    expect(
      latestTodoItems([
        toolMessage("both", {
          metaTodos: persisted,
          argumentTodos: fromArguments,
        }),
      ]),
    ).toEqual(persisted);
  });
});

describe("todoSnapshotForMessage", () => {
  it("does not extract a snapshot from cancelled calls", () => {
    expect(
      todoSnapshotForMessage(
        toolMessage("cancelled", {
          argumentTodos: [{ content: "x", status: "pending" }],
          status: "cancelled",
        }),
      ),
    ).toBeUndefined();
  });
});

describe("todo summaries", () => {
  it("counts statuses and describes multiple in-progress items", () => {
    const todos: TodoItem[] = [
      { content: "完成项", status: "completed" },
      { content: "进行项 A", status: "in_progress" },
      { content: "进行项 B", status: "in_progress" },
      { content: "待办项", status: "pending" },
    ];
    expect(todoCounts(todos)).toEqual({
      total: 4,
      completed: 1,
      inProgress: 2,
      pending: 1,
    });
    expect(todoSummaryText(todos)).toBe("1 已完成 · 2 进行中 · 1 待处理");
    expect(todoActiveSummary(todos)).toBe("进行项 A 等 2 项进行中");
    expect(todoChipLabel(todos)).toBe("进行中 2 项 · 1/4");
    expect(todoSummaryText([])).toBe("已清空");
    expect(
      todoChipLabel([{ content: "完成项", status: "completed" }]),
    ).toBe("已完成 1/1");
  });
});


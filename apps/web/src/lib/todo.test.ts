import { describe, expect, it } from "vitest";
import type { TodoItem } from "@codefly/protocol";
import type { ChatMessage } from "./store.js";
import { latestTodoItems } from "./todo.js";

function toolMessage(
  id: string,
  metaTodos?: TodoItem[],
  argumentTodos?: TodoItem[],
): ChatMessage {
  return {
    id,
    kind: "tool",
    toolCallId: `call_${id}`,
    toolName: "todo_write",
    arguments:
      argumentTodos === undefined
        ? "{}"
        : JSON.stringify({ todos: argumentTodos }),
    content: "",
    status: "complete",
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
        toolMessage("older", older),
        toolMessage("newer", newer),
      ]),
    ).toEqual(newer);
  });

  it("treats an empty snapshot as a cleared list", () => {
    const older: TodoItem[] = [{ content: "旧任务", status: "pending" }];
    expect(
      latestTodoItems([toolMessage("older", older), toolMessage("clear", [])]),
    ).toEqual([]);
  });

  it("uses arguments only when no meta snapshot exists", () => {
    const fromArguments: TodoItem[] = [
      { content: "参数任务", status: "in_progress" },
    ];
    const persisted: TodoItem[] = [{ content: "持久化任务", status: "completed" }];
    expect(latestTodoItems([toolMessage("args", undefined, fromArguments)])).toEqual(
      fromArguments,
    );
    expect(
      latestTodoItems([
        toolMessage("args", undefined, fromArguments),
        toolMessage("meta", persisted, fromArguments),
      ]),
    ).toEqual(persisted);
  });
});

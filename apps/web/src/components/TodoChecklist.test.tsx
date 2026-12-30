import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TodoItem } from "@codefly/protocol";
import { TodoChecklist } from "./TodoChecklist.js";

describe("TodoChecklist accessibility", () => {
  it("exposes each item's status as text for screen readers", () => {
    const todos: TodoItem[] = [
      { content: "读代码", status: "completed" },
      { content: "写测试", status: "in_progress" },
      { content: "整理总结", status: "pending" },
    ];
    const html = renderToStaticMarkup(
      createElement(TodoChecklist, { todos }),
    );

    expect(html).toContain("已完成：");
    expect(html).toContain("进行中：");
    expect(html).toContain("待处理：");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("truncate");
    expect(html).toContain('title="读代码"');
  });

  it("marks highlighted items for update emphasis", () => {
    const todos: TodoItem[] = [
      { content: "旧任务", status: "completed" },
      { content: "新任务", status: "in_progress" },
    ];
    const html = renderToStaticMarkup(
      createElement(TodoChecklist, {
        todos,
        highlightedIndexes: new Set([1]),
      }),
    );

    expect(html.match(/data-todo-highlighted="true"/g)).toHaveLength(1);
    expect(html).toContain("data-todo-highlighted=\"true\"");
  });
});

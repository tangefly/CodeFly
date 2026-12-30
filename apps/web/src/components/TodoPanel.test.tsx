import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TodoItem } from "@codefly/protocol";
import { TodoPanel } from "./TodoPanel.js";

describe("TodoPanel", () => {
  it("renders nothing for an empty task list", () => {
    const html = renderToStaticMarkup(
      createElement(TodoPanel, { todos: [] }),
    );
    expect(html).toBe("");
  });

  it("shows a collapsed progress summary by default", () => {
    const todos: TodoItem[] = [
      { content: "读代码", status: "completed" },
      { content: "写测试", status: "in_progress" },
      { content: "整理总结", status: "pending" },
    ];
    const html = renderToStaticMarkup(
      createElement(TodoPanel, { todos }),
    );

    expect(html).toContain('data-todo-panel="true"');
    expect(html).toContain("任务");
    expect(html).toContain("1 已完成 · 1 进行中 · 1 待处理");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("读代码");
    expect(html).not.toContain("aria-controls");
  });
});

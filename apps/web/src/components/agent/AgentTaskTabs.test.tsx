import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentTask } from "@codefly/protocol";
import { AgentTaskTabs } from "./AgentTaskTabs.js";

const task: AgentTask = {
  id: "a_1",
  executionId: "e_1",
  rootSessionId: "s_root",
  parentSessionId: "s_root",
  childSessionId: "s_child",
  title: "测试子任务",
  status: "running",
  background: true,
  depth: 1,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe("AgentTaskTabs", () => {
  it("renders a selectable subagent tab with status and a close button", () => {
    const html = renderToStaticMarkup(
      createElement(AgentTaskTabs, {
        tasks: [task],
        selectedId: task.id,
        onSelect: () => undefined,
        onClose: () => undefined,
      }),
    );

    expect(html).toContain('role="tab"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("测试子任务");
    expect(html).toContain(`title="测试子任务 · 运行中 · ${task.id}"`);
    expect(html).toContain('aria-label="关闭 测试子任务"');
  });

  it("adds a short id suffix when several tabs share a title", () => {
    const second: AgentTask = {
      ...task,
      id: "a_abcdef12-0000-0000-0000-000000000000",
      executionId: "e_2",
      childSessionId: "s_child_2",
    };
    const html = renderToStaticMarkup(
      createElement(AgentTaskTabs, {
        tasks: [task, second],
        selectedId: task.id,
        onSelect: () => undefined,
        onClose: () => undefined,
      }),
    );

    expect(html).toContain(">#1<");
    expect(html).toContain("#abcdef");
  });
});

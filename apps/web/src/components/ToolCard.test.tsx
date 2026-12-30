import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ToolMessage } from "../lib/store.js";
import { ToolCard } from "./ToolCard.js";

function arxivMessage(status: ToolMessage["status"]): ToolMessage {
  return {
    id: "tool-1",
    kind: "tool",
    toolCallId: "call-1",
    toolName: "arxiv_search",
    arguments: "{}",
    content: status === "error" ? "arXiv search failed: unavailable" : "",
    status,
    createdAt: 0,
  };
}

describe("ToolCard disclosure", () => {
  it("collapses a failed arxiv search while keeping its error expandable", () => {
    const html = renderToStaticMarkup(
      createElement(ToolCard, { message: arxivMessage("error") }),
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("失败");
    expect(html).not.toContain("arXiv search failed: unavailable");
  });

  it("keeps a running arxiv search expanded", () => {
    const html = renderToStaticMarkup(
      createElement(ToolCard, { message: arxivMessage("running") }),
    );

    expect(html).toContain('aria-expanded="true"');
  });

  it("offers file tools an independent open-in-viewer action", () => {
    const message: ToolMessage = {
      id: "tool-file",
      kind: "tool",
      toolCallId: "call-file",
      toolName: "read_file",
      arguments: JSON.stringify({ path: "src/App.tsx" }),
      content: "const value = 1;",
      status: "complete",
      createdAt: 0,
      meta: { kind: "read", path: "/workspace/src/App.tsx" },
    };
    const html = renderToStaticMarkup(createElement(ToolCard, { message }));

    expect(html).toContain("在右侧查看");
    expect(html).toContain("复制工具输出");
  });

  it("offers image tool results an open-in-viewer action with an image icon", () => {
    const message: ToolMessage = {
      id: "tool-image",
      kind: "tool",
      toolCallId: "call-image",
      toolName: "read_image",
      arguments: JSON.stringify({ path: "/workspace/photo.png" }),
      content: "Read image",
      status: "complete",
      createdAt: 0,
      meta: {
        kind: "image",
        path: "/workspace/photo.png",
        imageDataUrl: "data:image/png;base64,AA==",
      },
    };
    const html = renderToStaticMarkup(createElement(ToolCard, { message }));

    expect(html).toContain("在右侧查看");
    expect(html).toContain('data-file-type="image"');
  });

  it("renders a delegated agent task card", () => {
    const task = {
      id: "a_1",
      executionId: "e_1",
      rootSessionId: "s_root",
      parentSessionId: "s_root",
      childSessionId: "s_child",
      title: "测试子任务",
      status: "completed" as const,
      background: true,
      depth: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const message: ToolMessage = {
      id: "tool-agent",
      kind: "tool",
      toolCallId: "call-agent",
      toolName: "spawn_agent",
      arguments: JSON.stringify({ prompt: "hello" }),
      content: "子任务已创建",
      status: "complete",
      createdAt: 0,
      meta: {
        kind: "agent",
        taskId: task.id,
        childSessionId: task.childSessionId,
        agentStatus: task.status,
        data: task,
      },
    };
    const html = renderToStaticMarkup(createElement(ToolCard, { message }));
    expect(html).toContain("测试子任务");
    expect(html).toContain("a_1");
    expect(html).toContain('aria-expanded="false"');
  });

  it("renders scholarly search results with venue and DOI", () => {
    const message: ToolMessage = {
      id: "tool-2",
      kind: "tool",
      toolCallId: "call-2",
      toolName: "scholar_search",
      arguments: "{}",
      content: "",
      status: "running",
      createdAt: 0,
      progress: "正在检索多个学术来源…",
      meta: {
        kind: "scholar",
        query: "retrieval",
        resultCount: 1,
        data: {
          results: [
            {
              title: "Conference Paper on Retrieval",
              authors: ["Ada Lovelace"],
              abstract: "A conference paper.",
              publishedAt: "2024-12-10",
              venue: "NeurIPS",
              venueType: "conference",
              doi: "10.5555/conf.rag",
              arxivId: null,
              pdfUrl: "https://example.org/paper.pdf",
              absUrl: "https://doi.org/10.5555/conf.rag",
              citationCount: 12,
              categories: ["Computer Science"],
              primaryCategory: null,
              comment: null,
              journalRef: null,
              semanticScholarId: null,
              openAlexId: null,
              sources: ["crossref"],
            },
          ],
          errors: [],
        },
      },
    };
    const html = renderToStaticMarkup(createElement(ToolCard, { message }));
    expect(html).toContain("Conference Paper on Retrieval");
    expect(html).toContain("NeurIPS");
    expect(html).toContain("10.5555/conf.rag");
    expect(html).toContain("引用 12");
  });

  it("summarizes a cleared task list without a blank disclosure", () => {
    const message: ToolMessage = {
      id: "tool-todo-clear",
      kind: "tool",
      toolCallId: "call-todo-clear",
      toolName: "todo_write",
      arguments: JSON.stringify({ todos: [] }),
      content: "",
      status: "complete",
      createdAt: 0,
      meta: { kind: "todo", todos: [] },
    };
    const html = renderToStaticMarkup(createElement(ToolCard, { message }));

    expect(html).toContain("已清空");
    expect(html).not.toContain("aria-expanded");
  });

  it("keeps failed todo_write calls from becoming a phantom plan", () => {
    const message: ToolMessage = {
      id: "tool-todo-error",
      kind: "tool",
      toolCallId: "call-todo-error",
      toolName: "todo_write",
      arguments: JSON.stringify({
        todos: [{ content: "坏任务", status: "bogus" }],
      }),
      content: "todos[0].status: invalid enum value",
      status: "error",
      createdAt: 0,
      meta: { kind: "todo" },
    };
    const html = renderToStaticMarkup(createElement(ToolCard, { message }));

    expect(html).toContain("todos[0].status: invalid enum value");
    expect(html).not.toContain("坏任务");
    expect(html).not.toContain("已清空");
  });
});

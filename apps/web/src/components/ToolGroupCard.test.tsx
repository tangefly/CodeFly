import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AssistantMessage, ChatMessage, ToolMessage } from "../lib/store.js";
import { ToolGroupCard } from "./ToolGroupCard.js";

const command: ToolMessage = {
  id: "t1",
  kind: "tool",
  toolCallId: "call-1",
  toolName: "run_command",
  arguments: JSON.stringify({ command: "npm test" }),
  content: "ok",
  status: "complete",
  createdAt: 0,
  meta: { kind: "command" },
};

const read: ToolMessage = {
  id: "t2",
  kind: "tool",
  toolCallId: "call-2",
  toolName: "read_file",
  arguments: JSON.stringify({ path: "a.ts" }),
  content: "code",
  status: "complete",
  createdAt: 0,
  meta: { kind: "read", path: "a.ts" },
};

const reasoning: AssistantMessage = {
  id: "r1",
  kind: "assistant",
  text: "",
  reasoning: "先运行测试再阅读文件",
  streaming: false,
  createdAt: 0,
};

describe("ToolGroupCard", () => {
  it("shows a collapsed summary while hiding individual tool rows", () => {
    const messages: ChatMessage[] = [reasoning, command, read];
    const html = renderToStaticMarkup(
      createElement(ToolGroupCard, { messages }),
    );

    expect(html).toContain("已查阅 1 项，已执行 1 命令");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("运行命令");
    expect(html).not.toContain("读取文件");
    expect(html).not.toContain("先运行测试再阅读文件");
  });
});

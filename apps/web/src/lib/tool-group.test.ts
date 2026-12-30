import { describe, expect, it } from "vitest";
import type { ToolMessage } from "./store.js";
import {
  summarizeToolGroup,
  toolGroupIconKind,
  toolGroupStats,
} from "./tool-group.js";

function tool(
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

describe("tool group summary", () => {
  it("summarizes lookups, commands, and unique modified files", () => {
    const tools = [
      tool("1", "read_file", { meta: { kind: "read", path: "a.ts" } }),
      tool("2", "list_files", { meta: { kind: "list", path: "." } }),
      tool("3", "run_command", { meta: { kind: "command" } }),
      tool("4", "edit_file", { meta: { kind: "edit", path: "a.ts" } }),
      tool("5", "write_file", { meta: { kind: "write", path: "a.ts" } }),
      tool("6", "apply_patch", { meta: { kind: "patch", filesChanged: 2 } }),
    ];
    expect(toolGroupStats(tools)).toMatchObject({
      lookups: 2,
      commands: 1,
      modifiedFiles: 3,
    });
    expect(summarizeToolGroup(tools)).toBe(
      "已查阅 2 项，已执行 1 命令，已修改 3 文件",
    );
  });

  it("reports failures and less common tool categories", () => {
    const tools = [
      tool("1", "run_command", {
        status: "error",
        meta: { kind: "command" },
      }),
      tool("2", "ask_user_question", { meta: { kind: "question" } }),
      tool("3", "spawn_agent", { meta: { kind: "agent" } }),
      tool("4", "some_custom_tool"),
    ];
    expect(summarizeToolGroup(tools)).toBe(
      "已执行 1 命令，已委派 1 项，已询问 1 次，其他 1 项",
    );
    expect(summarizeToolGroup(tools)).not.toContain("失败");
  });

  it("picks an icon category from the tool mix", () => {
    expect(
      toolGroupIconKind([
        tool("1", "run_command", { meta: { kind: "command" } }),
      ]),
    ).toBe("command");
    expect(
      toolGroupIconKind([
        tool("1", "run_command", { meta: { kind: "command" } }),
        tool("2", "edit_file", { meta: { kind: "edit", path: "a.ts" } }),
      ]),
    ).toBe("edit");
    expect(
      toolGroupIconKind([
        tool("1", "read_file", { meta: { kind: "read", path: "a.ts" } }),
      ]),
    ).toBe("general");
    expect(summarizeToolGroup([])).toBe("");
  });
});

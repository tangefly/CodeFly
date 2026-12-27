import { describe, expect, it } from "vitest";
import type { LlmChatMessage } from "../src/llm/client.js";
import {
  PRUNE_MARKER,
  compactHistory,
  resolveHistoryBudgetTokens,
} from "../src/llm/history-budget.js";
import { estimateMessageTokens } from "../src/llm/tokens.js";

const TOOLS = new Set(["web_search", "paper_read"]);

function toolCall(id: string, name: string): LlmChatMessage {
  return {
    role: "assistant",
    content: null,
    tool_calls: [
      { id, type: "function", function: { name, arguments: "{}" } },
    ],
  };
}

function toolResult(id: string, content: string): LlmChatMessage {
  return { role: "tool", tool_call_id: id, content };
}

function totalTokens(messages: readonly LlmChatMessage[]): number {
  return messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}

describe("resolveHistoryBudgetTokens", () => {
  it("derives the budget from the model window, output reserve and overhead", () => {
    expect(
      resolveHistoryBudgetTokens({
        contextWindow: 1_000_000,
        maxTokens: 256_000,
      }),
    ).toBe(750_000);
    expect(
      resolveHistoryBudgetTokens({
        contextWindow: 1_000_000,
        maxTokens: 256_000,
        overheadTokens: 5_000,
      }),
    ).toBe(745_000);
  });

  it("scales across small and large context windows", () => {
    expect(
      resolveHistoryBudgetTokens({
        contextWindow: 128_000,
        maxTokens: 64_000,
      }),
    ).toBe(96_000);
    expect(
      resolveHistoryBudgetTokens({
        contextWindow: 8_000,
        maxTokens: 8_000,
      }),
    ).toBe(6_000);
    const small = resolveHistoryBudgetTokens({
      contextWindow: 32_000,
      maxTokens: null,
    });
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(32_000);
  });
});

describe("compactHistory", () => {
  it("does not touch history below the budget", () => {
    const messages: LlmChatMessage[] = [
      { role: "user", content: "hi" },
      toolCall("c1", "paper_read"),
      toolResult("c1", "x".repeat(10_000)),
    ];
    expect(
      compactHistory(messages, {
        budgetTokens: totalTokens(messages) + 100,
        compactableTools: TOOLS,
      }),
    ).toBe(messages);
  });

  it("compresses older results while protecting the recent working tail", () => {
    const long = "x".repeat(30_000);
    const messages: LlmChatMessage[] = [
      { role: "user", content: "search" },
      toolCall("c1", "web_search"),
      toolResult("c1", long),
      toolCall("c2", "web_search"),
      toolResult("c2", long),
      toolCall("c3", "web_search"),
      toolResult("c3", long),
    ];
    const budgetTokens = Math.floor(totalTokens(messages) * 0.5);
    const compacted = compactHistory(messages, {
      budgetTokens,
      compactableTools: TOOLS,
    });
    expect(compacted).not.toBe(messages);
    expect(totalTokens(compacted)).toBeLessThanOrEqual(budgetTokens);
    const tools = compacted.filter((message) => message.role === "tool");
    // Older results are progressively compressed...
    expect(String(tools[0]?.content)).toContain(PRUNE_MARKER);
    expect(String(tools[1]?.content)).toContain(PRUNE_MARKER);
    const lengths = tools.map((tool) => String(tool.content).length);
    expect(lengths[0]).toBeLessThanOrEqual(lengths[1]!);
    // ...while the newest tail stays verbatim when older compression suffices.
    expect(tools[2]?.content).toBe(long);
    // Original messages are never mutated: compaction is provider-facing only.
    expect(messages[2]?.content).toBe(long);
  });

  it("drops stale reasoning before touching tool results", () => {
    const messages: LlmChatMessage[] = [
      { role: "user", content: "hi" },
      {
        role: "assistant",
        content: null,
        reasoning_content: "r".repeat(3_000),
        tool_calls: [
          {
            id: "c1",
            type: "function",
            function: { name: "web_search", arguments: "{}" },
          },
        ],
      },
      toolResult("c1", "short output"),
    ];
    const compacted = compactHistory(messages, {
      budgetTokens: 100,
      compactableTools: TOOLS,
    });
    const assistant = compacted.find((message) => message.role === "assistant");
    expect(assistant?.reasoning_content).toBeUndefined();
    expect(compacted.find((message) => message.role === "tool")?.content).toBe(
      "short output",
    );
  });

  it("force mode minimizes every compactable result even under a huge budget", () => {
    const messages: LlmChatMessage[] = [
      { role: "user", content: "turn" },
      toolCall("c1", "web_search"),
      toolResult("c1", "a".repeat(10_000)),
      toolCall("c2", "web_search"),
      toolResult("c2", "b".repeat(10_000)),
    ];
    const compacted = compactHistory(messages, {
      budgetTokens: 1_000_000,
      compactableTools: TOOLS,
      force: true,
    });
    const tools = compacted.filter((message) => message.role === "tool");
    expect(tools).toHaveLength(2);
    for (const tool of tools) {
      expect(String(tool.content)).toContain("Older tool output omitted");
      expect(String(tool.content)).not.toContain("aaaa");
    }
  });

  it("keeps pinned context and the latest user while dropping stale turns", () => {
    const messages: LlmChatMessage[] = [
      { role: "system", content: "SYS" },
      { role: "user", content: "<runtime_context> pinned" },
      { role: "user", content: "old question" },
      toolCall("c_old", "web_search"),
      toolResult("c_old", "x".repeat(5_000)),
      { role: "assistant", content: "old answer" },
      { role: "user", content: "current question" },
      toolCall("c_new", "web_search"),
      toolResult("c_new", "new result"),
    ];
    const pinned = [messages[0]!, messages[1]!, messages[6]!];
    const compacted = compactHistory(messages, {
      budgetTokens: totalTokens(pinned),
      compactableTools: TOOLS,
      pinnedPrefix: 2,
    });
    expect(compacted[0]).toBe(messages[0]);
    expect(compacted[1]).toBe(messages[1]);
    expect(
      compacted.some(
        (message) => message.role === "user" && message.content === "current question",
      ),
    ).toBe(true);
    expect(
      compacted.some(
        (message) => message.role === "user" && message.content === "old question",
      ),
    ).toBe(false);
    expect(
      compacted.some((message) => message.content === "old answer"),
    ).toBe(false);
  });

  it("compacts older chat text while preserving the latest user message", () => {
    const oldQuestion = `old question ${"q".repeat(3_000)}`;
    const oldAnswer = `old answer ${"a".repeat(3_000)}`;
    const messages: LlmChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "user", content: oldQuestion },
      { role: "assistant", content: oldAnswer },
      { role: "user", content: "new question" },
    ];
    const budgetTokens = Math.floor(totalTokens(messages) * 0.5);
    const compacted = compactHistory(messages, {
      budgetTokens,
      pinnedPrefix: 1,
    });
    expect(
      compacted.at(-1)?.role === "user" &&
        compacted.at(-1)?.content === "new question",
    ).toBe(true);
    const compactedText = compacted
      .filter((message) => message.role !== "system")
      .map((message) => String(message.content ?? ""))
      .join("\n");
    expect(compactedText).toContain("omitted from model context");
    expect(totalTokens(compacted)).toBeLessThanOrEqual(budgetTokens);
  });
});

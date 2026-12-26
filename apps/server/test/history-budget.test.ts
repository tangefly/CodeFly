import { describe, expect, it } from "vitest";
import type { LlmChatMessage } from "../src/llm/client.js";
import {
  PRUNE_MARKER,
  compactToolHistory,
  pruneToolText,
  resolveHistoryBudgetChars,
} from "../src/llm/history-budget.js";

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

describe("resolveHistoryBudgetChars", () => {
  it("derives a window-aware ceiling that reserves output and headroom", () => {
    // 1M window, 256K output: reserve is capped at 8% (80K), headroom 13K.
    // threshold = min(1M * 0.8, 1M - 80K - 13K) = 800K tokens.
    // Conservative 2 chars/token => 1.6M chars.
    expect(
      resolveHistoryBudgetChars({
        contextWindow: 1_000_000,
        maxTokens: 256_000,
      }),
    ).toBe(1_600_000);
  });

  it("clamps an explicit budget to the model ceiling", () => {
    expect(
      resolveHistoryBudgetChars({
        configuredChars: 160_000,
        contextWindow: 1_000_000,
        maxTokens: 256_000,
      }),
    ).toBe(160_000);
    expect(
      resolveHistoryBudgetChars({
        configuredChars: 300_000,
        contextWindow: 128_000,
        maxTokens: 64_000,
      }),
    ).toBe(188_400);
  });

  it("keeps a usable budget for very small windows", () => {
    const budget = resolveHistoryBudgetChars({
      contextWindow: 8_000,
      maxTokens: 8_000,
    });
    expect(budget).toBeGreaterThan(0);
    expect(budget).toBeLessThan(8_000);
  });
});

describe("pruneToolText", () => {
  it("keeps the head and tail around a marker", () => {
    const text = "a".repeat(4_000) + "b".repeat(4_000) + "c".repeat(4_000);
    const pruned = pruneToolText(text, {
      thresholdChars: 8_192,
      headChars: 4_096,
      tailChars: 1_024,
    });
    expect(pruned).not.toBeNull();
    expect(pruned).toContain(PRUNE_MARKER);
    expect(Array.from(pruned!).length).toBe(4_096 + Array.from(PRUNE_MARKER).length + 1_024);
    expect(pruned!.startsWith("a")).toBe(true);
    expect(pruned!.endsWith("c".repeat(1_024))).toBe(true);
  });

  it("leaves short results untouched", () => {
    expect(pruneToolText("short")).toBeNull();
  });
});

describe("compactToolHistory", () => {
  it("does not touch history below the budget", () => {
    const messages: LlmChatMessage[] = [
      { role: "user", content: "hi" },
      toolCall("c1", "paper_read"),
      toolResult("c1", "x".repeat(10_000)),
    ];
    expect(compactToolHistory(messages, { budgetChars: 20_000, compactableTools: TOOLS })).toBe(
      messages,
    );
  });

  it("middle-prunes oversized current-turn results before stubbing", () => {
    const messages: LlmChatMessage[] = [
      { role: "user", content: "search" },
      toolCall("c1", "web_search"),
      toolResult("c1", "x".repeat(10_000)),
      toolCall("c2", "web_search"),
      toolResult("c2", "y".repeat(10_000)),
    ];
    const compacted = compactToolHistory(messages, {
      budgetChars: 12_000,
      compactableTools: TOOLS,
    });
    const tools = compacted.filter((message) => message.role === "tool");
    expect(String(tools[0]?.content)).toContain(PRUNE_MARKER);
    expect(String(tools[1]?.content)).toContain(PRUNE_MARKER);
    expect(String(tools[0]?.content)).not.toContain("Older tool output omitted");
  });

  it("stubs older turns and keeps the newest two current-turn results", () => {
    const messages: LlmChatMessage[] = [
      { role: "user", content: "turn one" },
      toolCall("old", "web_search"),
      toolResult("old", "a".repeat(10_000)),
      { role: "assistant", content: "answer one" },
      { role: "user", content: "turn two" },
      toolCall("c1", "web_search"),
      toolResult("c1", "b".repeat(10_000)),
      toolCall("c2", "web_search"),
      toolResult("c2", "c".repeat(10_000)),
      toolCall("c3", "web_search"),
      toolResult("c3", "d".repeat(10_000)),
    ];
    const compacted = compactToolHistory(messages, {
      budgetChars: 2_000,
      compactableTools: TOOLS,
    });
    const tools = compacted.filter((message) => message.role === "tool");
    // Older turn is fully stubbed; of the current turn only the newest two stay
    // (middle-pruned), while the third-oldest is stubbed.
    expect(String(tools[0]?.content)).toContain("Older tool output omitted");
    expect(String(tools[1]?.content)).toContain("Older tool output omitted");
    expect(String(tools[2]?.content)).toContain(PRUNE_MARKER);
    expect(String(tools[3]?.content)).toContain(PRUNE_MARKER);
  });

  it("force mode stubs every compactable result for overflow recovery", () => {
    const messages: LlmChatMessage[] = [
      { role: "user", content: "turn" },
      toolCall("c1", "web_search"),
      toolResult("c1", "a".repeat(10_000)),
      toolCall("c2", "web_search"),
      toolResult("c2", "b".repeat(10_000)),
    ];
    const compacted = compactToolHistory(messages, {
      budgetChars: 1_000_000,
      compactableTools: TOOLS,
      keepRecent: 0,
      force: true,
    });
    const tools = compacted.filter((message) => message.role === "tool");
    for (const tool of tools) {
      expect(String(tool.content)).toContain("Older tool output omitted");
    }
  });

  it("counts reasoning and tool arguments against the budget", () => {
    const messages: LlmChatMessage[] = [
      { role: "user", content: "hi" },
      {
        role: "assistant",
        content: "ok",
        reasoning_content: "r".repeat(5_000),
      },
      toolCall("c1", "web_search"),
      toolResult("c1", "x".repeat(5_000)),
      toolCall("c2", "web_search"),
      toolResult("c2", "y".repeat(5_000)),
      toolCall("c3", "web_search"),
      toolResult("c3", "z".repeat(5_000)),
    ];
    // Without the 5K reasoning block the content alone is under 16K, so the
    // oldest result would stay untouched. Counting reasoning pushes over the
    // budget and stubs it while the newest two stay intact.
    const compacted = compactToolHistory(messages, {
      budgetChars: 16_000,
      compactableTools: TOOLS,
    });
    const tools = compacted.filter((message) => message.role === "tool");
    expect(String(tools[0]?.content)).toContain("Older tool output omitted");
    expect(tools[1]?.content).toBe("y".repeat(5_000));
    expect(tools[2]?.content).toBe("z".repeat(5_000));
  });
});

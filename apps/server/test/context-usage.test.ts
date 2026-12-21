import { describe, expect, it } from "vitest";
import type { LlmChatMessage, LlmToolDefinition } from "../src/llm/client.js";
import {
  estimateContextBreakdown,
  withContextBreakdown,
} from "../src/llm/context-usage.js";

const tools: LlmToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a file",
      parameters: { type: "object", properties: {} },
    },
  },
];

describe("estimateContextBreakdown", () => {
  it("splits system, tools and messages with the char/3 heuristic", () => {
    const messages: LlmChatMessage[] = [
      { role: "system", content: "abcdef" },
      { role: "user", content: "hello" },
      {
        role: "assistant",
        content: "ok",
        tool_calls: [
          {
            id: "c1",
            type: "function",
            function: { name: "read", arguments: '{"path":"a"}' },
          },
        ],
      },
    ];

    const breakdown = estimateContextBreakdown(messages, tools);

    expect(breakdown.systemTokens).toBe(2);
    expect(breakdown.toolsTokens).toBe(Math.ceil(JSON.stringify(tools).length / 3));
    expect(breakdown.messageTokens).toBeGreaterThan(0);
  });

  it("leaves usage untouched when the provider reported none", () => {
    expect(withContextBreakdown(undefined, [], [])).toBeUndefined();
  });

  it("attaches a breakdown to provider usage", () => {
    const usage = withContextBreakdown(
      { promptTokens: 10, completionTokens: 2 },
      [{ role: "system", content: "abcdef" }],
      [],
    );

    expect(usage).toMatchObject({
      promptTokens: 10,
      completionTokens: 2,
      contextBreakdown: { systemTokens: 2, toolsTokens: 0, messageTokens: 0 },
    });
  });
});

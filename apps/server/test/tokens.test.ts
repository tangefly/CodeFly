import { describe, expect, it } from "vitest";
import { estimateTokens } from "../src/llm/tokens.js";

describe("estimateTokens", () => {
  it("estimates ASCII prose at four characters per token", () => {
    expect(estimateTokens("a".repeat(4_000))).toBe(1_000);
  });

  it("keeps CJK/wide characters at one token each", () => {
    expect(estimateTokens("你好".repeat(100))).toBe(200);
    expect(estimateTokens("你好abc")).toBe(3);
  });
});

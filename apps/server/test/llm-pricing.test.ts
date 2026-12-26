import { describe, expect, it } from "vitest";
import {
  DEEPSEEK_FLASH_PRICING,
  DEEPSEEK_V4_PRO_PRICING,
} from "@codefly/protocol";
import { computeMessageCost, isPeakTime } from "../src/llm/pricing.js";

describe("isPeakTime", () => {
  // 2026-12-09 is a Wednesday.
  it("applies DeepSeek peak windows in Beijing time", () => {
    expect(isPeakTime(new Date("2026-12-09T01:00:00Z"), "deepseek-cn")).toBe(
      true,
    ); // 09:00
    expect(isPeakTime(new Date("2026-12-09T03:59:00Z"), "deepseek-cn")).toBe(
      true,
    ); // 11:59
    expect(isPeakTime(new Date("2026-12-09T04:00:00Z"), "deepseek-cn")).toBe(
      false,
    ); // 12:00
    expect(isPeakTime(new Date("2026-12-09T06:00:00Z"), "deepseek-cn")).toBe(
      true,
    ); // 14:00
    expect(isPeakTime(new Date("2026-12-09T09:59:00Z"), "deepseek-cn")).toBe(
      true,
    ); // 17:59
    expect(isPeakTime(new Date("2026-12-09T10:00:00Z"), "deepseek-cn")).toBe(
      false,
    ); // 18:00
    expect(isPeakTime(new Date("2026-12-09T00:59:00Z"), "deepseek-cn")).toBe(
      false,
    ); // 08:59
  });

  it("treats weekends and statutory holidays as off-peak", () => {
    // Saturday 10:00 Beijing.
    expect(isPeakTime(new Date("2026-12-12T02:00:00Z"), "deepseek-cn")).toBe(
      false,
    );
    // Thursday 10:00 Beijing, but National Day.
    expect(isPeakTime(new Date("2026-10-01T02:00:00Z"), "deepseek-cn")).toBe(
      false,
    );
  });
});

describe("computeMessageCost", () => {
  const peak = new Date("2026-12-09T02:00:00Z"); // Wednesday 10:00 Beijing
  const offPeak = new Date("2026-12-09T04:00:00Z"); // Wednesday 12:00 Beijing

  it("charges peak and off-peak rates with cache pricing", () => {
    const usage = {
      promptTokens: 1_000_000,
      cachedTokens: 1_000_000,
      completionTokens: 1_000_000,
    };
    expect(computeMessageCost(DEEPSEEK_FLASH_PRICING, usage, peak)).toEqual({
      amount: 8.04,
      currency: "CNY",
    });
    expect(computeMessageCost(DEEPSEEK_FLASH_PRICING, usage, offPeak)).toEqual({
      amount: 4.02,
      currency: "CNY",
    });
  });

  it("prices DeepSeek V4 Pro with peak/off-peak and cache rates", () => {
    const usage = {
      promptTokens: 1_000_000,
      cachedTokens: 1_000_000,
      completionTokens: 1_000_000,
    };
    expect(computeMessageCost(DEEPSEEK_V4_PRO_PRICING, usage, peak)).toEqual({
      amount: 27.3,
      currency: "CNY",
    });
    expect(computeMessageCost(DEEPSEEK_V4_PRO_PRICING, usage, offPeak)).toEqual({
      amount: 13.65,
      currency: "CNY",
    });
  });

  it("bills uncached input and output tokens", () => {
    expect(
      computeMessageCost(
        DEEPSEEK_FLASH_PRICING,
        { promptTokens: 1_000_000, completionTokens: 0 },
        peak,
      ),
    ).toEqual({ amount: 2, currency: "CNY" });
  });

  it("copes with missing usage and unpriced models", () => {
    expect(computeMessageCost(DEEPSEEK_FLASH_PRICING, undefined, peak)).toBeNull();
    expect(computeMessageCost(null, { promptTokens: 10 }, peak)).toBeNull();
    expect(
      computeMessageCost(DEEPSEEK_FLASH_PRICING, { totalTokens: 10 }, peak),
    ).toBeNull();
  });
});

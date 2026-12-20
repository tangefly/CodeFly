import { describe, expect, it } from "vitest";
import { parseCapacity } from "./llm-capacity.js";

describe("parseCapacity", () => {
  it("parses plain token counts and decimal K/M suffixes", () => {
    expect(parseCapacity("1048576", 1)).toBe(1048576);
    expect(parseCapacity("256k", 1)).toBe(256000);
    expect(parseCapacity("256K", 1)).toBe(256000);
    expect(parseCapacity(" 256k ", 1)).toBe(256000);
    expect(parseCapacity("1M", 1)).toBe(1000000);
    expect(parseCapacity("1.5k", 1)).toBe(1500);
  });

  it("uses the supplied default for blank input", () => {
    expect(parseCapacity("", 256000)).toBe(256000);
    expect(parseCapacity("  ", 1048576)).toBe(1048576);
  });

  it("rejects invalid or non-positive capacities", () => {
    for (const value of ["abc", "12tokens", "-1", "0", "1.5", "1e3"]) {
      expect(Number.isNaN(parseCapacity(value, 1))).toBe(true);
    }
  });
});

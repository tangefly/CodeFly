import { describe, expect, it } from "vitest";
import { SessionRunLock } from "../src/llm/run-lock.js";

describe("SessionRunLock execution fencing", () => {
  it("does not let an old execution cancel or release a newer run", () => {
    const lock = new SessionRunLock();
    lock.acquire("s1", "agent", "e_1");
    lock.release("s1", "e_2");
    expect(lock.isBusy("s1")).toBe(true);
    expect(lock.cancel("s1", "e_2")).toBeNull();
    expect(lock.isBusy("s1")).toBe(true);
    lock.release("s1", "e_1");
    expect(lock.isBusy("s1")).toBe(false);
  });
});

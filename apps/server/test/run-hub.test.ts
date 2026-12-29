import { describe, expect, it } from "vitest";
import { RunHub, type RunEventFrame } from "../src/llm/run-hub.js";

describe("RunHub", () => {
  it("replays buffered events to late subscribers and keeps streaming", () => {
    const hub = new RunHub();
    const channel = hub.begin("s1", "paper", () => undefined);
    channel.emit({ type: "agent.started", userMessage: {} as never });
    channel.emit({ type: "agent.delta", messageId: "m1", data: "hello" });

    const frames: RunEventFrame[] = [];
    let ended = false;
    const unsubscribe = channel.subscribe((frame) => {
      if (frame === null) ended = true;
      else frames.push(frame);
    });

    expect(frames.map((frame) => frame.event.type)).toEqual([
      "agent.started",
      "agent.delta",
    ]);
    expect(frames[1]?.seq).toBe(2);

    channel.emit({ type: "agent.delta", messageId: "m1", data: " world" });
    expect(frames).toHaveLength(3);
    expect(frames[2]).toMatchObject({
      seq: 3,
      event: { type: "agent.delta", data: " world" },
    });

    channel.finish();
    expect(ended).toBe(true);
    expect(hub.get("s1")).toBeNull();
    expect(hub.list()).toEqual([]);
    unsubscribe();

    // Late subscribers immediately see the end of a finished channel.
    let lateEnded = false;
    channel.subscribe((frame) => {
      if (frame === null) lateEnded = true;
    });
    expect(lateEnded).toBe(true);
  });

  it("tracks active runs by kind and rejects a duplicate session", () => {
    const hub = new RunHub();
    hub.begin("s1", "agent", () => undefined);

    expect(hub.kind("s1")).toBe("agent");
    expect(hub.list()).toEqual([{ sessionId: "s1", kind: "agent" }]);
    expect(() => hub.begin("s1", "agent", () => undefined)).toThrowError(
      /当前会话正在执行回合/,
    );
  });

  it("aborts a run after the idle grace period when no reader remains", async () => {
    const hub = new RunHub(15);
    let aborted = false;
    const channel = hub.begin("s1", "chat", () => {
      aborted = true;
    });
    const unsubscribe = channel.subscribe(() => undefined);
    unsubscribe();

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(aborted).toBe(true);
    channel.finish();

    let secondAborted = false;
    const second = hub.begin("s2", "chat", () => {
      secondAborted = true;
    });
    const detach = second.subscribe(() => undefined);
    detach();
    // Reattaching inside the grace window keeps the run alive.
    const reattach = second.subscribe(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(secondAborted).toBe(false);
    reattach();
    second.finish();
  });

  it("keeps background runs alive after their reader detaches", async () => {
    const hub = new RunHub(10);
    let aborted = false;
    const channel = hub.begin(
      "child",
      "agent",
      () => {
        aborted = true;
      },
      { background: true, executionId: "e_1" },
    );
    const unsubscribe = channel.subscribe(() => undefined);
    unsubscribe();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(aborted).toBe(false);
    expect(hub.list()).toEqual([
      { sessionId: "child", kind: "agent", executionId: "e_1" },
    ]);
    channel.finish();
  });
});

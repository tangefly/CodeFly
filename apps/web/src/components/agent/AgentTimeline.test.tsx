import { describe, expect, it } from "vitest";
import type { AssistantMessage, ChatMessage } from "../../lib/store.js";
import {
  buildTimeline,
  shouldShowPendingProcess,
} from "./AgentTimeline.js";

const userMessage: ChatMessage = {
  id: "u1",
  kind: "user",
  text: "hello",
  createdAt: 1,
};

const blankStreamingAssistant: AssistantMessage = {
  id: "a1",
  kind: "assistant",
  text: "",
  streaming: true,
  createdAt: 2,
};

const streamingAnswer: AssistantMessage = {
  ...blankStreamingAssistant,
  id: "a2",
  text: "partial answer",
};

describe("AgentTimeline pending process", () => {
  it("drops the empty streaming assistant placeholder so the pending row shows", () => {
    const timeline = buildTimeline([userMessage, blankStreamingAssistant]);
    expect(timeline).toHaveLength(1);
    expect(timeline[0]).toMatchObject({ kind: "message", message: userMessage });
  });

  it("shows a pending process row after a freshly sent user message", () => {
    const timeline = buildTimeline([userMessage, blankStreamingAssistant]);
    expect(
      shouldShowPendingProcess({
        busy: true,
        last: timeline[timeline.length - 1],
        anchoredLastTurnId: null,
      }),
    ).toBe(true);
  });

  it("does not duplicate the row once a live turn exists", () => {
    const timeline = buildTimeline([
      userMessage,
      {
        id: "a1",
        kind: "assistant",
        text: "",
        reasoning: "thinking",
        streaming: true,
        createdAt: 2,
      },
      {
        id: "t1",
        kind: "tool",
        toolCallId: "c1",
        toolName: "web_search",
        arguments: "{}",
        content: "",
        status: "running",
        createdAt: 3,
      },
    ]);
    const last = timeline[timeline.length - 1];
    expect(last?.kind).toBe("turn");
    expect(
      shouldShowPendingProcess({
        busy: true,
        last,
        anchoredLastTurnId: null,
      }),
    ).toBe(false);
  });

  it("hides the pending row once final answer text streams directly", () => {
    const timeline = buildTimeline([userMessage, streamingAnswer]);
    expect(
      shouldShowPendingProcess({
        busy: true,
        last: timeline[timeline.length - 1],
        anchoredLastTurnId: null,
      }),
    ).toBe(false);
  });

  it("covers the gap before the new user message event arrives", () => {
    const previousTimeline = buildTimeline([
      userMessage,
      { ...streamingAnswer, streaming: false },
    ]);
    const last = previousTimeline[previousTimeline.length - 1];
    const anchoredLastTurnId = last?.kind === "turn" ? last.id : null;
    expect(
      shouldShowPendingProcess({
        busy: true,
        last,
        anchoredLastTurnId,
      }),
    ).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import type { AssistantMessage, ChatMessage } from "../../lib/store.js";
import {
  buildTimeline,
  resolveBusyAnchor,
  shouldShowPendingProcess,
  type TimelineCache,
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

  it("keeps the live timer row while final answer text streams directly", () => {
    const timeline = buildTimeline([userMessage, streamingAnswer]);
    expect(
      shouldShowPendingProcess({
        busy: true,
        last: timeline[timeline.length - 1],
        anchoredLastTurnId: null,
      }),
    ).toBe(true);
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

describe("AgentTimeline busy anchor", () => {
  it("anchors the previous turn when an idle session starts a run", () => {
    expect(
      resolveBusyAnchor({
        busy: true,
        sessionId: "s1",
        lastTurnId: "t1",
        current: null,
        previous: { sessionId: "s1", busy: false },
      }),
    ).toEqual({ sessionId: "s1", lastTurnId: "t1" });
  });

  it("does not anchor the live turn when mounting into an active run", () => {
    const anchor = resolveBusyAnchor({
      busy: true,
      sessionId: "s1",
      lastTurnId: "t-live",
      current: null,
      previous: null,
    });
    expect(anchor).toEqual({ sessionId: "s1", lastTurnId: null });
    const timeline = buildTimeline([
      userMessage,
      streamingAnswer,
      {
        id: "t1",
        kind: "tool",
        toolCallId: "c1",
        toolName: "task_create",
        arguments: "{}",
        content: "",
        status: "running",
        createdAt: 3,
      },
    ]);
    const last = timeline[timeline.length - 1];
    expect(
      shouldShowPendingProcess({
        busy: true,
        last,
        anchoredLastTurnId: anchor?.lastTurnId ?? null,
      }),
    ).toBe(false);
  });

  it("does not anchor a turn when switching sessions during a run", () => {
    expect(
      resolveBusyAnchor({
        busy: true,
        sessionId: "s2",
        lastTurnId: "t-live-s2",
        current: { sessionId: "s1", lastTurnId: "t-old-s1" },
        previous: { sessionId: "s1", busy: true },
      }),
    ).toEqual({ sessionId: "s2", lastTurnId: null });
  });

  it("keeps the anchor stable across renders of the same run", () => {
    const current = { sessionId: "s1", lastTurnId: "t-prev" };
    expect(
      resolveBusyAnchor({
        busy: true,
        sessionId: "s1",
        lastTurnId: "t-live",
        current,
        previous: { sessionId: "s1", busy: true },
      }),
    ).toBe(current);
  });

  it("clears the anchor when the run finishes", () => {
    expect(
      resolveBusyAnchor({
        busy: false,
        sessionId: "s1",
        lastTurnId: "t-live",
        current: { sessionId: "s1", lastTurnId: "t-prev" },
        previous: { sessionId: "s1", busy: true },
      }),
    ).toBeNull();
  });
});

describe("AgentTimeline cache", () => {
  const earlierTool: ChatMessage = {
    id: "tool-earlier",
    kind: "tool",
    toolCallId: "call-earlier",
    toolName: "read_file",
    arguments: "{}",
    content: "contents",
    status: "complete",
    createdAt: 3,
  };
  const earlierAnswer: AssistantMessage = {
    id: "answer-earlier",
    kind: "assistant",
    text: "first answer",
    streaming: false,
    createdAt: 4,
  };

  it("reuses unchanged turns and activity arrays while another turn streams", () => {
    const cache: TimelineCache = { turns: new Map() };
    const user2: ChatMessage = {
      id: "u2",
      kind: "user",
      text: "second question",
      createdAt: 10,
    };
    const liveTool: ChatMessage = {
      id: "tool-live",
      kind: "tool",
      toolCallId: "call-live",
      toolName: "run_command",
      arguments: "{}",
      content: "",
      status: "running",
      createdAt: 12,
    };
    const liveAnswer: AssistantMessage = {
      id: "answer-live",
      kind: "assistant",
      text: "work",
      streaming: true,
      createdAt: 11,
    };
    const messages: ChatMessage[] = [
      userMessage,
      earlierTool,
      earlierAnswer,
      user2,
      liveAnswer,
      liveTool,
    ];

    const first = buildTimeline(messages, cache);
    const firstTurn = first[1];
    const firstLiveTurn = first[3];
    expect(firstTurn?.kind).toBe("turn");
    expect(firstLiveTurn?.kind).toBe("turn");

    const updatedMessages: ChatMessage[] = [
      ...messages.slice(0, 4),
      { ...liveAnswer, text: "work in progress" },
      liveTool,
    ];
    const second = buildTimeline(updatedMessages, cache);
    const secondTurn = second[1];
    const secondLiveTurn = second[3];

    expect(secondTurn).toBe(firstTurn);
    expect(secondLiveTurn?.kind).toBe("turn");
    if (firstLiveTurn?.kind !== "turn" || secondLiveTurn?.kind !== "turn") {
      throw new Error("expected turns");
    }
    expect(secondLiveTurn.activity).toBe(firstLiveTurn.activity);
  });
});

describe("AgentTimeline reasoning presentation", () => {
  it("keeps standalone reasoning on the answer message when there are no tools", () => {
    const answer: AssistantMessage = {
      id: "a1",
      kind: "assistant",
      text: "正文回答",
      reasoning: "先想一下",
      streaming: false,
      createdAt: 2,
    };
    const timeline = buildTimeline([userMessage, answer]);

    expect(timeline).toHaveLength(2);
    expect(timeline[1]).toEqual({ kind: "message", message: answer });
  });

  it("keeps a reasoning-only answer standalone instead of creating a turn", () => {
    const answer: AssistantMessage = {
      id: "a1",
      kind: "assistant",
      text: "",
      reasoning: "只有思考",
      streaming: false,
      createdAt: 2,
    };
    const timeline = buildTimeline([userMessage, answer]);

    expect(timeline).toHaveLength(2);
    expect(timeline[1]).toEqual({ kind: "message", message: answer });
  });

  it("folds final reasoning into the tool activity when tools ran", () => {
    const tool: ChatMessage = {
      id: "t1",
      kind: "tool",
      toolCallId: "call-1",
      toolName: "read_file",
      arguments: "{}",
      content: "contents",
      status: "complete",
      createdAt: 2,
    };
    const answer: AssistantMessage = {
      id: "a1",
      kind: "assistant",
      text: "正文回答",
      reasoning: "总结一下",
      streaming: false,
      createdAt: 3,
    };
    const timeline = buildTimeline([userMessage, tool, answer]);

    expect(timeline).toHaveLength(2);
    const turn = timeline[1];
    if (turn?.kind !== "turn") throw new Error("expected turn");
    expect(turn.answer?.text).toBe("正文回答");
    expect(turn.answer?.reasoning).toBeUndefined();
    expect(turn.activity).toHaveLength(2);
    expect(turn.activity[1]).toMatchObject({
      id: "a1__process",
      reasoning: "总结一下",
      text: "",
    });
  });

  it("keeps the live timer row while reasoning streams standalone", () => {
    const streaming: AssistantMessage = {
      id: "a1",
      kind: "assistant",
      text: "",
      reasoning: "正在思考",
      streaming: true,
      createdAt: 2,
    };
    const timeline = buildTimeline([userMessage, streaming]);
    expect(
      shouldShowPendingProcess({
        busy: true,
        last: timeline[timeline.length - 1],
        anchoredLastTurnId: null,
      }),
    ).toBe(true);
  });
});

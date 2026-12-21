import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AssistantMessage } from "../lib/store.js";
import { MessageBubble } from "./MessageBubble.js";

function assistantMessage(
  toolCalls: AssistantMessage["toolCalls"],
): AssistantMessage {
  return {
    id: "assistant-1",
    kind: "assistant",
    text: "",
    reasoning: "第一行\n\n详细思考内容",
    streaming: true,
    createdAt: 0,
    toolCalls,
  };
}

describe("MessageBubble reasoning disclosure", () => {
  it("collapses reasoning when the assistant requests tool calls", () => {
    const html = renderToStaticMarkup(
      createElement(MessageBubble, {
        message: assistantMessage([
          { id: "call-1", name: "run_command", arguments: "{}" },
        ]),
      }),
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("详细思考内容");
  });

  it("keeps reasoning collapsed by default while it streams", () => {
    const html = renderToStaticMarkup(
      createElement(MessageBubble, {
        message: assistantMessage(undefined),
      }),
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("详细思考内容");
  });

  it("does not render streaming dots in chat or tool process", () => {
    const message: AssistantMessage = {
      ...assistantMessage(undefined),
      reasoning: undefined,
    };
    const inProcess = renderToStaticMarkup(
      createElement(MessageBubble, { message, actions: false }),
    );
    expect(inProcess).not.toContain("animate-pulse");

    const inChat = renderToStaticMarkup(
      createElement(MessageBubble, { message }),
    );
    expect(inChat).not.toContain("animate-pulse");
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AssistantMessage, ToolMessage } from "../lib/store.js";
import { TurnActivity } from "./TurnActivity.js";

const finalMessage: AssistantMessage = {
  id: "assistant-1",
  kind: "assistant",
  text: "Done",
  streaming: false,
  createdAt: 0,
};

const toolMessage: ToolMessage = {
  id: "tool-1",
  kind: "tool",
  toolCallId: "call-1",
  toolName: "run_command",
  arguments: "{}",
  content: "done",
  status: "complete",
  createdAt: 0,
  meta: { durationMs: 65_000 },
};

function renderActivity(
  messages: ToolMessage[],
  final?: AssistantMessage,
  busy = false,
): string {
  return renderToStaticMarkup(
    createElement(TurnActivity, { messages, final, busy }),
  );
}

describe("TurnActivity completed disclosure", () => {
  it("shows completed duration without the old title or metadata suffix", () => {
    const html = renderActivity([toolMessage], finalMessage);

    expect(html).toContain("已完成，用时 1分5秒");
    expect(html).not.toContain("工作过程");
    expect(html).not.toContain("个失败");
    expect(html).not.toContain("1m 5s");
  });

  it("measures duration to the completion time, including the final answer", () => {
    const html = renderActivity(
      [
        {
          ...toolMessage,
          createdAt: 1_000,
          updatedAt: 2_000,
          meta: { durationMs: 1_000 },
        },
      ],
      {
        ...finalMessage,
        createdAt: 2_000,
        updatedAt: 5_000,
        durationMs: 3_000,
      },
    );

    expect(html).toContain("已完成，用时 4秒");
    expect(html).not.toContain("用时 1秒");
  });

  it("falls back to the reported request duration when completion time is missing", () => {
    const html = renderActivity(
      [{ ...toolMessage, createdAt: 0, updatedAt: 0, meta: undefined }],
      {
        ...finalMessage,
        createdAt: 0,
        durationMs: 4_000,
      },
    );

    expect(html).toContain("已完成，用时 4秒");
  });

  it("keeps the running title while the turn is active", () => {
    const html = renderActivity(
      [{ ...toolMessage, status: "running", meta: undefined }],
      undefined,
      true,
    );

    expect(html).toContain("工作过程");
    expect(html).not.toContain("已完成，用时");
  });

  it("shows failure status without a failure count or duration", () => {
    const html = renderActivity([toolMessage], {
      ...finalMessage,
      error: "failed",
    });

    expect(html).toContain("已失败");
    expect(html).not.toContain("个失败");
    expect(html).not.toContain("已完成，用时");
  });

  it("shows completed duration for reasoning-only turns", () => {
    const reasoningStep: AssistantMessage = {
      ...finalMessage,
      id: "assistant-1__process",
      text: "",
      reasoning: "thinking",
      durationMs: 3200,
    };
    const html = renderToStaticMarkup(
      createElement(TurnActivity, {
        messages: [reasoningStep],
        final: { ...finalMessage, durationMs: 3200 },
        busy: false,
      }),
    );

    expect(html).toContain("已完成，用时 3秒");
    expect(html).not.toContain("工作过程");
  });

  it("renders the running process row while waiting for the first model output", () => {
    const html = renderActivity([], undefined, true);
    expect(html).toContain("工作过程");
    expect(html).toContain("正在等待模型响应");
  });

  it("does not treat a recoverable tool error as a failed turn", () => {
    const html = renderActivity(
      [{ ...toolMessage, status: "error", content: "failed" }],
      finalMessage,
    );

    expect(html).toContain("已完成，用时 1分5秒");
    expect(html).not.toContain("已失败");
    expect(html).not.toContain("个失败");
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ToolMessage } from "../lib/store.js";
import { ToolCard } from "./ToolCard.js";

function arxivMessage(status: ToolMessage["status"]): ToolMessage {
  return {
    id: "tool-1",
    kind: "tool",
    toolCallId: "call-1",
    toolName: "arxiv_search",
    arguments: "{}",
    content: status === "error" ? "arXiv search failed: unavailable" : "",
    status,
    createdAt: 0,
  };
}

describe("ToolCard disclosure", () => {
  it("collapses a failed arxiv search while keeping its error expandable", () => {
    const html = renderToStaticMarkup(
      createElement(ToolCard, { message: arxivMessage("error") }),
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("失败");
    expect(html).not.toContain("arXiv search failed: unavailable");
  });

  it("keeps a running arxiv search expanded", () => {
    const html = renderToStaticMarkup(
      createElement(ToolCard, { message: arxivMessage("running") }),
    );

    expect(html).toContain('aria-expanded="true"');
  });
});

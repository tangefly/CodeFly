import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownRenderer } from "./MarkdownRenderer.js";

describe("MarkdownRenderer", () => {
  it("renders bold text surrounded by CJK characters without spaces", () => {
    for (const text of [
      "**注意：**这是内容",
      "这是**注意：**内容",
      "**注意：** 这是内容",
    ]) {
      const html = renderToStaticMarkup(
        createElement(MarkdownRenderer, { text }),
      );
      expect(html).toContain('data-streamdown="strong">注意：</span>');
      expect(html).not.toContain("**");
    }
  });

  it("keeps bold text inside links nested in the link element", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownRenderer, {
        text: "[**注意：**这是链接](https://example.com)",
      }),
    );
    expect(html).toContain('data-streamdown="link"');
    expect(html).toContain('data-streamdown="strong">注意：</span>');
  });
});

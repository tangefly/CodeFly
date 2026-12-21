import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  MarkdownRenderer,
  normalizeMathDelimiters,
} from "./MarkdownRenderer.js";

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

  it("normalizes LaTeX bracket math delimiters and renders formulas", () => {
    const text =
      "每次共享块更新称为一次循环（pass）。统一形式为\n\\[ C=E(X),\\quad H(0)=I(C),\\quad H(r)=F_\\theta(H(r-1),C,e_r),\\quad \\hat y=G(H(R)). \\]";
    const normalized = normalizeMathDelimiters(text);
    expect(normalized).not.toContain("\\[");
    expect(normalized).not.toContain("\\]");
    expect(normalized).toContain("$$");
    const html = renderToStaticMarkup(
      createElement(MarkdownRenderer, { text }),
    );
    expect(html).toContain("katex-display");
    expect(html).not.toContain("\\[");

    const inline = renderToStaticMarkup(
      createElement(MarkdownRenderer, { text: "行内公式 \\(H(0)=I(C)\\) 结束" }),
    );
    expect(inline).toContain("katex");
    expect(inline).not.toContain("\\(H(0)");
  });

  it("leaves math-like delimiters inside code blocks and code spans alone", () => {
    const text = "```latex\n\\[ x^2 \\]\n```\n\n行内 `\\[ y \\]` 保留";
    expect(normalizeMathDelimiters(text)).toBe(text);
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

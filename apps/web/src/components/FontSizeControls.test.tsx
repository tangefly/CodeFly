import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_FONT_SIZES, useFontSizeStore } from "../lib/font-size.js";
import { FontSizeControls } from "./FontSizeControls.js";

describe("FontSizeControls", () => {
  it("renders code, conversation, and interface size steppers", () => {
    useFontSizeStore.setState({ sizes: { ...DEFAULT_FONT_SIZES } });
    const html = renderToStaticMarkup(createElement(FontSizeControls));

    expect(html).toContain('data-font-size-role="code"');
    expect(html).toContain('data-font-size-role="conversation"');
    expect(html).toContain('data-font-size-role="ui"');
    expect(html).toContain("代码字号");
    expect(html).toContain("会话字号");
    expect(html).toContain("界面字号");
    expect(html).toContain('aria-label="减小代码字号"');
    expect(html).toContain('aria-label="增大界面字号"');
    expect(html).toContain('aria-label="输入代码字号"');
    expect(html).toContain("lucide-chevron-up");
    expect(html).toContain("lucide-chevron-down");
    expect(html).toContain('type="number"');
    expect(html).toContain('value="11"');
    expect(html).toContain('value="14"');
    expect(html).toContain('value="13"');
  });
});

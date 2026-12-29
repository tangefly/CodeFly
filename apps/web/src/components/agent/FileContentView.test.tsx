import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FileContentView } from "./FileContentView.js";

describe("FileContentView preview dispatch", () => {
  it("uses the image preview for image paths", () => {
    const html = renderToStaticMarkup(
      createElement(FileContentView, {
        sessionId: "session-1",
        path: "/workspace/pixel.png",
        reloadToken: 0,
      }),
    );
    expect(html).toContain('aria-label="图片预览"');
    expect(html).not.toContain('data-file-type=');
    expect(html).not.toContain("material-icons");
  });

  it("uses the PDF preview for PDF paths", () => {
    const html = renderToStaticMarkup(
      createElement(FileContentView, {
        sessionId: "session-1",
        path: "/workspace/manual.pdf",
        reloadToken: 0,
      }),
    );
    expect(html).toContain('aria-label="PDF 预览"');
    expect(html).not.toContain('data-file-type=');
    expect(html).not.toContain("material-icons");
  });

  it("keeps source files on the text preview", () => {
    const html = renderToStaticMarkup(
      createElement(FileContentView, {
        sessionId: "session-1",
        path: "/workspace/App.tsx",
        reloadToken: 0,
      }),
    );
    expect(html).toContain('aria-label="文件预览"');
    expect(html).not.toContain('data-file-type=');
    expect(html).not.toContain("material-icons");
  });
});

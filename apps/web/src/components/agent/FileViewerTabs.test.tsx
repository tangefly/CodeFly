import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FileViewerTabs } from "./FileViewerTabs.js";

const tabs = [
  { path: "/workspace/src/App.tsx", type: "file" as const },
  { path: "/workspace/test/App.tsx", type: "file" as const },
];

describe("FileViewerTabs", () => {
  it("renders one selectable tab per full file path with close controls", () => {
    const html = renderToStaticMarkup(
      createElement(FileViewerTabs, {
        tabs,
        activePath: "/workspace/src/App.tsx",
        onSelect: () => undefined,
        onClose: () => undefined,
      }),
    );

    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-selected="false"');
    expect(html).toContain('title="/workspace/src/App.tsx"');
    expect(html).toContain('title="/workspace/test/App.tsx"');
    expect(html).toContain('aria-label="关闭 App.tsx"');
  });

  it("renders nothing when there are no open file tabs", () => {
    const html = renderToStaticMarkup(
      createElement(FileViewerTabs, {
        tabs: [],
        activePath: null,
        onSelect: () => undefined,
        onClose: () => undefined,
      }),
    );

    expect(html).toBe("");
  });

  it("keeps compact chrome available when no file tabs are open", () => {
    const html = renderToStaticMarkup(
      createElement(FileViewerTabs, {
        tabs: [],
        activePath: null,
        onSelect: () => undefined,
        onClose: () => undefined,
        chrome: createElement(
          "button",
          { "aria-label": "关闭文件面板" },
          "关闭",
        ),
      }),
    );

    expect(html).toContain("h-9");
    expect(html).toContain('aria-label="关闭文件面板"');
    expect(html).not.toContain('role="tablist"');
  });

  it("renders subagent tabs alongside file tabs in one strip", () => {
    const html = renderToStaticMarkup(
      createElement(FileViewerTabs, {
        tabs,
        activePath: "/workspace/src/App.tsx",
        onSelect: () => undefined,
        onClose: () => undefined,
        extraTabs: createElement(
          "button",
          { role: "tab", "aria-selected": "false", title: "子任务标题" },
          "子任务标题",
        ),
      }),
    );

    expect(html).toContain('aria-label="右侧栏标签"');
    expect(html).toContain('title="/workspace/src/App.tsx"');
    expect(html).toContain('title="子任务标题"');
  });

  it("uses different file-type icons in tabs", () => {
    const html = renderToStaticMarkup(
      createElement(FileViewerTabs, {
        tabs: [
          { path: "/workspace/photo.png", type: "file" as const },
          { path: "/workspace/manual.pdf", type: "file" as const },
        ],
        activePath: "/workspace/photo.png",
        onSelect: () => undefined,
        onClose: () => undefined,
      }),
    );

    expect(html).toContain('data-file-type="image"');
    expect(html).toContain('data-file-type="pdf"');
  });
});

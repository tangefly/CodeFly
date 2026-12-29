import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FileTypeIcon } from "./FileTypeIcon.js";

describe("FileTypeIcon", () => {
  it.each([
    ["photo.png", "image"],
    ["manual.pdf", "pdf"],
    ["README.md", "markdown"],
    ["App.tsx", "react"],
    ["script.py", "python"],
    ["data.json", "json"],
    ["styles.css", "css"],
    ["script.sh", "shell"],
    ["file.ts", "typescript"],
    ["Dockerfile", "docker"],
    [".gitignore", "git"],
    [".env", "env"],
    [".npmrc", "node"],
    ["package.json", "node"],
    ["data.csv", "spreadsheet"],
    ["backup.zip", "archive"],
    ["notes.docx", "word"],
    ["notes.txt", "text"],
    ["unknown.custom", "other"],
  ] as const)("renders the %s category", (path, kind) => {
    const html = renderToStaticMarkup(
      createElement(FileTypeIcon, { path }),
    );
    expect(html).toContain(`data-file-type="${kind}"`);
    expect(html).toContain("aria-hidden=\"true\"");
  });

  it("uses ZCode material icon URLs with semantic file types", () => {
    const cases = [
      ["App.tsx", "react_ts", "react"],
      ["script.sh", "console", "shell"],
      [".env", "settings", "env"],
      [".npmrc", "npm", "node"],
      ["package.json", "json", "node"],
      ["data.csv", "table", "spreadsheet"],
      ["backup.zip", "zip", "archive"],
      ["unknown.custom", "custom", "other"],
    ] as const;

    for (const [path, iconName, dataType] of cases) {
      const html = renderToStaticMarkup(
        createElement(FileTypeIcon, { path }),
      );
      expect(html).toContain("<img");
      expect(html).toContain(`/material-icons/${iconName}.svg`);
      expect(html).toContain(`data-file-type="${dataType}"`);
    }
  });

  it("forwards sizing and classes to file icons", () => {
    const html = renderToStaticMarkup(
      createElement(FileTypeIcon, {
        path: "file.ts",
        size: 16,
        className: "custom-icon",
      }),
    );
    expect(html).toContain('width="16"');
    expect(html).toContain('height="16"');
    expect(html).toContain("custom-icon");
    expect(html).toContain('data-file-type="typescript"');
  });
});

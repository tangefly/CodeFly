import { describe, expect, it } from "vitest";
import {
  ancestorPaths,
  codeFileTypeForPath,
  fencedCode,
  fileIconKind,
  filePreviewKind,
  isMarkdownPath,
  joinPath,
  languageForPath,
  relativePath,
  resolveWorkspacePath,
} from "./file-viewer-utils.js";

describe("file viewer path helpers", () => {
  it("joins POSIX and Windows workspace paths", () => {
    expect(joinPath("/workspace", "src")).toBe("/workspace/src");
    expect(joinPath("/", "src")).toBe("/src");
    expect(joinPath(String.raw`C:\workspace`, "src")).toBe(
      String.raw`C:\workspace\src`,
    );
  });

  it("returns relative paths only for targets inside the workspace", () => {
    expect(relativePath("/workspace", "/workspace/src/App.tsx")).toBe(
      "src/App.tsx",
    );
    expect(relativePath("/workspace", "/workspace")).toBe("");
    expect(relativePath("/workspace", "/tmp/App.tsx")).toBeNull();
    expect(relativePath("/workspace", "/workspace/../outside")).toBeNull();
    expect(
      relativePath(String.raw`C:\workspace`, String.raw`C:\workspace\src\App.tsx`),
    ).toBe("src/App.tsx");
  });

  it("resolves relative tool paths against the workspace", () => {
    expect(resolveWorkspacePath("/workspace", "./src/App.tsx")).toBe(
      "/workspace/src/App.tsx",
    );
    expect(resolveWorkspacePath("/workspace", ".")).toBe("/workspace");
    expect(resolveWorkspacePath("/workspace", "/tmp/App.tsx")).toBe(
      "/tmp/App.tsx",
    );
  });

  it("computes the directories needed to reveal a target", () => {
    expect(ancestorPaths("src/components/App.tsx", false)).toEqual([
      "src",
      "src/components",
    ]);
    expect(ancestorPaths("src/components", true)).toEqual([
      "src",
      "src/components",
    ]);
  });
});

describe("file viewer content helpers", () => {
  it("recognizes Markdown and maps source languages", () => {
    expect(isMarkdownPath("docs/README.md")).toBe(true);
    expect(isMarkdownPath("src/App.tsx")).toBe(false);
    expect(languageForPath("src/App.tsx")).toBe("tsx");
    expect(languageForPath("README.md")).toBe("markdown");
    expect(languageForPath("unknown.file")).toBe("text");
  });

  it("uses a fence longer than fences already in the source", () => {
    expect(fencedCode("const value = 1;", "typescript")).toBe(
      "```typescript\nconst value = 1;\n```",
    );
    expect(fencedCode("```\ncode", "text")).toBe(
      "````text\n```\ncode\n````",
    );
  });
});

describe("file viewer preview and icon helpers", () => {
  it("routes images and PDFs away from the text reader", () => {
    expect(filePreviewKind("images/shot.PNG")).toBe("image");
    expect(filePreviewKind("images/vector.svg")).toBe("image");
    expect(filePreviewKind("docs/manual.pdf")).toBe("pdf");
    expect(filePreviewKind("src/App.tsx")).toBe("text");
    expect(filePreviewKind("README.md")).toBe("text");
  });

  it("classifies file icons by extension and special names", () => {
    expect(fileIconKind("images/shot.png")).toBe("image");
    expect(fileIconKind("docs/manual.pdf")).toBe("pdf");
    expect(fileIconKind("README.md")).toBe("markdown");
    expect(fileIconKind("src/App.tsx")).toBe("code");
    expect(fileIconKind("data.csv")).toBe("spreadsheet");
    expect(fileIconKind("backup.zip")).toBe("archive");
    expect(fileIconKind("notes.docx")).toBe("word");
    expect(fileIconKind("notes.txt")).toBe("text");
    expect(fileIconKind("unknown.custom")).toBe("other");
    expect(fileIconKind("Dockerfile")).toBe("code");
  });

  it("resolves detailed code and configuration file types", () => {
    expect(codeFileTypeForPath("script.py")).toBe("python");
    expect(codeFileTypeForPath("App.tsx")).toBe("react");
    expect(codeFileTypeForPath("file.ts")).toBe("typescript");
    expect(codeFileTypeForPath("package.json")).toBe("node");
    expect(codeFileTypeForPath("feature.component.ts")).toBe("angular");
    expect(codeFileTypeForPath("Dockerfile.local")).toBe("docker");
    expect(codeFileTypeForPath(".env.production")).toBe("env");
    expect(codeFileTypeForPath(".gitignore")).toBe("git");
    expect(codeFileTypeForPath(".npmrc")).toBe("node");
    expect(codeFileTypeForPath("README.md")).toBeNull();
  });
});

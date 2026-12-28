import { describe, expect, it, vi } from "vitest";
import {
  LOCAL_FILE_LINK_PREFIX,
  localFilePathFromHref,
  openLocalFileLink,
} from "./local-file-links.js";

describe("localFilePathFromHref", () => {
  it("accepts workspace-relative and absolute file paths", () => {
    expect(localFilePathFromHref("./src/App.tsx")).toBe("./src/App.tsx");
    expect(localFilePathFromHref("../README.md")).toBe("../README.md");
    expect(localFilePathFromHref("src/App.tsx")).toBe("src/App.tsx");
    expect(localFilePathFromHref("/workspace/src/App.tsx")).toBe(
      "/workspace/src/App.tsx",
    );
    expect(localFilePathFromHref("C:/work/App.tsx")).toBe("C:/work/App.tsx");
    expect(localFilePathFromHref(String.raw`C:\work\App.tsx`)).toBe(
      String.raw`C:\work\App.tsx`,
    );
  });

  it("decodes URL escapes and ignores file URL suffixes", () => {
    expect(localFilePathFromHref("./src/My%20File.ts")).toBe(
      "./src/My File.ts",
    );
    expect(localFilePathFromHref("README.md#usage")).toBe("README.md");
    expect(localFilePathFromHref("README.md?raw=1")).toBe("README.md");
    expect(localFilePathFromHref("src/a.ts:24")).toBe("src/a.ts");
    expect(localFilePathFromHref("./src/a.ts:24-30")).toBe("./src/a.ts");
    expect(localFilePathFromHref("./src/a.ts%3A24")).toBe("./src/a.ts:24");
  });

  it("leaves ordinary URLs and anchors to the default link renderer", () => {
    for (const href of [
      "https://example.com",
      "http://example.com",
      "mailto:user@example.com",
      "data:text/plain,hello",
      "file:///tmp/App.tsx",
      "//example.com/file.ts",
      "#L24",
      "?raw=1",
      "localhost:3000",
      "index.ts:24",
      "https%3A%2F%2Fexample.com",
      "%2F%2Fexample.com",
    ]) {
      expect(localFilePathFromHref(href)).toBeNull();
    }
  });

  it("prevents navigation and opens only local files", () => {
    const onOpen = vi.fn();
    const preventDefault = vi.fn();
    const href = `${LOCAL_FILE_LINK_PREFIX}${encodeURIComponent("./src/App.tsx")}`;

    expect(openLocalFileLink(href, onOpen, preventDefault)).toBe(true);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith("./src/App.tsx");

    expect(
      openLocalFileLink("https://example.com", onOpen, preventDefault),
    ).toBe(false);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledOnce();
  });
});

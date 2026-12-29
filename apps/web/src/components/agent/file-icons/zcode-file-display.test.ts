import { describe, expect, it } from "vitest";
import {
  buildMaterialFileIconSrc,
  INLINE_FALLBACK_FILE_ICON_SRC,
  nextFileIconSrc,
  resolveIconName,
} from "./zcode-file-display.js";

describe("ZCode file icon resolution", () => {
  it.each([
    ["App.tsx", "react_ts"],
    ["script.py", "python"],
    ["script.sh", "console"],
    ["notes.docx", "word"],
    ["data.csv", "table"],
    ["backup.tar", "zip"],
    ["notes.mdx", "markdown"],
    ["photo.webp", "image"],
    ["file.ini", "settings"],
    ["file.log", "log"],
    ["file.wasm", "webassembly"],
    [".gitignore", "git"],
    [".env.local", "settings"],
    [".npmrc", "npm"],
    ["vitest.config.ts", "vitest"],
    ["tsconfig.base.json", "tsconfig"],
    ["Dockerfile.local", "docker"],
    ["README", "readme"],
    ["LICENSE", "document"],
    ["unknown.custom", "custom"],
  ] as const)("resolves %s to %s", (path, iconName) => {
    expect(resolveIconName(path)).toBe(iconName);
  });

  it("builds material icon URLs", () => {
    expect(buildMaterialFileIconSrc("python")).toMatch(
      /\/material-icons\/python\.svg$/,
    );
  });

  it("falls back from missing artwork to document and then inline SVG", () => {
    const documentSrc = buildMaterialFileIconSrc("document");
    expect(nextFileIconSrc("/material-icons/missing.svg", documentSrc)).toBe(
      documentSrc,
    );
    expect(nextFileIconSrc(documentSrc, documentSrc)).toBe(
      INLINE_FALLBACK_FILE_ICON_SRC,
    );
    expect(
      nextFileIconSrc(INLINE_FALLBACK_FILE_ICON_SRC, documentSrc),
    ).toBe(INLINE_FALLBACK_FILE_ICON_SRC);
  });
});

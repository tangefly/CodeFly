import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ComposerImageRail } from "../components/ComposerImageRail.js";
import {
  clipboardImageFiles,
  handleComposerPaste,
} from "./composer-images.js";

const file = new File([new Uint8Array([1, 2, 3])], "pixel.png", {
  type: "image/png",
});

function transferWithText(text: string): DataTransfer {
  return {
    items: [
      { kind: "file", getAsFile: () => file },
      { kind: "string", getAsFile: () => null },
    ],
    files: [file],
    getData: () => text,
  } as unknown as DataTransfer;
}

function pasteEvent(text: string) {
  return {
    clipboardData: transferWithText(text),
    preventDefault: vi.fn(),
  } as unknown as Parameters<typeof handleComposerPaste>[0];
}

describe("composer image intake", () => {
  it("extracts clipboard image files and ignores text items", () => {
    expect(clipboardImageFiles(transferWithText(""))).toEqual([file]);
  });

  it("consumes a file-only paste and forwards the image", () => {
    const event = pasteEvent("");
    const addFiles = vi.fn();
    handleComposerPaste(event, addFiles);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(addFiles).toHaveBeenCalledWith([file]);
  });

  it("leaves mixed text paste to the native editor", () => {
    const event = pasteEvent("hello");
    const addFiles = vi.fn();
    handleComposerPaste(event, addFiles);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(addFiles).toHaveBeenCalledWith([file]);
  });

  it("renders a removable thumbnail card", () => {
    const html = renderToStaticMarkup(
      createElement(ComposerImageRail, {
        images: [
          {
            id: "image-1",
            name: "pixel.png",
            mimeType: "image/png",
            dataUrl: "data:image/png;base64,iVBORw0KGgo=",
            bytes: file.size,
          },
        ],
        onRemove: () => undefined,
      }),
    );
    expect(html).toContain("data-composer-card");
    expect(html).toContain("<img");
    expect(html).toContain("pixel.png");
    expect(html).toContain("移除图片 pixel.png");
  });
});

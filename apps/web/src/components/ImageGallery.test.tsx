import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ChatImage } from "@codefly/protocol";
import { ImageGallery } from "./ImageGallery.js";

const images: readonly ChatImage[] = [
  {
    name: "pixel.png",
    mimeType: "image/png",
    dataUrl: "data:image/png;base64,AAA",
  },
  {
    mimeType: "image/png",
    dataUrl: "data:image/png;base64,BBB",
  },
];

describe("ImageGallery", () => {
  it("renders accessible buttons for every image thumbnail", () => {
    const html = renderToStaticMarkup(createElement(ImageGallery, { images }));

    expect(html).toContain("<button");
    expect(html).toContain('aria-label="查看原图 pixel.png"');
    expect(html).toContain('aria-label="查看原图 图片 2"');
    expect(html).toContain('src="data:image/png;base64,AAA"');
    expect(html).toContain('src="data:image/png;base64,BBB"');
    expect(html).not.toContain('role="dialog"');
  });

  it("renders nothing when there are no images", () => {
    expect(renderToStaticMarkup(createElement(ImageGallery, { images: [] }))).toBe("");
  });
});

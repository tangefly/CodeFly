import { describe, expect, it } from "vitest";
import {
  chatSchema,
  type ChatImage,
  type ChatMessageRecord,
} from "@codefly/protocol";
import { messageContent } from "../src/llm/content.js";
import { recordsToLlmMessages } from "../src/llm/tool-loop.js";

const image: ChatImage = {
  name: "pixel.png",
  mimeType: "image/png",
  dataUrl: "data:image/png;base64,iVBORw0KGgo=",
};

describe("multimodal input", () => {
  it("accepts image-only and text-plus-image prompts", () => {
    expect(chatSchema.parse({ message: "", images: [image] })).toEqual({
      message: "",
      images: [image],
    });
    expect(
      chatSchema.parse({ message: "  describe this  ", images: [image] }),
    ).toEqual({ message: "describe this", images: [image] });
    expect(() => chatSchema.parse({ message: "", images: [] })).toThrow();
    expect(() => chatSchema.parse({ message: "", images: [image, image, image, image, image] })).toThrow();
  });

  it("rejects unsupported or mismatched image payloads", () => {
    expect(() =>
      chatSchema.parse({
        message: "",
        images: [{ ...image, mimeType: "image/svg+xml" }],
      }),
    ).toThrow();
    expect(() =>
      chatSchema.parse({
        message: "",
        images: [{ ...image, mimeType: "image/jpeg" }],
      }),
    ).toThrow();
  });

  it("builds provider content parts without changing plain text", () => {
    expect(messageContent("plain text")).toBe("plain text");
    expect(messageContent("describe this", [image])).toEqual([
      { type: "text", text: "describe this" },
      { type: "image_url", image_url: { url: image.dataUrl } },
    ]);
    expect(messageContent("", [image])).toEqual([
      { type: "image_url", image_url: { url: image.dataUrl } },
    ]);
  });

  it("retains image-only user messages in model history", () => {
    const now = new Date().toISOString();
    const record: ChatMessageRecord = {
      id: "m_image",
      sessionId: "s_test",
      role: "user",
      content: "",
      images: [image],
      status: "complete",
      createdAt: now,
      updatedAt: now,
    };
    expect(recordsToLlmMessages([record])).toEqual([
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: image.dataUrl } },
        ],
      },
    ]);
  });
});

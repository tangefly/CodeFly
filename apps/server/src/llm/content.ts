import type { ChatImage } from "@codefly/protocol";
import type { LlmContentPart } from "./client.js";

/**
 * Convert a persisted/user message into the provider's chat-completions shape.
 * Plain text remains a string so existing text-only requests are unchanged.
 */
export function messageContent(
  content: string,
  images: readonly ChatImage[] = [],
): string | LlmContentPart[] {
  if (images.length === 0) return content;

  const parts: LlmContentPart[] = [];
  if (content !== "") parts.push({ type: "text", text: content });
  for (const image of images) {
    parts.push({
      type: "image_url",
      image_url: { url: image.dataUrl },
    });
  }
  return parts;
}

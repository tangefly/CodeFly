import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LlmProfilePublic } from "@codefly/protocol";
import { DefaultModelSelect } from "./DefaultModelSelect.js";

const now = new Date().toISOString();

function profile(id: string, model: string): LlmProfilePublic {
  return {
    id,
    providerId: `provider-${id}`,
    baseUrl: `https://${id}.example.com/v1`,
    model,
    hasApiKey: true,
    apiKeyHint: null,
    contextWindow: null,
    maxTokens: null,
    systemPrompt: "",
    timeoutMs: 1000,
    thinking: true,
    reasoningEfforts: ["default"],
    reasoningEffort: "default",
    pricing: null,
    active: id === "p2",
    updatedAt: now,
  };
}

describe("DefaultModelSelect", () => {
  it("renders saved models and marks the active default", () => {
    const html = renderToStaticMarkup(
      createElement(DefaultModelSelect, {
        profiles: [profile("p1", "model-a"), profile("p2", "model-b")],
        activeProfileId: "p2",
        onActivate: () => undefined,
      }),
    );

    expect(html).toContain("默认模型");
    expect(html).toContain("model-b");
    expect(html).toContain("provider-p2");
    expect(html).not.toContain("model-a");
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("<select");
  });

  it("disables the selector when no models are configured", () => {
    const html = renderToStaticMarkup(
      createElement(DefaultModelSelect, {
        profiles: [],
        activeProfileId: null,
        onActivate: () => undefined,
      }),
    );

    expect(html).toContain("尚未配置模型");
    expect(html).toContain("disabled");
  });
});

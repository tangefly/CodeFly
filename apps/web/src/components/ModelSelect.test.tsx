import { describe, expect, it } from "vitest";
import type {
  LlmProfilePublic,
  LlmSettingsPublic,
  Session,
} from "@codefly/protocol";
import { resolveModelSelectState } from "./ModelSelect.js";

const now = new Date().toISOString();

function profile(
  id: string,
  model: string,
  active: boolean,
): LlmProfilePublic {
  return {
    id,
    providerId: "test",
    baseUrl: `https://${id}.example.com/v1`,
    model,
    hasApiKey: true,
    apiKeyHint: null,
    contextWindow: null,
    maxTokens: null,
    systemPrompt: "",
    timeoutMs: 1000,
    thinking: true,
    reasoningEfforts: ["default", "high"],
    reasoningEffort: "default",
    pricing: null,
    active,
    updatedAt: now,
  };
}

const globalProfile = profile("global", "global-model", true);
const alphaProfile = profile("alpha", "alpha-model", false);
const llmSettings: LlmSettingsPublic = {
  configured: true,
  providerId: "test",
  baseUrl: globalProfile.baseUrl,
  model: globalProfile.model,
  hasApiKey: true,
  apiKeyHint: null,
  contextWindow: null,
  maxTokens: null,
  systemPrompt: "",
  timeoutMs: 1000,
  thinking: true,
  reasoningEfforts: ["default", "high"],
  reasoningEffort: "default",
  pricing: null,
  activeProfileId: globalProfile.id,
  profiles: [globalProfile, alphaProfile],
  updatedAt: now,
};

function session(id: string, llmProfileId: string | null): Session {
  return {
    id,
    kind: "chat",
    title: id,
    workspaceRoot: null,
    mode: "read-only",
    approvalPolicy: "never",
    llmProfileId,
    createdAt: now,
    updatedAt: now,
    lastDenial: null,
  };
}

describe("ModelSelect session model", () => {
  it("resolves each session's model and thinking independently", () => {
    const alpha = resolveModelSelectState(llmSettings, {
      ...session("s_alpha", alphaProfile.id),
      llmThinking: false,
      llmReasoningEffort: "high",
    });
    expect(alpha.label).toBe("alpha-model");
    expect(alpha.effortLabel).toBe("off");
    expect(alpha.checkedProfileId).toBe(alphaProfile.id);

    const global = resolveModelSelectState(
      llmSettings,
      session("s_global", null),
    );
    expect(global.label).toBe("global-model");
    expect(global.effortLabel).toBe("default");
    expect(global.checkedProfileId).toBeNull();

    const deleted = resolveModelSelectState(
      llmSettings,
      session("s_deleted", "deleted-profile"),
    );
    expect(deleted.label).toBe("global-model");
    expect(deleted.checkedProfileId).toBeNull();
  });
});

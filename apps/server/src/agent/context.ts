import { stat } from "node:fs/promises";
import path from "node:path";
import type { AgentSession } from "@codefly/protocol";
import type { LlmChatMessage } from "../llm/client.js";
import { collectProjectInstructions } from "./project-instructions.js";

export interface AgentContextMessages {
  /**
   * Stable per-workspace instructions pinned after the system prompt. They
   * stay identical across turns so the prompt prefix remains cacheable.
   */
  prefixMessages: LlmChatMessage[];
  /**
   * Per-turn runtime snapshot placed immediately before the current user
   * message. The loop snapshots this onto the user record so later requests
   * replay the same history instead of rewriting an early prompt message.
   */
  contextMessages: LlmChatMessage[];
}

/**
 * Context messages for one agent run: workspace project instructions as a
 * stable prefix plus a volatile runtime snapshot for the current turn.
 */
export async function agentContextMessages(
  session: AgentSession,
  enabledTools: readonly string[],
): Promise<AgentContextMessages> {
  const projectInstructions = await collectProjectInstructions(session.workspaceRoot);
  return {
    prefixMessages:
      projectInstructions === null
        ? []
        : [{ role: "user", content: projectInstructions }],
    contextMessages: [runtimeContextMessage(session, enabledTools)],
  };
}

function runtimeContextMessage(
  session: AgentSession,
  enabledTools: readonly string[],
): LlmChatMessage {
  const tools =
    enabledTools.length > 0 ? enabledTools.join(", ") : "(none — conversation only)";
  return {
    role: "user",
    content: `<runtime_context>
Current environment (refreshed every turn):
- Workspace root: ${session.workspaceRoot}
- Permission mode: ${session.mode}
- Approval policy: ${session.approvalPolicy}
- Enabled tools: ${tools}
</runtime_context>`,
  };
}

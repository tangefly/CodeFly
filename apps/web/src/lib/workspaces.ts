import type { Session } from "@codefly/protocol";
import { basename } from "./utils.js";

export interface WorkspaceEntry {
  /** Canonical absolute path, used as the identity. */
  path: string;
  /** Folder name shown as the row title. */
  name: string;
  /** Most recent session activity in this workspace. */
  updatedAt: string;
  sessionCount: number;
}

/**
 * Unique workspaces derived from Code sessions, most recently used first.
 * CodeFly keeps no separate workspace registry: a workspace exists while at
 * least one session is bound to it.
 */
export function deriveWorkspaces(sessions: Session[]): WorkspaceEntry[] {
  const byPath = new Map<string, WorkspaceEntry>();
  for (const session of sessions) {
    if (session.kind !== "agent") continue;
    const root = session.workspaceRoot;
    const existing = byPath.get(root);
    if (existing) {
      existing.sessionCount += 1;
      if (session.updatedAt > existing.updatedAt) {
        existing.updatedAt = session.updatedAt;
      }
    } else {
      byPath.set(root, {
        path: root,
        name: basename(root) || root,
        updatedAt: session.updatedAt,
        sessionCount: 1,
      });
    }
  }
  return [...byPath.values()].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
}


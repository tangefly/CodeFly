import type { AgentSession, AgentTask } from "@codefly/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api.js";
import { useAppStore } from "./store.js";

const session = {
  id: "session-1",
  kind: "agent",
  workspaceRoot: "/workspace",
} as AgentSession;

function viewerState() {
  return useAppStore.getState().ui;
}

beforeEach(() => {
  useAppStore.setState((state) => ({
    mode: "agent",
    sessions: [session],
    currentSessionId: session.id,
    ui: {
      ...state.ui,
      fileViewerOpen: false,
      fileViewerTarget: null,
      fileViewerTabs: [],
    },
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

function agentSession(
  id: string,
  overrides: Partial<AgentSession> = {},
): AgentSession {
  return {
    id,
    kind: "agent",
    title: id,
    titleSource: "user",
    workspaceRoot: "/workspace",
    mode: "workspace-write",
    approvalPolicy: "ask",
    origin: "user",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastDenial: null,
    ...overrides,
  } as AgentSession;
}

function agentTask(id: string, rootSessionId: string, childSessionId: string): AgentTask {
  return {
    id,
    executionId: `e_${id}`,
    rootSessionId,
    parentSessionId: rootSessionId,
    childSessionId,
    title: "子任务",
    status: "completed",
    background: true,
    depth: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } as AgentTask;
}

describe("session deletion", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("removes descendant sessions and task state, and picks a non-subagent next session", async () => {
    const root = agentSession("root");
    const child = agentSession("child", {
      origin: "subagent",
      parentSessionId: "root",
      rootSessionId: "root",
    });
    const other = agentSession("other");
    const task = agentTask("a_1", "root", "child");
    vi.spyOn(api, "deleteSession").mockResolvedValue(undefined);
    vi.spyOn(api, "messages").mockResolvedValue({
      messages: [],
      activeRun: null,
    });
    useAppStore.setState({
      sessions: [child, root, other],
      currentSessionId: "root",
      messages: {
        root: [],
        child: [],
        other: [],
      },
      agentTasks: { [task.id]: task },
      approvals: [
        {
          id: "ap1",
          sessionId: "root",
        } as never,
      ],
      questions: [
        {
          id: "q1",
          sessionId: "child",
        } as never,
      ],
      ui: {
        ...viewerState(),
        selectedAgentTaskId: task.id,
        closedAgentTaskIds: [task.id],
      },
    });

    expect(await useAppStore.getState().deleteSession("root")).toBe(true);
    const state = useAppStore.getState();

    expect(api.deleteSession).toHaveBeenCalledWith("root");
    expect(state.sessions.map((session) => session.id)).toEqual(["other"]);
    expect(state.currentSessionId).toBe("other");
    expect(state.messages).not.toHaveProperty("root");
    expect(state.messages).not.toHaveProperty("child");
    expect(state.agentTasks).toEqual({});
    expect(state.approvals).toEqual([]);
    expect(state.questions).toEqual([]);
    expect(state.ui.selectedAgentTaskId).toBeNull();
    expect(state.ui.closedAgentTaskIds).toEqual([]);
  });

  it("deletes only user root sessions for a workspace and does not re-delete children", async () => {
    const root = agentSession("root", { workspaceRoot: "/w" });
    const child = agentSession("child", {
      workspaceRoot: "/w",
      origin: "subagent",
      parentSessionId: "root",
      rootSessionId: "root",
    });
    const other = agentSession("root2", { workspaceRoot: "/w" });
    const remaining = agentSession("other-workspace", {
      workspaceRoot: "/elsewhere",
    });
    const deleteSpy = vi
      .spyOn(api, "deleteSession")
      .mockResolvedValue(undefined);
    vi.spyOn(api, "messages").mockResolvedValue({
      messages: [],
      activeRun: null,
    });
    useAppStore.setState({
      sessions: [root, child, other, remaining],
      currentSessionId: "other-workspace",
      messages: {},
      agentTasks: {},
    });

    expect(await useAppStore.getState().deleteWorkspace("/w")).toBe(true);

    expect(deleteSpy.mock.calls.map((call) => call[0])).toEqual([
      "root",
      "root2",
    ]);
    expect(useAppStore.getState().sessions.map((session) => session.id)).toEqual([
      "other-workspace",
    ]);
  });

  it("refuses deletion while a delegated task is active", async () => {
    const root = agentSession("root");
    const child = agentSession("child", {
      origin: "subagent",
      parentSessionId: "root",
      rootSessionId: "root",
    });
    const task = { ...agentTask("a_1", "root", "child"), status: "running" };
    const deleteSpy = vi
      .spyOn(api, "deleteSession")
      .mockResolvedValue(undefined);
    useAppStore.setState({
      sessions: [root, child],
      currentSessionId: "root",
      messages: {},
      agentTasks: { [task.id]: task as AgentTask },
    });

    expect(await useAppStore.getState().deleteSession("root")).toBe(false);
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(useAppStore.getState().sessions).toHaveLength(2);
  });
});

describe("file viewer tabs", () => {
  it("adds new files and reveals an existing tab by canonical path", () => {
    const { openFileViewer } = useAppStore.getState();
    openFileViewer({ path: "src/App.tsx", type: "file" });
    openFileViewer({ path: "/workspace/src/Other.ts", type: "file" });

    expect(viewerState().fileViewerTabs.map((tab) => tab.path)).toEqual([
      "/workspace/src/App.tsx",
      "/workspace/src/Other.ts",
    ]);
    expect(viewerState().fileViewerTarget?.path).toBe(
      "/workspace/src/Other.ts",
    );

    openFileViewer({ path: "/workspace/src/App.tsx", type: "file" });
    expect(viewerState().fileViewerTabs).toHaveLength(2);
    expect(viewerState().fileViewerTarget?.path).toBe(
      "/workspace/src/App.tsx",
    );
  });

  it("keeps equal basenames in different directories and ignores directory tabs", () => {
    const { openFileViewer } = useAppStore.getState();
    openFileViewer({ path: "src/index.ts", type: "file" });
    openFileViewer({ path: "test/index.ts", type: "file" });
    expect(viewerState().fileViewerTabs).toHaveLength(2);

    openFileViewer({ path: "src", type: "directory" });
    expect(viewerState().fileViewerTabs).toHaveLength(2);
    expect(viewerState().fileViewerTarget).toMatchObject({
      path: "/workspace/src",
      type: "directory",
    });
  });

  it("keeps focus when closing an inactive tab and selects a neighbor when closing the active tab", () => {
    const { openFileViewer, selectFileViewerTab, closeFileViewerTab } =
      useAppStore.getState();
    openFileViewer({ path: "a.ts", type: "file" });
    openFileViewer({ path: "b.ts", type: "file" });
    openFileViewer({ path: "c.ts", type: "file" });
    selectFileViewerTab("/workspace/b.ts");

    closeFileViewerTab("/workspace/a.ts");
    expect(viewerState().fileViewerTarget?.path).toBe("/workspace/b.ts");
    expect(viewerState().fileViewerTabs.map((tab) => tab.path)).toEqual([
      "/workspace/b.ts",
      "/workspace/c.ts",
    ]);

    closeFileViewerTab("/workspace/b.ts");
    expect(viewerState().fileViewerTarget?.path).toBe("/workspace/c.ts");

    closeFileViewerTab("/workspace/c.ts");
    expect(viewerState().fileViewerTarget).toBeNull();
    expect(viewerState().fileViewerTabs).toEqual([]);
    expect(viewerState().fileViewerOpen).toBe(true);
  });

  it("selects the previous tab when the active tab has a previous neighbor", () => {
    const { openFileViewer, selectFileViewerTab, closeFileViewerTab } =
      useAppStore.getState();
    openFileViewer({ path: "a.ts", type: "file" });
    openFileViewer({ path: "b.ts", type: "file" });
    openFileViewer({ path: "c.ts", type: "file" });
    selectFileViewerTab("/workspace/b.ts");

    closeFileViewerTab("/workspace/b.ts");
    expect(viewerState().fileViewerTarget?.path).toBe("/workspace/a.ts");
    expect(viewerState().fileViewerTabs.map((tab) => tab.path)).toEqual([
      "/workspace/a.ts",
      "/workspace/c.ts",
    ]);
  });

  it("preserves tabs when the panel closes and clears them on mode changes", () => {
    const { openFileViewer, closeFileViewer, toggleFileViewer, setMode } =
      useAppStore.getState();
    openFileViewer({ path: "a.ts", type: "file" });
    openFileViewer({ path: "b.ts", type: "file" });

    closeFileViewer();
    expect(viewerState().fileViewerOpen).toBe(false);
    expect(viewerState().fileViewerTabs).toHaveLength(2);
    toggleFileViewer();
    expect(viewerState().fileViewerOpen).toBe(true);
    expect(viewerState().fileViewerTabs).toHaveLength(2);

    setMode("chat");
    expect(viewerState().fileViewerOpen).toBe(false);
    expect(viewerState().fileViewerTarget).toBeNull();
    expect(viewerState().fileViewerTabs).toEqual([]);
  });
});

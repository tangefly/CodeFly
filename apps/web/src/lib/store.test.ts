import type { AgentSession } from "@codefly/protocol";
import { beforeEach, describe, expect, it } from "vitest";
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

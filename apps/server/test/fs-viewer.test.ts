import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentSession } from "@codefly/protocol";
import { AppError } from "../src/http/errors.js";
import { registerFsRoutes } from "../src/routes/fs.js";
import type { SessionStore } from "../src/session/store.js";

describe("session filesystem viewer", () => {
  let base: string;
  let workspace: string;
  let outside: string;
  let dataDir: string;
  let session: AgentSession;
  let app: FastifyInstance;

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "codefly-fs-viewer-"));
    workspace = path.join(base, "workspace");
    outside = path.join(base, "outside");
    dataDir = path.join(base, "data");
    await Promise.all([mkdir(workspace), mkdir(outside), mkdir(dataDir)]);
    await mkdir(path.join(workspace, "nested"));
    await writeFile(path.join(workspace, "notes.txt"), "hello viewer\n");
    await writeFile(path.join(outside, "secret.txt"), "outside secret\n");

    session = {
      id: "s_viewer",
      kind: "agent",
      title: "Viewer",
      workspaceRoot: workspace,
      mode: "read-only",
      approvalPolicy: "never",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      lastDenial: null,
    };
    const sessions = {
      getAgentOrThrow(id: string) {
        if (id !== session.id) {
          throw new AppError("SESSION_NOT_FOUND", `unknown session: ${id}`, 404);
        }
        return session;
      },
    } as unknown as SessionStore;

    app = Fastify();
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) {
        return reply.code(error.statusCode).send({
          error: { code: error.code, message: error.message },
        });
      }
      return reply.code(500).send({
        error: { code: "INTERNAL", message: "internal" },
      });
    });
    registerFsRoutes(app, {
      sessions,
      audit: null as never,
      dataDir,
      maxReadBytes: 32,
      maxWriteBytes: 1024,
    });
  });

  afterEach(async () => {
    await app.close();
    await rm(base, { recursive: true, force: true });
  });

  function inject(route: "list" | "read", target?: string) {
    const query = target === undefined ? "" : `?path=${encodeURIComponent(target)}`;
    return app.inject({
      method: "GET",
      url: `/api/sessions/${session.id}/fs/${route}${query}`,
    });
  }

  it("lists and reads workspace files, including absolute paths inside the workspace", async () => {
    const listed = await inject("list");
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toMatchObject({
      path: workspace,
      entries: expect.arrayContaining([
        expect.objectContaining({
          name: "nested",
          path: path.join(workspace, "nested"),
          type: "directory",
          size: expect.any(Number),
          mtime: expect.any(String),
        }),
        expect.objectContaining({
          name: "notes.txt",
          path: path.join(workspace, "notes.txt"),
          type: "file",
          size: Buffer.byteLength("hello viewer\n"),
          mtime: expect.any(String),
        }),
      ]),
    });

    const relativeRead = await inject("read", "notes.txt");
    expect(relativeRead.statusCode).toBe(200);
    expect(relativeRead.json()).toEqual({
      path: path.join(workspace, "notes.txt"),
      content: "hello viewer\n",
      size: Buffer.byteLength("hello viewer\n"),
      mtime: expect.any(String),
    });

    const absoluteRead = await inject("read", path.join(workspace, "notes.txt"));
    expect(absoluteRead.statusCode).toBe(200);
    expect(absoluteRead.json()).toMatchObject({ content: "hello viewer\n" });
  });

  it("allows symlinks whose canonical target remains in the workspace", async () => {
    await symlink(path.join(workspace, "notes.txt"), path.join(workspace, "alias.txt"));

    const response = await inject("read", "alias.txt");

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      path: path.join(workspace, "alias.txt"),
      content: "hello viewer\n",
    });
  });

  it("rejects relative escapes and absolute paths outside the workspace", async () => {
    const cases = [
      { route: "list", relative: "../outside", absolute: outside },
      {
        route: "read",
        relative: "../outside/secret.txt",
        absolute: path.join(outside, "secret.txt"),
      },
    ] as const;

    for (const testCase of cases) {
      for (const target of [testCase.relative, testCase.absolute]) {
        const response = await inject(testCase.route, target);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({
          error: { code: "SANDBOX_DENIED" },
        });
      }
    }
  });

  it("rejects symlinks that escape the workspace", async () => {
    await symlink(outside, path.join(workspace, "escape-dir"), "dir");
    await symlink(
      path.join(outside, "secret.txt"),
      path.join(workspace, "escape-file"),
      "file",
    );

    for (const [route, target] of [
      ["list", "escape-dir"],
      ["read", "escape-file"],
    ] as const) {
      const response = await inject(route, target);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({
        error: { code: "SANDBOX_DENIED" },
      });
    }
  });

  it("denies CodeFly data and credential files through the read fence", async () => {
    await symlink(dataDir, path.join(workspace, "data-link"), "dir");
    await writeFile(path.join(workspace, ".npmrc"), "secret\n");

    const dataResponse = await inject("list", "data-link");
    expect(dataResponse.statusCode).toBe(403);
    expect(dataResponse.json()).toMatchObject({
      error: { code: "FS_READ_DENIED" },
    });

    const credentialResponse = await inject("read", ".npmrc");
    expect(credentialResponse.statusCode).toBe(403);
    expect(credentialResponse.json()).toMatchObject({
      error: { code: "FS_READ_DENIED" },
    });
  });

  it("returns 404 AppErrors for missing paths and dangling symlinks", async () => {
    for (const route of ["list", "read"] as const) {
      const missing = await inject(route, "missing");
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toMatchObject({ error: { code: "FS_NOT_FOUND" } });
    }

    await symlink(path.join(workspace, "missing-target"), path.join(workspace, "dangling"));
    const dangling = await inject("read", "dangling");
    expect(dangling.statusCode).toBe(404);
    expect(dangling.json()).toMatchObject({ error: { code: "FS_NOT_FOUND" } });
  });

  it("returns a 400 AppError for symlink loops instead of a 500", async () => {
    await symlink("loop-b", path.join(workspace, "loop-a"));
    await symlink("loop-a", path.join(workspace, "loop-b"));

    const response = await inject("read", "loop-a");

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "FS_ERROR" } });
  });

  it("preserves directory, read-limit, and NUL-binary errors", async () => {
    const directory = await inject("read", "nested");
    expect(directory.statusCode).toBe(400);
    expect(directory.json()).toMatchObject({ error: { code: "FS_IS_DIRECTORY" } });

    await writeFile(path.join(workspace, "large.txt"), "x".repeat(33));
    const large = await inject("read", "large.txt");
    expect(large.statusCode).toBe(413);
    expect(large.json()).toMatchObject({ error: { code: "FS_TOO_LARGE" } });

    await writeFile(path.join(workspace, "binary.bin"), Buffer.from([0, 1, 2]));
    const binary = await inject("read", "binary.bin");
    expect(binary.statusCode).toBe(415);
    expect(binary.json()).toMatchObject({ error: { code: "FS_BINARY" } });

    const fileList = await inject("list", "notes.txt");
    expect(fileList.statusCode).toBe(400);
    expect(fileList.json()).toMatchObject({ error: { code: "FS_ERROR" } });
  });
});

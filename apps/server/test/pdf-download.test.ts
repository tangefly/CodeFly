import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { downloadPdfFromUrl } from "../src/paper/pdf-download.js";

const PDF = Buffer.concat([
  Buffer.from("%PDF-1.4\n"),
  Buffer.from("x".repeat(512)),
  Buffer.from("\n%%EOF\n"),
]);

describe("downloadPdfFromUrl", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-pdf-download-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("downloads a public PDF and follows safe redirects", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      if (url === "https://publisher.example/paper") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example/files/paper.pdf" },
        });
      }
      return new Response(PDF, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
    }) as typeof fetch;

    const target = path.join(dir, "paper.pdf");
    const result = await downloadPdfFromUrl(
      "https://publisher.example/paper",
      target,
      {
        maxBytes: 10_000,
        timeoutMs: 5_000,
        fetchImpl,
        resolveHost: async () => ["93.184.216.34"],
      },
    );
    expect(result).toBe(target);
    expect(urls).toEqual([
      "https://publisher.example/paper",
      "https://cdn.example/files/paper.pdf",
    ]);
    expect((await readFile(target)).subarray(0, 5).toString("latin1")).toBe(
      "%PDF-",
    );
  });

  it("blocks private DNS answers and private redirects", async () => {
    const fetchImpl = (async () =>
      new Response(PDF, { status: 200 })) as typeof fetch;
    await expect(
      downloadPdfFromUrl("https://internal.example/paper.pdf", path.join(dir, "a.pdf"), {
        maxBytes: 10_000,
        timeoutMs: 5_000,
        fetchImpl,
        resolveHost: async () => ["10.0.0.5"],
      }),
    ).rejects.toMatchObject({ code: "PDF_DOWNLOAD_BLOCKED" });

    const redirectFetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1/secret.pdf" },
      })) as typeof fetch;
    await expect(
      downloadPdfFromUrl("https://public.example/paper", path.join(dir, "b.pdf"), {
        maxBytes: 10_000,
        timeoutMs: 5_000,
        fetchImpl: redirectFetch,
        resolveHost: async () => ["93.184.216.34"],
      }),
    ).rejects.toMatchObject({ code: "PDF_DOWNLOAD_BLOCKED" });
  });

  it("rejects non-PDF responses and oversized files", async () => {
    const htmlFetch = (async () =>
      new Response("<html>login required</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      })) as typeof fetch;
    await expect(
      downloadPdfFromUrl("https://publisher.example/paper.pdf", path.join(dir, "c.pdf"), {
        maxBytes: 10_000,
        timeoutMs: 5_000,
        fetchImpl: htmlFetch,
        resolveHost: async () => ["93.184.216.34"],
      }),
    ).rejects.toMatchObject({ code: "PDF_NOT_PDF" });

    const largeFetch = (async () =>
      new Response(PDF, { status: 200 })) as typeof fetch;
    await expect(
      downloadPdfFromUrl("https://publisher.example/paper.pdf", path.join(dir, "d.pdf"), {
        maxBytes: 100,
        timeoutMs: 5_000,
        fetchImpl: largeFetch,
        resolveHost: async () => ["93.184.216.34"],
      }),
    ).rejects.toMatchObject({ code: "PDF_TOO_LARGE" });
  });
});

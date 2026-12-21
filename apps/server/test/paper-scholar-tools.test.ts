import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AcademicPaper, PaperSession } from "@codefly/protocol";
import type { ArxivClient } from "../src/paper/arxiv-client.js";
import { PaperLibraryStore } from "../src/paper/library-store.js";
import type { ScholarClient } from "../src/paper/scholar-client.js";
import type { PaperTextStore } from "../src/paper/text-store.js";
import {
  PaperToolExecutor,
  type PaperToolContext,
} from "../src/paper/tools.js";

const academicPaper: AcademicPaper = {
  title: "Conference Paper on Retrieval",
  authors: ["Ada Lovelace", "Alan Turing"],
  abstract: "A conference paper about retrieval.",
  publishedAt: "2024-12-10",
  venue: "NeurIPS",
  venueType: "conference",
  doi: "10.5555/conf.rag",
  arxivId: null,
  pdfUrl: "https://example.org/paper.pdf",
  absUrl: "https://doi.org/10.5555/conf.rag",
  citationCount: 12,
  categories: ["Computer Science"],
  primaryCategory: null,
  comment: null,
  journalRef: null,
  semanticScholarId: "s2-1",
  openAlexId: "W123",
  sources: ["semantic_scholar", "crossref"],
};

function fakeText(): PaperTextStore {
  return {
    outline: async (paperId: string) => ({
      paperId,
      pageCount: 3,
      charCount: 3000,
      sections: [{ title: "Abstract", startPage: 1, endPage: 1 }],
    }),
    readPages: async (
      _paperId: string,
      startPage: number,
      endPage: number,
    ) => ({
      text: "paper content",
      startPage,
      endPage,
      chars: 100,
    }),
    readSection: async () => ({
      text: "section content",
      section: { title: "Abstract", startPage: 1, endPage: 1 },
      startPage: 1,
      endPage: 1,
      chars: 100,
    }),
    search: async () => [{ page: 1, excerpt: "retrieval" }],
    ensurePdf: async () => "/tmp/paper.pdf",
    delete: async () => undefined,
  } as unknown as PaperTextStore;
}

function fakeArxiv(): ArxivClient {
  return {
    search: async () => [],
    getById: async () => {
      throw new Error("not used");
    },
  } as unknown as ArxivClient;
}

describe("paper scholar and web tools", () => {
  let dir: string;
  let library: PaperLibraryStore;
  let session: PaperSession;
  let contextIds: string[];
  let scholarCalls: unknown[];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-paper-scholar-"));
    library = new PaperLibraryStore(path.join(dir, "library.json"));
    await library.init();
    session = {
      id: "s_paper",
      kind: "paper",
      title: "paper",
      workspaceRoot: null,
      paperIds: [],
      mode: "read-only",
      approvalPolicy: "never",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastDenial: null,
    };
    contextIds = [];
    scholarCalls = [];
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  });

  function fakeScholar(): ScholarClient {
    return {
      search: async (options: { query: string }) => ({
        papers: [academicPaper],
        errors: [],
        sourceCounts: { semantic_scholar: 1, crossref: 1 },
        query: options.query,
        venue: null,
      }),
      resolveReference: async (ref: unknown) => {
        scholarCalls.push(ref);
        return academicPaper;
      },
    } as unknown as ScholarClient;
  }

  function executor(options: {
    searchEndpoint?: () => {
      url: string;
      apiKey: string;
      timeoutMs: number;
    } | null;
  } = {}): PaperToolExecutor {
    return new PaperToolExecutor({
      library,
      text: fakeText(),
      arxiv: fakeArxiv(),
      scholar: fakeScholar(),
      searchEndpoint: options.searchEndpoint,
    });
  }

  function context(): PaperToolContext {
    return {
      session,
      signal: new AbortController().signal,
      emit: () => undefined,
      progress: () => undefined,
      toolCallId: "call_test",
      maxReadChars: 20_000,
      addToContext: async (paperId) => {
        contextIds.push(paperId);
        session = { ...session, paperIds: [...session.paperIds, paperId] };
        return session;
      },
    };
  }

  it("exposes web_search only when a search API is configured", () => {
    const names = executor()
      .definitions()
      .map((definition) => definition.function.name);
    expect(names).toContain("scholar_search");
    expect(names).toContain("scholar_get");
    expect(names).not.toContain("web_search");

    const withSearch = executor({
      searchEndpoint: () => ({
        url: "https://api.deepseek.com/v1/tools/search",
        apiKey: "key",
        timeoutMs: 10_000,
      }),
    })
      .definitions()
      .map((definition) => definition.function.name);
    expect(withSearch).toContain("web_search");
  });

  it("runs scholar_search and returns structured results", async () => {
    const result = await executor().execute(
      "scholar_search",
      JSON.stringify({ query: "retrieval", venue: "NeurIPS", year_from: 2024 }),
      context(),
    );
    expect(result.status).toBe("complete");
    expect(result.meta?.kind).toBe("scholar");
    expect(result.meta?.venue).toBe("NeurIPS");
    expect(result.meta?.resultCount).toBe(1);
    expect(result.content).toContain("NeurIPS");
    expect(result.content).toContain("DOI: 10.5555/conf.rag");
    expect(result.content).toContain("https://example.org/paper.pdf");
    const data = result.meta?.data as { results: AcademicPaper[] };
    expect(data.results[0]?.doi).toBe("10.5555/conf.rag");
  });

  it("rejects scholar_search without query, venue or categories", async () => {
    const result = await executor().execute("scholar_search", "{}", context());
    expect(result.status).toBe("error");
    expect(result.content).toContain("Invalid tool arguments");
  });

  it("looks up a DOI with scholar_get", async () => {
    const result = await executor().execute(
      "scholar_get",
      JSON.stringify({ doi: "https://doi.org/10.5555/conf.rag" }),
      context(),
    );
    expect(result.status).toBe("complete");
    expect(result.meta?.kind).toBe("scholar");
    expect(result.meta?.doi).toBe("10.5555/conf.rag");
    expect(result.content).toContain("Conference Paper on Retrieval");
    expect(result.content).toContain("Library: not added");
    expect(scholarCalls).toHaveLength(1);
  });

  it("adds a paper by DOI once and reads it", async () => {
    const added = await executor().execute(
      "library_add",
      JSON.stringify({ doi: "10.5555/conf.rag", tags: ["conf"] }),
      context(),
    );
    expect(added.status).toBe("complete");
    expect(added.content).toContain("added to library");
    const paper = library.getByDoi("10.5555/conf.rag");
    expect(paper?.venue).toBe("NeurIPS");
    expect(paper?.tags).toEqual(["conf"]);
    expect(contextIds).toEqual([paper?.id]);

    const again = await executor().execute(
      "library_add",
      JSON.stringify({ doi: "10.5555/conf.rag" }),
      context(),
    );
    expect(again.status).toBe("complete");
    expect(again.content).toContain("already in library");
    expect(library.list().total).toBe(1);

    const read = await executor().execute(
      "paper_read",
      JSON.stringify({ paper_id: paper?.id, pages: "1-2" }),
      context(),
    );
    expect(read.status).toBe("complete");
    expect(read.content).toContain("paper content");
    expect(read.meta?.paperTitle).toBe("Conference Paper on Retrieval");
  });

  it("reads a DOI paper without adding it to the library", async () => {
    const read = await executor().execute(
      "paper_read",
      JSON.stringify({ doi: "10.5555/conf.rag", pages: "1" }),
      context(),
    );
    expect(read.status).toBe("complete");
    expect(read.content).toContain("paper content");
    expect((read.meta?.data as { inLibrary?: boolean }).inLibrary).toBe(false);
    expect(library.list().total).toBe(0);
    expect(library.getByDoi("10.5555/conf.rag")).toBeDefined();
    expect(library.isInLibrary(read.meta?.paperId as string)).toBe(false);

    const added = await executor().execute(
      "library_add",
      JSON.stringify({ paper_id: read.meta?.paperId }),
      context(),
    );
    expect(added.status).toBe("complete");
    expect(added.content).toContain("added to library");
    expect(library.list().total).toBe(1);
  });

  it("runs web_search through the configured search API", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                title: "NeurIPS 2026 deadlines announced",
                url: "https://example.org/neurips",
                summary: "Latest conference news.",
                site_name: "Example",
                date: "2026-12-01",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const result = await executor({
      searchEndpoint: () => ({
        url: "https://api.deepseek.com/v1/tools/search",
        apiKey: "key",
        timeoutMs: 10_000,
      }),
    }).execute(
      "web_search",
      JSON.stringify({ query: "NeurIPS 2026 deadline" }),
      context(),
    );
    expect(result.status).toBe("complete");
    expect(result.meta?.kind).toBe("search");
    expect(result.content).toContain("NeurIPS 2026 deadlines announced");
  });
});

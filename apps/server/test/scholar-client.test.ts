import { describe, expect, it, vi } from "vitest";
import type { ArxivPaper } from "@codefly/protocol";
import type { ArxivClient } from "../src/paper/arxiv-client.js";
import { ScholarClient, venueMatches } from "../src/paper/scholar-client.js";
import {
  extractDoiFromUrl,
  normalizeDoi,
  normalizeOpenAlexId,
  normalizeSemanticScholarId,
} from "../src/paper/scholar-id.js";

const arxivPaper: ArxivPaper = {
  arxivId: "2401.00001",
  version: 1,
  title: "Retrieval Augmented Generation for Conferences",
  authors: ["Ada Lovelace"],
  abstract: "arXiv abstract.",
  categories: ["cs.CL"],
  primaryCategory: "cs.CL",
  publishedAt: "2024-01-02T00:00:00Z",
  updatedAt: "2024-01-03T00:00:00Z",
  pdfUrl: "https://arxiv.org/pdf/2401.00001v1",
  absUrl: "https://arxiv.org/abs/2401.00001",
  comment: null,
  journalRef: null,
  doi: null,
};

function fakeArxiv(): ArxivClient {
  return {
    search: async () => [arxivPaper],
    getById: async () => arxivPaper,
  } as unknown as ArxivClient;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface Handlers {
  semanticScholar?: (url: URL) => Response;
  openalex?: (url: URL) => Response;
  crossref?: (url: URL) => Response;
}

function makeClient(handlers: Handlers): {
  client: ScholarClient;
  urls: URL[];
} {
  const urls: URL[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url =
      input instanceof URL
        ? input
        : new URL(typeof input === "string" ? input : input.url);
    urls.push(url);
    if (url.hostname === "api.semanticscholar.org") {
      if (handlers.semanticScholar !== undefined) {
        return handlers.semanticScholar(url);
      }
      return json({ error: "unexpected" }, 400);
    }
    if (url.hostname === "api.openalex.org") {
      if (handlers.openalex !== undefined) return handlers.openalex(url);
      return json({ error: "unexpected" }, 400);
    }
    if (url.hostname === "api.crossref.org") {
      if (handlers.crossref !== undefined) return handlers.crossref(url);
      return json({ error: "unexpected" }, 400);
    }
    return json({ error: "unexpected host" }, 400);
  }) as typeof fetch;

  const client = new ScholarClient({
    arxiv: fakeArxiv(),
    fetchImpl,
    minIntervals: { semantic_scholar: 0, openalex: 0, crossref: 0, arxiv: 0 },
  });
  return { client, urls };
}

const S2_RESPONSE = {
  data: [
    {
      paperId: "s2-paper-1",
      title: "Retrieval Augmented Generation for Conferences",
      authors: [{ name: "Ada Lovelace" }, { name: "Alan Turing" }],
      abstract: null,
      year: 2024,
      venue: "NeurIPS",
      publicationVenue: { name: "NeurIPS", type: "conference" },
      publicationDate: "2024-12-10",
      externalIds: { DOI: "10.5555/CONF.RAG", ArXiv: "2401.00001" },
      openAccessPdf: { url: "https://example.org/rag.pdf" },
      citationCount: 42,
      url: "https://www.semanticscholar.org/paper/s2-paper-1",
      fieldsOfStudy: ["Computer Science"],
      publicationTypes: ["Conference"],
    },
    {
      paperId: "s2-paper-2",
      title: "A Different Paper on Agents",
      authors: [{ name: "Grace Hopper" }],
      abstract: "Agentic systems.",
      year: 2024,
      venue: "ICML",
      publicationVenue: { name: "ICML", type: "conference" },
      publicationDate: "2024-07-01",
      externalIds: {},
      openAccessPdf: null,
      citationCount: 3,
      url: "https://www.semanticscholar.org/paper/s2-paper-2",
      fieldsOfStudy: ["Computer Science"],
    },
  ],
};

const CROSSREF_RESPONSE = {
  message: {
    items: [
      {
        DOI: "10.5555/conf.rag",
        title: ["Retrieval Augmented Generation for Conferences"],
        author: [
          { given: "Ada", family: "Lovelace" },
          { given: "Alan", family: "Turing" },
        ],
        abstract:
          "<jats:p>We study <jats:italic>retrieval augmented generation</jats:italic> at conferences.</jats:p>",
        "container-title": ["NeurIPS"],
        published: { "date-parts": [[2024, 12, 10]] },
        type: "proceedings-article",
        URL: "https://doi.org/10.5555/conf.rag",
        link: [
          {
            URL: "https://example.org/crossref-rag.pdf",
            "content-type": "application/pdf",
          },
        ],
        "is-referenced-by-count": 41,
      },
      {
        DOI: "10.1234/journal.article",
        title: ["Journal Paper on Retrieval"],
        author: [{ given: "Ada", family: "Lovelace" }],
        abstract: "<jats:p>Journal abstract.</jats:p>",
        "container-title": ["Journal of Retrieval"],
        published: { "date-parts": [[2023, 5, 1]] },
        type: "journal-article",
        URL: "https://doi.org/10.1234/journal.article",
        "is-referenced-by-count": 5,
        subject: ["Information Retrieval"],
      },
    ],
  },
};

const OPENALEX_RESPONSE = {
  results: [
    {
      id: "https://openalex.org/W123",
      doi: "https://doi.org/10.1234/journal.article",
      display_name: "Journal Paper on Retrieval",
      publication_year: 2023,
      publication_date: "2023-05-01",
      authorships: [{ author: { display_name: "Ada Lovelace" } }],
      abstract_inverted_index: {
        We: [0],
        study: [1],
        retrieval: [2],
      },
      primary_location: {
        landing_page_url: "https://example.org/journal-article",
        pdf_url: "https://example.org/journal.pdf",
        source: { display_name: "Journal of Retrieval", type: "journal" },
      },
      best_oa_location: {
        pdf_url: "https://example.org/journal-oa.pdf",
        landing_page_url: "https://example.org/journal-article",
      },
      locations: [],
      cited_by_count: 12,
      type: "article",
      keywords: [{ display_name: "Retrieval" }],
      primary_topic: { field: { display_name: "Computer Science" } },
    },
  ],
};

describe("scholar identifier helpers", () => {
  it("normalizes DOIs and extracts them from publisher URLs", () => {
    expect(normalizeDoi("https://doi.org/10.1145/3292500.3330701")).toBe(
      "10.1145/3292500.3330701",
    );
    expect(normalizeDoi("doi:10.1145/3292500.3330701")).toBe(
      "10.1145/3292500.3330701",
    );
    expect(normalizeDoi("not a doi")).toBeNull();
    expect(
      normalizeDoi("https://dl.acm.org/doi/10.1145/3292500.3330701"),
    ).toBeNull();
    expect(
      extractDoiFromUrl("https://dl.acm.org/doi/10.1145/3292500.3330701"),
    ).toBe("10.1145/3292500.3330701");
  });

  it("normalizes OpenAlex and Semantic Scholar ids", () => {
    expect(normalizeOpenAlexId("https://openalex.org/W123456")).toBe("W123456");
    expect(normalizeOpenAlexId("w123456")).toBe("W123456");
    expect(normalizeOpenAlexId("not-an-id")).toBeNull();
    expect(
      normalizeSemanticScholarId(
        "https://www.semanticscholar.org/paper/Title/abc123def",
      ),
    ).toBe("abc123def");
  });

  it("matches venue abbreviations against full names", () => {
    expect(
      venueMatches(
        "Advances in Neural Information Processing Systems",
        "NeurIPS",
      ),
    ).toBe(true);
    expect(venueMatches("NeurIPS", "neurips")).toBe(true);
    expect(venueMatches("Journal of Retrieval", "NeurIPS")).toBe(false);
    expect(venueMatches(null, "NeurIPS")).toBe(false);
    expect(venueMatches("anything", undefined)).toBe(true);
  });
});

describe("ScholarClient.search", () => {
  it("merges Semantic Scholar and Crossref results by DOI", async () => {
    const { client, urls } = makeClient({
      semanticScholar: () => json(S2_RESPONSE),
      crossref: () => json(CROSSREF_RESPONSE),
    });
    const result = await client.search({
      query: "retrieval augmented generation",
      sources: ["semantic_scholar", "crossref"],
      venue: "NeurIPS",
      yearFrom: 2024,
      yearTo: 2024,
      maxResults: 10,
    });

    expect(result.errors).toEqual([]);
    expect(result.papers).toHaveLength(1);
    const paper = result.papers[0]!;
    expect(paper.title).toBe("Retrieval Augmented Generation for Conferences");
    expect(paper.doi).toBe("10.5555/conf.rag");
    expect(paper.arxivId).toBe("2401.00001");
    expect(paper.venue).toBe("NeurIPS");
    expect(paper.venueType).toBe("conference");
    expect(paper.citationCount).toBe(42);
    expect(paper.pdfUrl).toBe("https://example.org/rag.pdf");
    expect(paper.abstract).toContain("retrieval augmented generation");
    expect(paper.sources).toEqual(["semantic_scholar", "crossref"]);
    expect(result.sourceCounts).toEqual({
      semantic_scholar: 1,
      crossref: 1,
    });

    const s2Url = urls.find(
      (url) => url.hostname === "api.semanticscholar.org",
    )!;
    expect(s2Url.searchParams.get("query")).toBe(
      "retrieval augmented generation",
    );
    expect(s2Url.searchParams.get("venue")).toBe("NeurIPS");
    expect(s2Url.searchParams.get("year")).toBe("2024-2024");
    const crossrefUrl = urls.find((url) => url.hostname === "api.crossref.org")!;
    const crossrefFilter = crossrefUrl.searchParams.get("filter") ?? "";
    expect(crossrefFilter).toContain("from-pub-date:2024-01-01");
    expect(crossrefFilter).toContain("until-pub-date:2024-12-31");
    expect(crossrefFilter).toContain("type:journal-article");
    expect(crossrefFilter).toContain("type:proceedings-article");
  });

  it("parses OpenAlex works including inverted abstracts and missing venues", async () => {
    const { client } = makeClient({
      openalex: () => json(OPENALEX_RESPONSE),
    });
    const result = await client.search({
      query: "retrieval",
      sources: ["openalex"],
      maxResults: 5,
    });
    expect(result.papers).toHaveLength(1);
    const paper = result.papers[0]!;
    expect(paper.title).toBe("Journal Paper on Retrieval");
    expect(paper.abstract).toBe("We study retrieval");
    expect(paper.venue).toBe("Journal of Retrieval");
    expect(paper.venueType).toBe("journal");
    expect(paper.doi).toBe("10.1234/journal.article");
    expect(paper.openAlexId).toBe("W123");
    expect(paper.citationCount).toBe(12);
    expect(paper.pdfUrl).toBe("https://example.org/journal-oa.pdf");
    expect(paper.categories).toContain("Retrieval");
  });

  it("sorts by newest and cited after merging", async () => {
    const { client } = makeClient({
      semanticScholar: () => json(S2_RESPONSE),
      crossref: () => json(CROSSREF_RESPONSE),
    });
    const cited = await client.search({
      query: "retrieval",
      sources: ["semantic_scholar", "crossref"],
      sort: "cited",
      maxResults: 10,
    });
    expect(cited.papers.map((paper) => paper.title)).toEqual([
      "Retrieval Augmented Generation for Conferences",
      "Journal Paper on Retrieval",
      "A Different Paper on Agents",
    ]);
  });

  it("returns partial results when one source fails", async () => {
    const { client } = makeClient({
      semanticScholar: () => json({ message: "bad key" }, 401),
      crossref: () => json(CROSSREF_RESPONSE),
    });
    const result = await client.search({
      query: "retrieval",
      sources: ["semantic_scholar", "crossref"],
      maxResults: 10,
    });
    expect(result.papers.length).toBeGreaterThan(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.source).toBe("semantic_scholar");
    expect(result.errors[0]?.message).toContain("HTTP 401");
  });

  it("throws when every requested source fails", async () => {
    const { client } = makeClient({
      semanticScholar: () => json({ message: "bad key" }, 401),
      crossref: () => json({ message: "bad" }, 403),
    });
    await expect(
      client.search({
        query: "retrieval",
        sources: ["semantic_scholar", "crossref"],
      }),
    ).rejects.toMatchObject({ code: "SCHOLAR_UNAVAILABLE" });
  });

  it("includes arXiv when requested and caches identical requests", async () => {
    const crossref = vi.fn(() => json(CROSSREF_RESPONSE));
    const { client } = makeClient({
      crossref,
      semanticScholar: () => json(S2_RESPONSE),
      openalex: () => json(OPENALEX_RESPONSE),
    });
    const first = await client.search({
      query: "retrieval",
      sources: ["arxiv"],
      maxResults: 5,
    });
    expect(first.papers[0]?.arxivId).toBe("2401.00001");
    expect(first.papers[0]?.sources).toEqual(["arxiv"]);

    const second = await client.search({
      query: "retrieval",
      sources: ["arxiv"],
      maxResults: 5,
    });
    expect(second.papers).toHaveLength(1);
    expect(crossref).not.toHaveBeenCalled();
  });
});

describe("ScholarClient lookups", () => {
  it("resolves a DOI through Crossref and enriches from OpenAlex", async () => {
    const { client, urls } = makeClient({
      crossref: () =>
        json({ message: CROSSREF_RESPONSE.message.items[1] }, 200),
      openalex: (url) => {
        if (url.searchParams.get("filter")?.includes("10.1234")) {
          return json({ results: [OPENALEX_RESPONSE.results[0]] });
        }
        return json({}, 404);
      },
      semanticScholar: () => json({ message: "bad key" }, 401),
    });
    const paper = await client.getByDoi("10.1234/journal.article");
    expect(paper.title).toBe("Journal Paper on Retrieval");
    expect(paper.doi).toBe("10.1234/journal.article");
    expect(paper.openAlexId).toBe("W123");
    expect(paper.abstract).toBe("We study retrieval");
    expect(paper.sources).toEqual(["crossref", "openalex"]);
    expect(
      urls.some(
        (url) =>
          url.hostname === "api.crossref.org" &&
          url.pathname.includes("10.1234/journal.article"),
      ),
    ).toBe(true);
  });

  it("throws a clear error for unknown DOIs", async () => {
    const { client } = makeClient({
      crossref: () => json({ message: "not found" }, 404),
      openalex: () => json({ results: [] }),
      semanticScholar: () => json({ message: "not found" }, 404),
    });
    await expect(
      client.getByDoi("10.9999/missing"),
    ).rejects.toMatchObject({ code: "SCHOLAR_NOT_FOUND" });
  });

  it("resolves arXiv and DOI URLs through resolveReference", async () => {
    const { client } = makeClient({
      crossref: (url) =>
        url.pathname.includes("10.1234")
          ? json({ message: CROSSREF_RESPONSE.message.items[1] })
          : json({ message: "not found" }, 404),
      openalex: () => json({ message: "not found" }, 404),
      semanticScholar: () => json({ message: "not found" }, 404),
    });
    const arxiv = await client.resolveReference({
      url: "https://arxiv.org/abs/2401.00001",
    });
    expect(arxiv.arxivId).toBe("2401.00001");

    const doi = await client.resolveReference({
      url: "https://doi.org/10.1234/journal.article",
    });
    expect(doi.doi).toBe("10.1234/journal.article");
  });
});

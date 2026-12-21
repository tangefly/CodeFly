import {
  SCHOLAR_SOURCES,
  type AcademicPaper,
  type ArxivPaper,
  type PaperVenueType,
  type ScholarSource,
} from "@codefly/protocol";
import type { ArxivClient } from "./arxiv-client.js";
import { normalizeArxivId } from "./arxiv-id.js";
import {
  doiUrl,
  extractDoiFromUrl,
  normalizeDoi,
  normalizeOpenAlexId,
  normalizeSemanticScholarId,
} from "./scholar-id.js";

const USER_AGENT = "CodeFly/0.1 (local paper assistant)";
const SEARCH_CACHE_TTL_MS = 10 * 60_000;
const SEARCH_CACHE_MAX = 100;
const MAX_RESULTS = 50;

const SOURCE_LABEL: Record<ScholarSource, string> = {
  semantic_scholar: "Semantic Scholar",
  openalex: "OpenAlex",
  crossref: "Crossref",
  arxiv: "arXiv",
};

const SOURCE_HINT: Partial<Record<ScholarSource, string>> = {
  semantic_scholar: "可通过 CODEFLY_SEMANTIC_SCHOLAR_API_KEY 配置 API Key",
  openalex: "可通过 CODEFLY_OPENALEX_API_KEY 配置 API Key",
};

const DEFAULT_MIN_INTERVAL_MS: Record<ScholarSource, number> = {
  semantic_scholar: 1100,
  openalex: 250,
  crossref: 120,
  arxiv: 0,
};

const S2_FIELDS =
  "title,authors,abstract,year,venue,publicationVenue,publicationDate,externalIds,openAccessPdf,citationCount,url,fieldsOfStudy,publicationTypes,journal";
const OPENALEX_SELECT =
  "id,doi,ids,display_name,title,publication_year,publication_date,authorships,abstract_inverted_index,primary_location,best_oa_location,locations,cited_by_count,type,keywords,primary_topic";
const CROSSREF_SELECT =
  "DOI,title,author,abstract,container-title,short-container-title,event,published,published-online,published-print,issued,type,URL,link,is-referenced-by-count,subject";

const CROSSREF_ALLOWED_TYPES = new Set([
  "journal-article",
  "proceedings-article",
  "book-chapter",
  "posted-content",
]);

const OPENALEX_EXCLUDED_TYPES = new Set([
  "paratext",
  "peer-review",
  "dataset",
  "editorial",
  "erratum",
  "libguides",
  "supplementary-materials",
  "standard",
  "grant",
]);

const VENUE_ALIASES: Record<string, string[]> = {
  neurips: ["neural information processing systems"],
  nips: ["neurips", "neural information processing systems"],
  icml: ["international conference on machine learning"],
  iclr: ["international conference on learning representations"],
  acl: ["annual meeting of the association for computational linguistics"],
  emnlp: ["empirical methods in natural language processing"],
  naacl: [
    "north american chapter of the association for computational linguistics",
  ],
  cvpr: ["computer vision and pattern recognition"],
  iccv: ["international conference on computer vision"],
  eccv: ["european conference on computer vision"],
  aaai: ["aaai conference on artificial intelligence"],
  ijcai: ["international joint conference on artificial intelligence"],
  kdd: ["knowledge discovery and data mining"],
  sigir: ["research and development in information retrieval"],
};

export class ScholarError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ScholarError";
    this.code = code;
  }
}

export interface ScholarSearchOptions {
  query: string;
  sources?: ScholarSource[];
  venue?: string;
  yearFrom?: number;
  yearTo?: number;
  categories?: string[];
  sort?: "relevance" | "newest" | "cited";
  maxResults?: number;
  signal?: AbortSignal;
}

export interface ScholarSourceFailure {
  source: ScholarSource;
  message: string;
}

export interface ScholarSearchResult {
  papers: AcademicPaper[];
  errors: ScholarSourceFailure[];
  sourceCounts: Partial<Record<ScholarSource, number>>;
  query: string;
  venue: string | null;
}

export interface ScholarReferenceInput {
  doi?: string;
  arxivId?: string;
  semanticScholarId?: string;
  openAlexId?: string;
  url?: string;
}

export interface ScholarClientOptions {
  arxiv: ArxivClient;
  contactEmail?: string;
  semanticScholarApiKey?: string;
  openAlexApiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  minIntervals?: Partial<Record<ScholarSource, number>>;
}

interface CacheEntry {
  at: number;
  data: unknown;
}

interface SourceQueue {
  tail: Promise<void>;
  last: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function stringList(value: unknown, max = 32): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of asArray(value)) {
    let text = "";
    if (typeof entry === "string") text = entry.trim();
    else if (isRecord(entry)) {
      text =
        nonEmpty(entry.display_name) ??
        nonEmpty(entry.name) ??
        nonEmpty(entry.title) ??
        "";
    }
    if (text === "") continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(text);
    if (result.length >= max) break;
  }
  return result;
}

function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeVenueType(value: unknown): PaperVenueType | null {
  if (typeof value !== "string") return null;
  const lowered = value.toLowerCase();
  if (/conference|proceedings|workshop|symposium/.test(lowered)) {
    return "conference";
  }
  if (/journal|magazine|review/.test(lowered)) return "journal";
  if (/preprint|repository|arxiv/.test(lowered)) return "preprint";
  if (lowered === "") return null;
  return "other";
}

function venueTypeLabel(type: string | null): PaperVenueType | null {
  if (type === null) return null;
  if (type === "journal") return "journal";
  if (type === "conference") return "conference";
  if (type === "repository") return "preprint";
  if (type === "book series" || type === "ebook platform") return "other";
  return null;
}

function compactText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function expandVenueQuery(venue: string): string[] {
  const normalized = compactText(venue);
  const aliases = new Set<string>([normalized]);
  for (const [key, list] of Object.entries(VENUE_ALIASES)) {
    const all = [compactText(key), ...list.map(compactText)];
    if (all.some((entry) => normalized === entry || normalized.includes(entry))) {
      for (const entry of all) if (entry !== "") aliases.add(entry);
    }
  }
  return [...aliases].filter((entry) => entry !== "");
}

/** Loose journal/conference name matching so abbreviations match full names. */
export function venueMatches(
  candidate: string | null | undefined,
  venue: string | undefined,
): boolean {
  if (venue === undefined || venue.trim() === "") return true;
  if (candidate === null || candidate === undefined || candidate.trim() === "") {
    return false;
  }
  const haystack = compactText(candidate);
  return expandVenueQuery(venue).some((alias) => {
    if (alias === "") return false;
    const pattern = new RegExp(`(?:^|\\s)${escapeRegExp(alias)}(?:\\s|$)`);
    return pattern.test(haystack);
  });
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (whole, code: string) => {
      const value = Number(code);
      return Number.isFinite(value) && value > 0 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : whole;
    })
    .replace(/&#x([0-9a-f]+);/gi, (whole, code: string) => {
      const value = Number.parseInt(code, 16);
      return Number.isFinite(value) && value > 0 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : whole;
    });
}

function stripMarkup(text: string): string {
  return collapse(
    decodeBasicEntities(
      text
        .replace(/<[^>]+>/g, " ")
        .replace(/<\/?[^>]+>/g, " "),
    ),
  );
}

function reconstructAbstract(value: unknown): string {
  const index = asRecord(value);
  if (index === null) return "";
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) {
      if (
        typeof position === "number" &&
        Number.isInteger(position) &&
        position >= 0 &&
        position < 100_000
      ) {
        words[position] = word;
      }
    }
  }
  return collapse(words.filter((word): word is string => typeof word === "string").join(" "));
}

function firstYear(publishedAt: string | null): number | null {
  if (publishedAt === null) return null;
  const match = /^(\d{4})/.exec(publishedAt);
  if (match === null) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function arxivPdfUrlFromId(arxivId: string): string {
  return `https://arxiv.org/pdf/${arxivId}`;
}

function arxivAbsUrlFromId(arxivId: string): string {
  return `https://arxiv.org/abs/${arxivId}`;
}

/** Converts normalized arXiv metadata into the unified academic shape. */
export function academicFromArxiv(paper: ArxivPaper): AcademicPaper {
  const doi =
    paper.doi !== null ? (normalizeDoi(paper.doi) ?? nonEmpty(paper.doi)) : null;
  const arxivId = normalizeArxivId(paper.arxivId) ?? paper.arxivId;
  const venue = nonEmpty(paper.journalRef) ?? "arXiv";
  return {
    title: collapse(paper.title),
    authors: [...paper.authors],
    abstract: collapse(paper.abstract),
    publishedAt: nonEmpty(paper.publishedAt),
    venue,
    venueType: paper.journalRef !== null ? "journal" : "preprint",
    doi,
    arxivId,
    pdfUrl: safeHttpUrl(paper.pdfUrl) ?? arxivPdfUrlFromId(arxivId),
    absUrl: safeHttpUrl(paper.absUrl) ?? arxivAbsUrlFromId(arxivId),
    citationCount: null,
    categories: [...paper.categories],
    primaryCategory: paper.primaryCategory,
    comment: paper.comment,
    journalRef: paper.journalRef,
    semanticScholarId: null,
    openAlexId: null,
    sources: ["arxiv"],
  };
}

interface SemanticScholarItem {
  paperId?: unknown;
  title?: unknown;
  authors?: unknown;
  abstract?: unknown;
  year?: unknown;
  venue?: unknown;
  publicationVenue?: unknown;
  publicationDate?: unknown;
  externalIds?: unknown;
  openAccessPdf?: unknown;
  citationCount?: unknown;
  url?: unknown;
  fieldsOfStudy?: unknown;
  publicationTypes?: unknown;
  journal?: unknown;
}

function parseSemanticScholarItem(raw: unknown): AcademicPaper | null {
  if (!isRecord(raw)) return null;
  const item = raw as SemanticScholarItem;
  const title = collapse(str(item.title));
  if (title === "") return null;

  const authors: string[] = [];
  for (const author of asArray(item.authors)) {
    const record = asRecord(author);
    const name = record === null ? str(author) : str(record.name);
    const trimmed = collapse(name);
    if (trimmed !== "") authors.push(trimmed);
  }

  const externalIds = asRecord(item.externalIds) ?? {};
  const rawArxiv = externalIds.ArXiv;
  const arxivId =
    typeof rawArxiv === "string" ? normalizeArxivId(rawArxiv) : null;
  const rawDoi = externalIds.DOI;
  const doi = typeof rawDoi === "string" ? normalizeDoi(rawDoi) : null;

  const publicationVenue = asRecord(item.publicationVenue);
  const journal = asRecord(item.journal);
  const venue =
    nonEmpty(item.venue) ??
    nonEmpty(publicationVenue?.name) ??
    nonEmpty(journal?.name) ??
    (arxivId !== null ? "arXiv" : null);
  const venueType =
    normalizeVenueType(publicationVenue?.type) ??
    normalizeVenueType(
      asArray(item.publicationTypes).find((entry) => typeof entry === "string"),
    ) ??
    (arxivId !== null ? "preprint" : null);

  const openAccessPdf = asRecord(item.openAccessPdf);
  const pdfUrl = safeHttpUrl(openAccessPdf?.url);
  const paperId = nonEmpty(item.paperId);
  const absUrl =
    safeHttpUrl(item.url) ??
    (doi !== null
      ? doiUrl(doi)
      : arxivId !== null
        ? arxivAbsUrlFromId(arxivId)
        : paperId !== null
          ? `https://www.semanticscholar.org/paper/${encodeURIComponent(paperId)}`
          : "");

  const year = typeof item.year === "number" ? item.year : null;
  const publishedAt =
    nonEmpty(item.publicationDate) ?? (year !== null ? String(year) : null);
  const categories = stringList(item.fieldsOfStudy, 12);

  return {
    title,
    authors,
    abstract: collapse(str(item.abstract)),
    publishedAt,
    venue,
    venueType,
    doi,
    arxivId,
    pdfUrl,
    absUrl,
    citationCount:
      typeof item.citationCount === "number" ? item.citationCount : null,
    categories,
    primaryCategory: null,
    comment: null,
    journalRef: nonEmpty(journal?.name),
    semanticScholarId: paperId,
    openAlexId: null,
    sources: ["semantic_scholar"],
  };
}

function parseOpenAlexItem(raw: unknown): AcademicPaper | null {
  if (!isRecord(raw)) return null;
  const title = collapse(str(raw.display_name) || str(raw.title));
  if (title === "") return null;

  const type = str(raw.type).toLowerCase();
  if (type !== "" && OPENALEX_EXCLUDED_TYPES.has(type)) return null;

  const authors: string[] = [];
  for (const authorship of asArray(raw.authorships)) {
    const record = asRecord(authorship);
    const author = asRecord(record?.author);
    const name = collapse(str(author?.display_name));
    if (name !== "") authors.push(name);
  }

  const locations = asArray(raw.locations)
    .map((entry) => asRecord(entry))
    .filter((entry): entry is Record<string, unknown> => entry !== null);
  const primary = asRecord(raw.primary_location);
  const best = asRecord(raw.best_oa_location);

  let arxivId: string | null = null;
  const ids = asRecord(raw.ids);
  if (typeof ids?.arxiv === "string") {
    arxivId = normalizeArxivId(ids.arxiv);
  }
  if (arxivId === null) {
    const candidates = [primary, best, ...locations];
    for (const location of candidates) {
      if (location === null) continue;
      for (const value of [
        location.landing_page_url,
        location.pdf_url,
      ]) {
        if (arxivId === null && typeof value === "string") {
          arxivId = normalizeArxivId(value);
        }
      }
      if (arxivId !== null) break;
    }
  }

  const journalLocation =
    locations.find((location) => {
      const source = asRecord(location.source);
      const sourceType = str(source?.type).toLowerCase();
      return sourceType === "journal" || sourceType === "conference";
    }) ?? null;
  const primarySource = asRecord(primary?.source);
  const bestSource = asRecord(best?.source);
  const chosenSource =
    asRecord(journalLocation?.source) ?? primarySource ?? bestSource;
  const sourceType = str(chosenSource?.type).toLowerCase();
  const venue =
    nonEmpty(chosenSource?.display_name) ??
    (arxivId !== null ? "arXiv" : null);
  const venueType =
    venueTypeLabel(sourceType || null) ??
    (arxivId !== null ? "preprint" : null);

  const doi = normalizeDoi(str(raw.doi));
  let pdfUrl =
    safeHttpUrl(best?.pdf_url) ??
    safeHttpUrl(primary?.pdf_url) ??
    locations
      .map((location) => safeHttpUrl(location.pdf_url))
      .find((value): value is string => value !== null) ??
    null;
  if (pdfUrl === null && arxivId !== null) {
    pdfUrl = arxivPdfUrlFromId(arxivId);
  }
  const absUrl =
    safeHttpUrl(primary?.landing_page_url) ??
    safeHttpUrl(best?.landing_page_url) ??
    (doi !== null
      ? doiUrl(doi)
      : arxivId !== null
        ? arxivAbsUrlFromId(arxivId)
        : null) ??
    "";
  const numericId = normalizeOpenAlexId(str(raw.id));
  const publishedAt =
    nonEmpty(raw.publication_date) ??
    (typeof raw.publication_year === "number"
      ? String(raw.publication_year)
      : null);

  const categories = [
    ...stringList(raw.keywords, 8),
    ...stringList(asRecord(raw.primary_topic)?.field, 4),
    ...stringList(asRecord(raw.primary_topic), 4),
  ];
  const uniqueCategories = [...new Set(categories)].slice(0, 12);

  return {
    title,
    authors,
    abstract: reconstructAbstract(raw.abstract_inverted_index),
    publishedAt,
    venue,
    venueType,
    doi,
    arxivId,
    pdfUrl,
    absUrl:
      absUrl !== ""
        ? absUrl
        : numericId !== null
          ? `https://openalex.org/${numericId}`
          : "",
    citationCount:
      typeof raw.cited_by_count === "number" ? raw.cited_by_count : null,
    categories: uniqueCategories,
    primaryCategory: null,
    comment: null,
    journalRef: sourceType === "journal" ? venue : null,
    semanticScholarId: null,
    openAlexId: numericId,
    sources: ["openalex"],
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function crossrefDate(value: unknown): string | null {
  const record = asRecord(value);
  if (record === null) return null;
  const parts = record["date-parts"];
  if (!Array.isArray(parts)) return null;
  const first = parts[0];
  if (!Array.isArray(first) || first.length === 0) return null;
  const numbers = first.map((entry) =>
    typeof entry === "number" ? entry : Number(entry),
  );
  const year = numbers[0];
  if (year === undefined || !Number.isFinite(year)) return null;
  const month =
    numbers[1] !== undefined &&
    Number.isFinite(numbers[1]) &&
    numbers[1] >= 1 &&
    numbers[1] <= 12
      ? numbers[1]
      : null;
  const day =
    numbers[2] !== undefined &&
    Number.isFinite(numbers[2]) &&
    numbers[2] >= 1 &&
    numbers[2] <= 31
      ? numbers[2]
      : null;
  if (month === null) return String(year);
  if (day === null) return `${year}-${pad2(month)}`;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseCrossrefItem(raw: unknown): AcademicPaper | null {
  const item = asRecord(raw);
  if (item === null) return null;
  const type = str(item.type).toLowerCase();
  if (type !== "" && !CROSSREF_ALLOWED_TYPES.has(type)) return null;

  const titles = asArray(item.title);
  const title = collapse(
    titles.map((entry) => str(entry)).filter((entry) => entry.trim() !== "")[0] ??
      "",
  );
  if (title === "") return null;

  const authors: string[] = [];
  for (const author of asArray(item.author)) {
    const record = asRecord(author);
    if (record === null) continue;
    const given = str(record.given).trim();
    const family = str(record.family).trim();
    const name = collapse(str(record.name));
    const full =
      given !== "" || family !== ""
        ? `${given} ${family}`.trim()
        : name;
    if (full !== "") authors.push(full);
  }

  const containerTitles = asArray(item["container-title"])
    .map((entry) => collapse(str(entry)))
    .filter((entry) => entry !== "");
  const shortTitles = asArray(item["short-container-title"])
    .map((entry) => collapse(str(entry)))
    .filter((entry) => entry !== "");
  const eventRecord = asRecord(item.event);
  const venue =
    containerTitles[0] ??
    nonEmpty(eventRecord?.name) ??
    shortTitles[0] ??
    null;

  const doi = normalizeDoi(str(item.DOI));
  const rawAbstract = str(item.abstract);
  const abstract = rawAbstract === "" ? "" : stripMarkup(rawAbstract);

  let pdfUrl: string | null = null;
  for (const link of asArray(item.link)) {
    const record = asRecord(link);
    if (record === null) continue;
    const url = safeHttpUrl(record.URL);
    if (url === null) continue;
    const contentType = str(record["content-type"]).toLowerCase();
    if (
      contentType.includes("pdf") ||
      /\.pdf(?:$|[?#])/i.test(url)
    ) {
      pdfUrl = url;
      break;
    }
  }

  const publishedAt =
    crossrefDate(item.published) ??
    crossrefDate(item["published-online"]) ??
    crossrefDate(item["published-print"]) ??
    crossrefDate(item.issued);

  const venueType: PaperVenueType | null =
    type === "proceedings-article"
      ? "conference"
      : type === "journal-article"
        ? "journal"
        : type === "posted-content"
          ? "preprint"
          : null;

  return {
    title,
    authors,
    abstract,
    publishedAt,
    venue,
    venueType,
    doi,
    arxivId: null,
    pdfUrl,
    absUrl: safeHttpUrl(item.URL) ?? (doi !== null ? doiUrl(doi) : ""),
    citationCount:
      typeof item["is-referenced-by-count"] === "number"
        ? item["is-referenced-by-count"]
        : null,
    categories: stringList(item.subject, 12),
    primaryCategory: null,
    comment: null,
    journalRef: containerTitles[0] ?? null,
    semanticScholarId: null,
    openAlexId: null,
    sources: ["crossref"],
  };
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function mergeAcademicPapers(
  base: AcademicPaper,
  incoming: AcademicPaper,
): AcademicPaper {
  const preferVenue =
    base.venue === null ||
    base.venue === "arXiv" ||
    base.venueType === "preprint";
  const citeValues = [base.citationCount, incoming.citationCount].filter(
    (value): value is number => typeof value === "number",
  );
  const publishedAt =
    base.publishedAt === null
      ? incoming.publishedAt
      : incoming.publishedAt === null
        ? base.publishedAt
        : incoming.publishedAt.length > base.publishedAt.length
          ? incoming.publishedAt
          : base.publishedAt;
  return {
    ...base,
    title: base.title.length >= incoming.title.length ? base.title : incoming.title,
    authors:
      incoming.authors.length > base.authors.length
        ? incoming.authors
        : base.authors,
    abstract:
      incoming.abstract.length > base.abstract.length
        ? incoming.abstract
        : base.abstract,
    publishedAt,
    venue: preferVenue
      ? (incoming.venue ?? base.venue)
      : base.venue,
    venueType: preferVenue
      ? (incoming.venueType ?? base.venueType)
      : base.venueType,
    doi: base.doi ?? incoming.doi,
    arxivId: base.arxivId ?? incoming.arxivId,
    pdfUrl: base.pdfUrl ?? incoming.pdfUrl,
    absUrl: base.absUrl !== "" ? base.absUrl : incoming.absUrl,
    citationCount:
      citeValues.length === 0 ? null : Math.max(...citeValues),
    categories: [
      ...new Set([...base.categories, ...incoming.categories]),
    ].slice(0, 16),
    primaryCategory: base.primaryCategory ?? incoming.primaryCategory,
    comment: base.comment ?? incoming.comment,
    journalRef: base.journalRef ?? incoming.journalRef,
    semanticScholarId:
      base.semanticScholarId ?? incoming.semanticScholarId,
    openAlexId: base.openAlexId ?? incoming.openAlexId,
    sources: [...new Set([...base.sources, ...incoming.sources])],
  };
}

function formatSourceError(
  source: ScholarSource,
  status: number,
  body: string,
  hasKey: boolean,
): string {
  const label = SOURCE_LABEL[source];
  let detail = "";
  if (body.trim() !== "") {
    try {
      const parsed = JSON.parse(body) as {
        message?: unknown;
        error?: unknown;
        code?: unknown;
      };
      if (typeof parsed.message === "string") detail = parsed.message;
      else if (typeof parsed.error === "string") detail = parsed.error;
      else if (isRecord(parsed.error) && typeof parsed.error.message === "string") {
        detail = parsed.error.message;
      } else if (typeof parsed.code === "string") detail = parsed.code;
    } catch {
      detail = body;
    }
  }
  detail = collapse(detail).slice(0, 300);

  let base: string;
  if (status === 429) base = `${label} 触发限流（HTTP 429）`;
  else if (status === 401 || status === 403) {
    base = `${label} 拒绝访问（HTTP ${status}）`;
  } else if (status >= 500) {
    base = `${label} 服务暂时不可用（HTTP ${status}）`;
  } else {
    base = `${label} 返回错误（HTTP ${status}）`;
  }
  if (detail !== "") base += `：${detail}`;
  const hint = SOURCE_HINT[source];
  if (
    hint !== undefined &&
    !hasKey &&
    (status === 401 || status === 403 || status === 429)
  ) {
    base += `（${hint}）`;
  }
  return base;
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

function parseOpenAlexResponse(
  payload: unknown,
  venue: string | undefined,
  limit: number,
): AcademicPaper[] {
  const results = asRecord(payload)?.results;
  if (!Array.isArray(results)) {
    throw new ScholarError(
      "SCHOLAR_PARSE_FAILED",
      "OpenAlex 返回了非预期结构。",
    );
  }
  const papers: AcademicPaper[] = [];
  for (const entry of results) {
    const paper = parseOpenAlexItem(entry);
    if (paper === null) continue;
    if (!venueMatches(paper.venue, venue)) continue;
    papers.push(paper);
    if (papers.length >= limit) break;
  }
  return papers;
}

/** Multi-source academic search client with graceful per-source degradation. */
export class ScholarClient {
  private readonly arxiv: ArxivClient;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly contactEmail: string;
  private readonly userAgent: string;
  private readonly semanticScholarApiKey: string;
  private readonly openAlexApiKey: string;
  private readonly minIntervals: Record<ScholarSource, number>;
  private readonly queues: Record<ScholarSource, SourceQueue>;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: ScholarClientOptions) {
    this.arxiv = options.arxiv;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.contactEmail = options.contactEmail?.trim() ?? "";
    this.semanticScholarApiKey =
      options.semanticScholarApiKey?.trim() ?? "";
    this.openAlexApiKey = options.openAlexApiKey?.trim() ?? "";
    this.userAgent =
      this.contactEmail === ""
        ? USER_AGENT
        : `${USER_AGENT} (mailto:${this.contactEmail})`;
    this.minIntervals = {
      ...DEFAULT_MIN_INTERVAL_MS,
      ...(options.minIntervals ?? {}),
    };
    this.queues = {
      semantic_scholar: { tail: Promise.resolve(), last: 0 },
      openalex: { tail: Promise.resolve(), last: 0 },
      crossref: { tail: Promise.resolve(), last: 0 },
      arxiv: { tail: Promise.resolve(), last: 0 },
    };
  }

  private enqueue<T>(source: ScholarSource, task: () => Promise<T>): Promise<T> {
    const queue = this.queues[source];
    const run = queue.tail.then(async () => {
      const waitMs =
        queue.last + this.minIntervals[source] - this.now();
      if (waitMs > 0) await delay(waitMs);
      queue.last = this.now();
      return task();
    });
    queue.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async requestJson(
    source: ScholarSource,
    url: URL,
    options: {
      signal?: AbortSignal;
      headers?: Record<string, string>;
      cache?: boolean;
    } = {},
  ): Promise<unknown> {
    const cacheKey = `${source}:${url.toString()}`;
    if (options.cache !== false) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined && this.now() - cached.at < SEARCH_CACHE_TTL_MS) {
        return cached.data;
      }
    }

    const headers: Record<string, string> = {
      "user-agent": this.userAgent,
      accept: "application/json",
      ...(options.headers ?? {}),
    };

    return this.enqueue(source, async () => {
      let lastError: ScholarError | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (options.signal?.aborted) {
          throw new ScholarError("SCHOLAR_ABORTED", "学术检索已取消。");
        }
        if (attempt > 0) await delay(700);
        const timeout = AbortSignal.timeout(this.timeoutMs);
        const signal =
          options.signal === undefined
            ? timeout
            : AbortSignal.any([options.signal, timeout]);
        let response: Response;
        try {
          response = await this.fetchImpl(url, {
            method: "GET",
            headers,
            signal,
          });
        } catch (error) {
          if (options.signal?.aborted) {
            throw new ScholarError("SCHOLAR_ABORTED", "学术检索已取消。");
          }
          if (timeout.aborted || isAbortError(error)) {
            lastError = new ScholarError(
              "SCHOLAR_TIMEOUT",
              `${SOURCE_LABEL[source]} 请求超时（${this.timeoutMs} ms）。`,
            );
            if (attempt < 1) continue;
            throw lastError;
          }
          const message = error instanceof Error ? error.message : String(error);
          lastError = new ScholarError(
            "SCHOLAR_REQUEST_FAILED",
            `无法连接 ${SOURCE_LABEL[source]}：${message}`,
          );
          if (attempt < 1) continue;
          throw lastError;
        }

        if (!response.ok) {
          const body = await response.text().catch(() => "");
          const retryable =
            (response.status === 429 || response.status >= 500) &&
            !/budget|daily|api.?key|quota/i.test(body);
          lastError = new ScholarError(
            "SCHOLAR_HTTP_ERROR",
            formatSourceError(
              source,
              response.status,
              body,
              this.hasApiKey(source),
            ),
          );
          if (retryable && attempt < 1) continue;
          throw lastError;
        }

        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          if (options.signal?.aborted) {
            throw new ScholarError("SCHOLAR_ABORTED", "学术检索已取消。");
          }
          throw new ScholarError(
            "SCHOLAR_PARSE_FAILED",
            `${SOURCE_LABEL[source]} 返回了无法解析的 JSON。`,
          );
        }

        if (options.cache !== false) {
          this.cache.set(cacheKey, { at: this.now(), data: payload });
          if (this.cache.size > SEARCH_CACHE_MAX) {
            const oldest = [...this.cache.entries()].sort(
              (a, b) => a[1].at - b[1].at,
            )[0];
            if (oldest !== undefined) this.cache.delete(oldest[0]);
          }
        }
        return payload;
      }
      throw (
        lastError ??
        new ScholarError("SCHOLAR_UNAVAILABLE", `${SOURCE_LABEL[source]} 暂不可用。`)
      );
    });
  }

  private hasApiKey(source: ScholarSource): boolean {
    if (source === "semantic_scholar") return this.semanticScholarApiKey !== "";
    if (source === "openalex") return this.openAlexApiKey !== "";
    return true;
  }

  private withMailto(url: URL): URL {
    if (this.contactEmail !== "" && !url.searchParams.has("mailto")) {
      url.searchParams.set("mailto", this.contactEmail);
    }
    return url;
  }

  private async semanticScholarSearch(
    options: ScholarSearchOptions,
    limit: number,
    signal?: AbortSignal,
  ): Promise<AcademicPaper[]> {
    const query = options.query.trim();
    const venue = options.venue?.trim() ?? "";
    if (query === "" && venue === "") return [];
    const params = new URLSearchParams({
      query: query !== "" ? query : venue,
      limit: String(Math.min(100, Math.max(1, limit))),
      fields: S2_FIELDS,
    });
    if (venue !== "") params.set("venue", venue);
    if (
      options.yearFrom !== undefined ||
      options.yearTo !== undefined
    ) {
      params.set(
        "year",
        `${options.yearFrom ?? ""}-${options.yearTo ?? ""}`,
      );
    }
    const url = new URL(
      `https://api.semanticscholar.org/graph/v1/paper/search?${params.toString()}`,
    );
    const payload = await this.requestJson("semantic_scholar", url, {
      signal,
      headers:
        this.semanticScholarApiKey === ""
          ? undefined
          : { "x-api-key": this.semanticScholarApiKey },
    });
    const record = asRecord(payload);
    const data = record?.data;
    if (!Array.isArray(data)) {
      throw new ScholarError(
        "SCHOLAR_PARSE_FAILED",
        "Semantic Scholar 返回了非预期结构。",
      );
    }
    const papers: AcademicPaper[] = [];
    for (const entry of data) {
      const paper = parseSemanticScholarItem(entry);
      if (paper === null) continue;
      if (!venueMatches(paper.venue, options.venue)) continue;
      papers.push(paper);
      if (papers.length >= limit) break;
    }
    return papers;
  }

  private async semanticScholarById(
    id: string,
    signal?: AbortSignal,
  ): Promise<AcademicPaper> {
    const pathId = id.startsWith("DOI:")
      ? `DOI:${id
          .slice(4)
          .split("/")
          .map((part) => encodeURIComponent(part))
          .join("/")}`
      : encodeURIComponent(id);
    const url = new URL(
      `https://api.semanticscholar.org/graph/v1/paper/${pathId}?fields=${encodeURIComponent(S2_FIELDS)}`,
    );
    const payload = await this.requestJson("semantic_scholar", url, {
      signal,
      headers:
        this.semanticScholarApiKey === ""
          ? undefined
          : { "x-api-key": this.semanticScholarApiKey },
    });
    const paper = parseSemanticScholarItem(payload);
    if (paper === null) {
      throw new ScholarError(
        "SCHOLAR_NOT_FOUND",
        `Semantic Scholar 上找不到论文：${id}`,
      );
    }
    return paper;
  }

  private async semanticScholarByDoi(
    doi: string,
    signal?: AbortSignal,
  ): Promise<AcademicPaper> {
    return this.semanticScholarById(`DOI:${doi}`, signal);
  }

  private openAlexHeaders(): Record<string, string> | undefined {
    return this.openAlexApiKey === ""
      ? undefined
      : { Authorization: `Bearer ${this.openAlexApiKey}` };
  }

  private async openAlexSearch(
    options: ScholarSearchOptions,
    limit: number,
    signal?: AbortSignal,
  ): Promise<AcademicPaper[]> {
    const query = options.query.trim();
    const venue = options.venue?.trim() ?? "";
    if (query === "" && venue === "") return [];
    const venueFiltered = venue !== "";
    const perPage = venueFiltered
      ? Math.min(50, Math.max(limit * 2, 10))
      : Math.min(50, Math.max(1, limit));
    const url = this.withMailto(new URL("https://api.openalex.org/works"));
    if (query !== "") url.searchParams.set("search", query);
    url.searchParams.set("per-page", String(perPage));
    url.searchParams.set("select", OPENALEX_SELECT);
    if (options.sort === "newest") {
      url.searchParams.set("sort", "publication_date:desc");
    } else if (options.sort === "cited") {
      url.searchParams.set("sort", "cited_by_count:desc");
    } else if (query !== "") {
      url.searchParams.set("sort", "relevance_score:desc");
    }
    const filters: string[] = [];
    if (options.yearFrom !== undefined) {
      filters.push(`from_publication_date:${options.yearFrom}-01-01`);
    }
    if (options.yearTo !== undefined) {
      filters.push(`to_publication_date:${options.yearTo}-12-31`);
    }
    if (filters.length > 0) url.searchParams.set("filter", filters.join(","));

    const payload = await this.requestJson("openalex", url, {
      signal,
      headers: this.openAlexHeaders(),
    });
    return parseOpenAlexResponse(payload, options.venue, limit);
  }

  private async openAlexById(
    id: string,
    signal?: AbortSignal,
  ): Promise<AcademicPaper> {
    const url = this.withMailto(
      new URL(`https://api.openalex.org/works/${encodeURIComponent(id)}`),
    );
    url.searchParams.set("select", OPENALEX_SELECT);
    const payload = await this.requestJson("openalex", url, {
      signal,
      headers: this.openAlexHeaders(),
    });
    const paper = parseOpenAlexItem(payload);
    if (paper === null) {
      throw new ScholarError(
        "SCHOLAR_NOT_FOUND",
        `OpenAlex 上找不到论文：${id}`,
      );
    }
    return paper;
  }

  private async openAlexByDoi(
    doi: string,
    signal?: AbortSignal,
  ): Promise<AcademicPaper> {
    const url = this.withMailto(new URL("https://api.openalex.org/works"));
    url.searchParams.set("filter", `doi:${doiUrl(doi)}`);
    url.searchParams.set("per-page", "1");
    url.searchParams.set("select", OPENALEX_SELECT);
    const payload = await this.requestJson("openalex", url, {
      signal,
      headers: this.openAlexHeaders(),
    });
    const results = asRecord(payload)?.results;
    if (!Array.isArray(results) || results.length === 0) {
      throw new ScholarError(
        "SCHOLAR_NOT_FOUND",
        `OpenAlex 上找不到 DOI：${doi}`,
      );
    }
    const paper = parseOpenAlexItem(results[0]);
    if (paper === null) {
      throw new ScholarError(
        "SCHOLAR_NOT_FOUND",
        `OpenAlex 上找不到 DOI：${doi}`,
      );
    }
    return paper;
  }

  private async crossrefSearch(
    options: ScholarSearchOptions,
    limit: number,
    signal?: AbortSignal,
  ): Promise<AcademicPaper[]> {
    const query = options.query.trim();
    if (query === "") return [];
    const venue = options.venue?.trim() ?? "";
    const url = this.withMailto(new URL("https://api.crossref.org/works"));
    url.searchParams.set("query", query);
    url.searchParams.set(
      "rows",
      String(Math.min(100, venue !== "" ? Math.max(limit * 2, 10) : limit)),
    );
    url.searchParams.set("select", CROSSREF_SELECT);
    if (options.sort === "newest") {
      url.searchParams.set("sort", "published");
      url.searchParams.set("order", "desc");
    } else if (options.sort === "cited") {
      url.searchParams.set("sort", "is-referenced-by-count");
      url.searchParams.set("order", "desc");
    }
    const filters: string[] = [];
    if (options.yearFrom !== undefined) {
      filters.push(`from-pub-date:${options.yearFrom}-01-01`);
    }
    if (options.yearTo !== undefined) {
      filters.push(`until-pub-date:${options.yearTo}-12-31`);
    }
    // Crossref ORs repeated filters with the same name, keeping searches to
    // journals, proceedings, book chapters and preprints.
    for (const type of CROSSREF_ALLOWED_TYPES) {
      filters.push(`type:${type}`);
    }
    url.searchParams.set("filter", filters.join(","));

    const payload = await this.requestJson("crossref", url, { signal });
    const items = asRecord(asRecord(payload)?.message)?.items;
    if (!Array.isArray(items)) {
      throw new ScholarError(
        "SCHOLAR_PARSE_FAILED",
        "Crossref 返回了非预期结构。",
      );
    }
    const papers: AcademicPaper[] = [];
    for (const item of items) {
      const paper = parseCrossrefItem(item);
      if (paper === null) continue;
      if (!venueMatches(paper.venue, options.venue)) continue;
      papers.push(paper);
      if (papers.length >= limit) break;
    }
    return papers;
  }

  private async crossrefByDoi(
    doi: string,
    signal?: AbortSignal,
  ): Promise<AcademicPaper> {
    const path = doi
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    const url = this.withMailto(
      new URL(`https://api.crossref.org/works/${path}`),
    );
    const payload = await this.requestJson("crossref", url, { signal });
    const message = asRecord(payload)?.message;
    const paper = parseCrossrefItem(message);
    if (paper === null) {
      throw new ScholarError(
        "SCHOLAR_NOT_FOUND",
        `Crossref 上找不到 DOI：${doi}`,
      );
    }
    return paper;
  }

  private async arxivSearch(
    options: ScholarSearchOptions,
    limit: number,
    signal?: AbortSignal,
  ): Promise<AcademicPaper[]> {
    const query = options.query.trim();
    if (query === "" && (options.categories?.length ?? 0) === 0) return [];
    const papers = await this.arxiv.search({
      query,
      categories: options.categories,
      dateFrom:
        options.yearFrom !== undefined
          ? `${options.yearFrom}-01-01`
          : undefined,
      dateTo:
        options.yearTo !== undefined ? `${options.yearTo}-12-31` : undefined,
      sort: options.sort === "newest" ? "submitted" : "relevance",
      maxResults: limit,
      signal,
    });
    return papers
      .map(academicFromArxiv)
      .filter((paper) => venueMatches(paper.venue, options.venue))
      .slice(0, limit);
  }

  /**
   * Searches the selected academic sources in parallel, merges duplicates and
   * degrades gracefully when individual providers fail.
   */
  async search(options: ScholarSearchOptions): Promise<ScholarSearchResult> {
    const query = options.query.trim();
    const venue = options.venue?.trim() ?? "";
    const categories = options.categories ?? [];
    if (query === "" && venue === "" && categories.length === 0) {
      throw new ScholarError(
        "SCHOLAR_QUERY_EMPTY",
        "请提供检索关键词、会议/期刊名或 arXiv 分类。",
      );
    }
    const requested =
      options.sources !== undefined && options.sources.length > 0
        ? options.sources
        : [...SCHOLAR_SOURCES];
    const sources = [...new Set(requested)].filter((source) =>
      SCHOLAR_SOURCES.includes(source),
    );
    if (sources.length === 0) {
      throw new ScholarError(
        "SCHOLAR_SOURCE_INVALID",
        "没有可用的学术检索来源。",
      );
    }
    const maxResults = Math.min(
      MAX_RESULTS,
      Math.max(1, options.maxResults ?? 10),
    );
    const perSourceLimit = Math.min(
      50,
      Math.max(5, maxResults),
    );

    const settled = await Promise.all(
      sources.map(async (source) => {
        try {
          let papers: AcademicPaper[];
          if (source === "semantic_scholar") {
            papers = await this.semanticScholarSearch(
              options,
              perSourceLimit,
              options.signal,
            );
          } else if (source === "openalex") {
            papers = await this.openAlexSearch(
              options,
              perSourceLimit,
              options.signal,
            );
          } else if (source === "crossref") {
            papers = await this.crossrefSearch(
              options,
              perSourceLimit,
              options.signal,
            );
          } else {
            papers = await this.arxivSearch(
              options,
              perSourceLimit,
              options.signal,
            );
          }
          return { source, papers, error: null as string | null };
        } catch (error) {
          if (options.signal?.aborted) {
            throw new ScholarError("SCHOLAR_ABORTED", "学术检索已取消。");
          }
          return {
            source,
            papers: [] as AcademicPaper[],
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    );

    const errors: ScholarSourceFailure[] = [];
    const sourceCounts: Partial<Record<ScholarSource, number>> = {};
    const lists: AcademicPaper[][] = [];
    for (const entry of settled) {
      if (entry.error !== null) {
        errors.push({ source: entry.source, message: entry.error });
        sourceCounts[entry.source] = 0;
        lists.push([]);
      } else {
        sourceCounts[entry.source] = entry.papers.length;
        lists.push(entry.papers);
      }
    }

    if (
      errors.length === sources.length &&
      settled.every((entry) => entry.error !== null)
    ) {
      throw new ScholarError(
        "SCHOLAR_UNAVAILABLE",
        `学术检索失败：${errors.map((entry) => entry.message).join("；")}`,
      );
    }

    const merged: AcademicPaper[] = [];
    const keyIndex = new Map<string, number>();
    const maxLen = lists.reduce((max, list) => Math.max(max, list.length), 0);

    const keysFor = (paper: AcademicPaper): string[] => {
      const keys: string[] = [];
      if (paper.arxivId !== null) keys.push(`arxiv:${paper.arxivId}`);
      if (paper.doi !== null) keys.push(`doi:${paper.doi}`);
      if (paper.semanticScholarId !== null) {
        keys.push(`s2:${paper.semanticScholarId}`);
      }
      if (paper.openAlexId !== null) keys.push(`oa:${paper.openAlexId}`);
      const titleKey = normalizeTitleKey(paper.title);
      if (titleKey.length >= 20) keys.push(`title:${titleKey}`);
      return keys;
    };

    const yearCompatible = (
      existing: AcademicPaper,
      incoming: AcademicPaper,
    ): boolean => {
      const left = firstYear(existing.publishedAt);
      const right = firstYear(incoming.publishedAt);
      return left === null || right === null || Math.abs(left - right) <= 1;
    };

    for (let rank = 0; rank < maxLen; rank += 1) {
      for (const list of lists) {
        const paper = list[rank];
        if (paper === undefined) continue;
        const keys = keysFor(paper);
        let mergedIndex: number | null = null;
        for (const key of keys) {
          const candidate = keyIndex.get(key);
          if (
            candidate !== undefined &&
            yearCompatible(merged[candidate]!, paper)
          ) {
            mergedIndex = candidate;
            break;
          }
        }
        if (mergedIndex !== null) {
          merged[mergedIndex] = mergeAcademicPapers(
            merged[mergedIndex]!,
            paper,
          );
          for (const key of keys) {
            if (!keyIndex.has(key)) keyIndex.set(key, mergedIndex);
          }
          continue;
        }
        const index = merged.length;
        merged.push(paper);
        for (const key of keys) keyIndex.set(key, index);
      }
    }

    const sort = options.sort ?? "relevance";
    if (sort === "newest") {
      merged.sort((a, b) => {
        const left = a.publishedAt ?? "";
        const right = b.publishedAt ?? "";
        if (left === right) return 0;
        if (left === "") return 1;
        if (right === "") return -1;
        return right.localeCompare(left);
      });
    } else if (sort === "cited") {
      merged.sort((a, b) => {
        const left = a.citationCount;
        const right = b.citationCount;
        if (left === right) return 0;
        if (left === null) return 1;
        if (right === null) return -1;
        return right - left;
      });
    }

    return {
      papers: merged.slice(0, maxResults),
      errors,
      sourceCounts,
      query,
      venue: venue === "" ? null : venue,
    };
  }

  async getByDoi(doiInput: string, signal?: AbortSignal): Promise<AcademicPaper> {
    const doi = normalizeDoi(doiInput);
    if (doi === null) {
      throw new ScholarError(
        "SCHOLAR_DOI_INVALID",
        `无法识别 DOI：${doiInput}`,
      );
    }
    const attempts: Array<{
      source: ScholarSource;
      run: () => Promise<AcademicPaper>;
    }> = [
      { source: "crossref", run: () => this.crossrefByDoi(doi, signal) },
      { source: "openalex", run: () => this.openAlexByDoi(doi, signal) },
      {
        source: "semantic_scholar",
        run: () => this.semanticScholarByDoi(doi, signal),
      },
    ];
    const settled = await Promise.all(
      attempts.map(async (attempt) => {
        try {
          return { paper: await attempt.run(), error: null as string | null };
        } catch (error) {
          if (signal?.aborted) {
            throw new ScholarError("SCHOLAR_ABORTED", "论文查询已取消。");
          }
          return {
            paper: null as AcademicPaper | null,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    );
    const papers = settled
      .map((entry) => entry.paper)
      .filter((paper): paper is AcademicPaper => paper !== null);
    if (papers.length === 0) {
      const details = settled
        .map((entry) => entry.error)
        .filter((message): message is string => message !== null);
      throw new ScholarError(
        "SCHOLAR_NOT_FOUND",
        `无法通过 DOI 找到论文：${doi}${details.length > 0 ? `（${details.join("；")}）` : ""}`,
      );
    }
    let merged = papers[0]!;
    for (const paper of papers.slice(1)) {
      merged = mergeAcademicPapers(merged, paper);
    }
    if (merged.doi === null) merged.doi = doi;
    if (merged.absUrl === "") merged.absUrl = doiUrl(doi);
    return merged;
  }

  async getByOpenAlexId(
    input: string,
    signal?: AbortSignal,
  ): Promise<AcademicPaper> {
    const id = normalizeOpenAlexId(input);
    if (id === null) {
      throw new ScholarError(
        "SCHOLAR_ID_INVALID",
        `无法识别 OpenAlex ID：${input}`,
      );
    }
    return this.openAlexById(id, signal);
  }

  async getBySemanticScholarId(
    input: string,
    signal?: AbortSignal,
  ): Promise<AcademicPaper> {
    const id = normalizeSemanticScholarId(input);
    if (id === null) {
      throw new ScholarError(
        "SCHOLAR_ID_INVALID",
        `无法识别 Semantic Scholar ID：${input}`,
      );
    }
    return this.semanticScholarById(id, signal);
  }

  /**
   * Resolves a DOI, arXiv ID, index id or landing URL to normalized metadata.
   * arXiv identifiers are fetched through ArxivClient to honor its rate limit.
   */
  async resolveReference(
    input: ScholarReferenceInput,
    signal?: AbortSignal,
  ): Promise<AcademicPaper> {
    const candidateUrl = input.url?.trim() ?? "";
    const arxivInput =
      input.arxivId?.trim() ||
      (candidateUrl !== "" ? normalizeArxivId(candidateUrl) : null);
    if (arxivInput !== null && arxivInput !== "") {
      const paper = await this.arxiv.getById(arxivInput, signal);
      return academicFromArxiv(paper);
    }

    const doi =
      (input.doi !== undefined ? normalizeDoi(input.doi) : null) ??
      (candidateUrl !== ""
        ? (normalizeDoi(candidateUrl) ?? extractDoiFromUrl(candidateUrl))
        : null);
    if (doi !== null) return this.getByDoi(doi, signal);

    const openAlexId =
      (input.openAlexId !== undefined
        ? normalizeOpenAlexId(input.openAlexId)
        : null) ?? (candidateUrl !== "" ? normalizeOpenAlexId(candidateUrl) : null);
    if (openAlexId !== null) return this.getByOpenAlexId(openAlexId, signal);

    const semanticScholarId =
      (input.semanticScholarId !== undefined
        ? normalizeSemanticScholarId(input.semanticScholarId)
        : null) ??
      (candidateUrl !== ""
        ? normalizeSemanticScholarId(candidateUrl)
        : null);
    if (semanticScholarId !== null) {
      return this.getBySemanticScholarId(semanticScholarId, signal);
    }

    if (candidateUrl !== "") {
      throw new ScholarError(
        "SCHOLAR_REFERENCE_INVALID",
        `无法识别链接中的论文标识：${candidateUrl}`,
      );
    }
    throw new ScholarError(
      "SCHOLAR_REFERENCE_INVALID",
      "请提供 DOI、arXiv ID、OpenAlex ID、Semantic Scholar ID 或论文链接。",
    );
  }
}

/** Identifier normalization helpers for non-arXiv academic indexes. */

const DOI_PREFIX = /^(?:doi:\s*)/i;
const DOI_PATTERN = /^(10\.\d{4,9}\/[^\s]+)$/i;

/**
 * Normalizes a raw DOI, `doi:` prefix or doi.org URL to its canonical
 * lower-case form. Returns null when the input is not a DOI.
 */
export function normalizeDoi(input: string): string | null {
  let candidate = input.trim();
  if (candidate === "") return null;

  if (/^https?:\/\//i.test(candidate)) {
    try {
      const url = new URL(candidate);
      const host = url.hostname.toLowerCase();
      if (
        host !== "doi.org" &&
        host !== "www.doi.org" &&
        host !== "dx.doi.org" &&
        host !== "www.dx.doi.org"
      ) {
        return null;
      }
      candidate = decodeURIComponent(url.pathname);
    } catch {
      return null;
    }
  }

  candidate = candidate.replace(DOI_PREFIX, "").replace(/^\/+/, "");
  candidate = candidate.replace(/[.,;]+$/g, "");
  const match = DOI_PATTERN.exec(candidate);
  if (match === null) return null;
  return match[1]!.toLowerCase();
}

export function doiUrl(doi: string): string {
  return `https://doi.org/${doi}`;
}

/**
 * Extracts a DOI embedded in a publisher landing URL (e.g.
 * dl.acm.org/doi/10.1145/...). Only http(s) URLs are inspected.
 */
export function extractDoiFromUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  const direct = normalizeDoi(trimmed);
  if (direct !== null) return direct;
  let text = trimmed;
  try {
    const url = new URL(trimmed);
    text = decodeURIComponent(url.pathname + url.search);
  } catch {
    return null;
  }
  const match = /10\.\d{4,9}\/[^\s?#&"'<>]+/i.exec(text);
  if (match === null) return null;
  return normalizeDoi(match[0]);
}

/**
 * Extracts an OpenAlex work id (`W...` or `S...`) from a raw id or an
 * openalex.org URL. Returns null when the input does not look like one.
 */
export function normalizeOpenAlexId(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;

  let candidate = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const host = url.hostname.toLowerCase();
      if (host !== "openalex.org" && host !== "www.openalex.org") {
        return null;
      }
      const segments = url.pathname.split("/").filter((part) => part !== "");
      candidate = segments.at(-1) ?? "";
    } catch {
      return null;
    }
  }

  const match = /^([WS]\d+)$/i.exec(candidate);
  if (match === null) return null;
  return match[1]!.toUpperCase();
}

/**
 * Extracts a Semantic Scholar paper id from a paper URL, or returns a raw id
 * passed through. Returns null for empty input.
 */
export function normalizeSemanticScholarId(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const host = url.hostname.toLowerCase();
      if (
        host !== "semanticscholar.org" &&
        host !== "www.semanticscholar.org" &&
        host !== "api.semanticscholar.org"
      ) {
        return null;
      }
      const segments = url.pathname.split("/").filter((part) => part !== "");
      // /graph/v1/paper/<id> or /paper/<title>/<id>
      const candidate = segments.at(-1) ?? "";
      return candidate === "" ? null : decodeURIComponent(candidate);
    } catch {
      return null;
    }
  }

  return trimmed;
}

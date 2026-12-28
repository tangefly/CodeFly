const URI_SCHEME = /^[A-Za-z][A-Za-z\d+.-]*:/;
const WINDOWS_ABSOLUTE_PATH = /^[A-Za-z]:[\\/]/;
const LOCATION_SUFFIX = /:\d+(?:-\d+)?(?::\d+)?$/;
export const LOCAL_FILE_LINK_PREFIX = "streamdown:file:";

function isExcludedLink(value: string): boolean {
  return (
    value === "" ||
    value.startsWith("#") ||
    value.startsWith("?") ||
    value.startsWith("//") ||
    (URI_SCHEME.test(value) && !WINDOWS_ABSOLUTE_PATH.test(value))
  );
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * Return the local file path represented by a Markdown link, or null when the
 * link should keep Streamdown's normal link behavior.
 */
export function localFilePathFromHref(href: string): string | null {
  const value = href.trim();
  if (value.startsWith(LOCAL_FILE_LINK_PREFIX)) {
    const path = decodePath(value.slice(LOCAL_FILE_LINK_PREFIX.length));
    return isExcludedLink(path) ? null : path;
  }
  if (isExcludedLink(value)) return null;

  // Fragments, query strings, and numeric locations do not identify a
  // different workspace file. Encoded colons remain part of the filename.
  const suffixAt = value.search(/[?#]/);
  const rawPath = suffixAt < 0 ? value : value.slice(0, suffixAt);
  const pathWithoutLocation = rawPath.replace(LOCATION_SUFFIX, "");
  if (pathWithoutLocation === "") return null;

  const path = decodePath(pathWithoutLocation);
  return isExcludedLink(path) ? null : path;
}

/** Open a local file without allowing the browser to follow the link. */
export function openLocalFileLink(
  href: string,
  onOpen: (path: string) => void,
  preventDefault: () => void,
): boolean {
  const path = localFilePathFromHref(href);
  if (path === null) return false;
  preventDefault();
  onOpen(path);
  return true;
}

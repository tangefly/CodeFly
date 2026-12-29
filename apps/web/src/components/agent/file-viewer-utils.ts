import {
  classifyCodeFileType,
  type CodeFileType,
} from "./file-icons/code-file-types.js";

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  bash: "bash",
  c: "c",
  cpp: "cpp",
  css: "css",
  go: "go",
  h: "c",
  html: "html",
  ini: "ini",
  java: "java",
  js: "javascript",
  json: "json",
  jsx: "jsx",
  md: "markdown",
  mdx: "mdx",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sh: "bash",
  sql: "sql",
  toml: "toml",
  ts: "typescript",
  tsx: "tsx",
  txt: "text",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
};

/** Join a workspace path without assuming the host uses POSIX separators. */
export function joinPath(parent: string, child: string): string {
  if (child === "") return parent;
  const separator = parent.includes("\\") && !parent.includes("/") ? "\\" : "/";
  const trimmed = parent.replace(/[\\/]+$/, "");
  if (trimmed === "") return `${separator}${child}`;
  return `${trimmed}${separator}${child}`;
}

/** Resolve a tool-provided path against the current workspace for display. */
export function resolveWorkspacePath(root: string, target: string): string {
  if (target.startsWith("/") || target.startsWith("\\\\") || /^[A-Za-z]:[\\/]/.test(target)) {
    return target;
  }
  const normalized = target
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part !== "" && part !== ".")
    .join("/");
  return normalized === "" ? root : joinPath(root, normalized);
}

/** Return a slash-separated path relative to root, or null when outside it. */
export function relativePath(root: string, target: string): string | null {
  if (root === target) return "";
  const separator = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  const trimmed = root.replace(/[\\/]+$/, "") || root[0] || root;
  const prefix = trimmed.endsWith(separator) ? trimmed : `${trimmed}${separator}`;
  if (!target.startsWith(prefix)) return null;
  const relative = target.slice(prefix.length).replace(/\\/g, "/");
  return relative.split("/").includes("..") ? null : relative;
}

/** Directory keys needed to reveal a file or directory in the tree. */
export function ancestorPaths(relative: string, includeSelf: boolean): string[] {
  const parts = relative.split("/").filter(Boolean);
  const count = includeSelf ? parts.length : Math.max(0, parts.length - 1);
  return Array.from({ length: count }, (_, index) =>
    parts.slice(0, index + 1).join("/"),
  );
}

export function isMarkdownPath(path: string): boolean {
  return /\.(?:md|markdown|mdx)$/i.test(path);
}

export function languageForPath(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path;
  if (name.toLowerCase() === "dockerfile") return "dockerfile";
  if (name.toLowerCase() === "makefile") return "makefile";
  const extension = name.includes(".") ? name.split(".").pop()?.toLowerCase() : "";
  return (extension && LANGUAGE_BY_EXTENSION[extension]) || "text";
}

export type FilePreviewKind = "text" | "image" | "pdf";
export type FileIconKind =
  | "image"
  | "pdf"
  | "markdown"
  | "code"
  | "spreadsheet"
  | "archive"
  | "word"
  | "text"
  | "other";

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "ico",
  "svg",
]);
const SPREADSHEET_EXTENSIONS = new Set([
  "csv",
  "tsv",
  "xls",
  "xlsx",
  "xlsm",
  "ods",
]);
const ARCHIVE_EXTENSIONS = new Set([
  "zip",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "7z",
  "rar",
]);
const WORD_EXTENSIONS = new Set(["doc", "docx", "rtf", "odt"]);
const TEXT_EXTENSIONS = new Set(["txt", "log", "ini", "cfg", "conf"]);
const MARKDOWN_NAMES = new Set(["readme", "changelog", "contributing"]);
const CODE_NAMES = new Set([
  "dockerfile",
  "makefile",
  "gitignore",
  "npmrc",
  "env",
]);

function fileName(path: string): string {
  return (path.split(/[\\/]/).pop() ?? path).toLowerCase();
}

function extensionForPath(path: string): string {
  const name = fileName(path);
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1);
}

export function codeFileTypeForPath(path: string): CodeFileType | null {
  const name = fileName(path);
  const detailed = classifyCodeFileType(name, extensionForPath(path));
  if (detailed) return detailed;
  if (name === ".npmrc" || name === ".yarnrc" || name === ".pnpmrc") {
    return "node";
  }
  return null;
}

export function filePreviewKind(path: string): FilePreviewKind {
  const extension = extensionForPath(path);
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (extension === "pdf") return "pdf";
  return "text";
}

export function fileIconKind(path: string): FileIconKind {
  const name = fileName(path);
  const extension = extensionForPath(path);
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (extension === "pdf") return "pdf";
  const baseName = name.replace(/\.[^.]+$/, "");
  if (isMarkdownPath(path) || MARKDOWN_NAMES.has(baseName)) return "markdown";
  if (SPREADSHEET_EXTENSIONS.has(extension)) return "spreadsheet";
  if (ARCHIVE_EXTENSIONS.has(extension)) return "archive";
  if (WORD_EXTENSIONS.has(extension)) return "word";
  if (TEXT_EXTENSIONS.has(extension)) return "text";
  if (CODE_NAMES.has(name) || Object.hasOwn(LANGUAGE_BY_EXTENSION, extension)) {
    return "code";
  }
  if (extension === "") return "text";
  return "other";
}

/** Wrap source in a fence longer than any fence already present in the file. */
export function fencedCode(content: string, language: string): string {
  const runs = content.match(/^`{3,}/gm) ?? [];
  const length = runs.reduce(
    (longest, run) => Math.max(longest, run.length + 1),
    3,
  );
  const fence = "`".repeat(length);
  const body = content.endsWith("\n") ? content : `${content}\n`;
  return `${fence}${language}\n${body}${fence}`;
}

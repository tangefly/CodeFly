import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import {
  defaultComponents,
  defaultRehypePlugins,
  Streamdown,
  type Components,
} from "streamdown";
import {
  LOCAL_FILE_LINK_PREFIX,
  localFilePathFromHref,
  openLocalFileLink,
} from "../lib/local-file-links.js";
import { createCodePlugin } from "@streamdown/code";
import { cjk } from "@streamdown/cjk";
import { createMathPlugin } from "@streamdown/math";
import "katex/dist/katex.min.css";

const codePlugin = createCodePlugin({
  themes: ["github-light", "github-dark"],
});

const mathPlugin = createMathPlugin({
  singleDollarTextMath: true,
});

/** Keep the copy action; drop the download / fullscreen buttons. */
const streamdownControls = {
  table: { copy: true, download: false, fullscreen: false },
  code: { copy: true, download: false },
};

/** Open links directly instead of Streamdown's confirmation dialog. */
const linkSafety = { enabled: false };

interface MarkdownNode {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownNode[];
}

/** Preserve local paths before rehype-harden normalizes them as URLs. */
function preserveLocalFileLinks() {
  return (tree: MarkdownNode): void => {
    const visit = (node: MarkdownNode): void => {
      if (node.type === "element" && node.tagName === "a") {
        const properties = node.properties ?? (node.properties = {});
        const href = properties.href;
        if (typeof href === "string") {
          const path = localFilePathFromHref(href);
          if (path !== null) {
            properties.href = `${LOCAL_FILE_LINK_PREFIX}${encodeURIComponent(path)}`;
          }
        }
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

/**
 * Models sometimes emit LaTeX `\(...\)` / `\[...\]` delimiters, which
 * remark-math does not parse (it only understands `$` / `$$`). Normalize them
 * to Markdown math while leaving fenced and inline code untouched.
 */
export function normalizeMathDelimiters(input: string): string {
  let out = "";
  let i = 0;
  let displayMath = false;
  let inlineMath = false;
  let fence: { char: string; length: number } | null = null;

  while (i < input.length) {
    if (!displayMath && !inlineMath && (i === 0 || input[i - 1] === "\n")) {
      const newline = input.indexOf("\n", i);
      const lineEnd = newline < 0 ? input.length : newline;
      const line = input.slice(i, lineEnd);
      const next = newline < 0 ? input.length : newline + 1;
      const hasNewline = newline >= 0;
      const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);

      if (fence !== null) {
        out += line + (hasNewline ? "\n" : "");
        if (
          fenceMatch !== null &&
          fenceMatch[1]![0] === fence.char &&
          fenceMatch[1]!.length >= fence.length &&
          line.slice(fenceMatch[0].length).trim() === ""
        ) {
          fence = null;
        }
        i = next;
        continue;
      }
      if (fenceMatch !== null) {
        fence = { char: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
        out += line + (hasNewline ? "\n" : "");
        i = next;
        continue;
      }
    }

    const ch = input[i]!;
    const next = input[i + 1];

    if (!displayMath && !inlineMath && ch === "`") {
      let run = 1;
      while (input[i + run] === "`") run += 1;
      const marker = "`".repeat(run);
      const close = input.indexOf(marker, i + run);
      if (close < 0) {
        out += marker;
        i += run;
      } else {
        out += input.slice(i, close + run);
        i = close + run;
      }
      continue;
    }

    if (displayMath) {
      if (ch === "\\") {
        if (next === "]") {
          out += "\n$$\n";
          displayMath = false;
          i += 2;
          continue;
        }
        if (next === "\\") {
          out += "\\\\";
          i += 2;
          continue;
        }
      }
      out += ch;
      i += 1;
      continue;
    }

    if (inlineMath) {
      if (ch === "\\") {
        if (next === ")") {
          out += "$";
          inlineMath = false;
          i += 2;
          continue;
        }
        if (next === "\\") {
          out += "\\\\";
          i += 2;
          continue;
        }
      }
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "\\") {
      if (next === "[") {
        out = out.replace(/[ \t]+$/, "");
        if (out !== "" && !out.endsWith("\n")) out += "\n";
        out += "$$\n";
        displayMath = true;
        i += 2;
        continue;
      }
      if (next === "(") {
        out += "$";
        inlineMath = true;
        i += 2;
        continue;
      }
      if (next === "]" || next === ")") {
        out += ch + next;
        i += 2;
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return out;
}

/** While streaming, re-parse Markdown at most this often. */
const STREAM_RENDER_INTERVAL_MS = 60;

/**
 * Throttles the text handed to Streamdown. Re-parsing the whole message for
 * every streamed chunk competes with wheel scrolling on the main thread, so
 * intermediate frames are skipped; the final text always renders immediately
 * once streaming stops.
 */
function useThrottledText(text: string, intervalMs: number): string {
  const [display, setDisplay] = useState(text);
  const latest = useRef(text);
  const timer = useRef<number | null>(null);
  const lastRenderAt = useRef(0);

  latest.current = text;

  useEffect(() => {
    if (intervalMs <= 0) {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
      setDisplay(text);
      return;
    }
    if (text === display) return;

    const elapsed = Date.now() - lastRenderAt.current;
    if (elapsed >= intervalMs) {
      lastRenderAt.current = Date.now();
      setDisplay(text);
      return;
    }
    if (timer.current === null) {
      timer.current = window.setTimeout(() => {
        timer.current = null;
        lastRenderAt.current = Date.now();
        setDisplay(latest.current);
      }, intervalMs - elapsed);
    }
  }, [text, display, intervalMs]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  return intervalMs > 0 ? display : text;
}

/**
 * The expensive markdown/Streamdown tree. Memoized separately from the
 * throttle wrapper so raw streamed-token prop updates that do not advance the
 * throttled text skip parsing the document again.
 */
const MarkdownContent = memo(function MarkdownContent({
  text,
  streaming,
  lineNumbers,
  codeBlockMaxHeight,
  onLocalFileOpen,
}: {
  text: string;
  streaming: boolean;
  lineNumbers: boolean;
  codeBlockMaxHeight?: number | string;
  onLocalFileOpen?: (path: string) => void;
}) {
  const components = useMemo<Components | undefined>(() => {
    if (!onLocalFileOpen) return undefined;
    const DefaultLink = defaultComponents.a;
    return {
      a: (props: ComponentProps<typeof DefaultLink>) => {
        const href = typeof props.href === "string" ? props.href : "";
        const path = localFilePathFromHref(href);
        if (path === null) return <DefaultLink {...props} />;
        return (
          <DefaultLink
            {...props}
            href={path}
            data-local-file={path}
            onClick={(event) => {
              openLocalFileLink(href, onLocalFileOpen, () =>
                event.preventDefault(),
              );
            }}
          />
        );
      },
    };
  }, [onLocalFileOpen]);
  const rehypePlugins = useMemo(() => {
    if (!onLocalFileOpen) return undefined;
    return [
      defaultRehypePlugins.raw!,
      defaultRehypePlugins.sanitize!,
      preserveLocalFileLinks,
      defaultRehypePlugins.harden!,
    ];
  }, [onLocalFileOpen]);

  return (
    <Streamdown
      components={components}
      rehypePlugins={rehypePlugins}
      plugins={{ code: codePlugin, math: mathPlugin, cjk }}
      shikiTheme={["github-light", "github-dark"]}
      isAnimating={streaming}
      controls={streamdownControls}
      linkSafety={linkSafety}
      lineNumbers={lineNumbers}
      codeBlockMaxHeight={codeBlockMaxHeight}
      // Streamdown defaults to a 300px scroll box; let tables grow naturally.
      tableMaxHeight={Number.POSITIVE_INFINITY}
    >
      {text}
    </Streamdown>
  );
});

export const MarkdownRenderer = memo(function MarkdownRenderer({
  text,
  streaming = false,
  lineNumbers = false,
  codeBlockMaxHeight,
  onLocalFileOpen,
}: {
  text: string;
  streaming?: boolean;
  lineNumbers?: boolean;
  codeBlockMaxHeight?: number | string;
  onLocalFileOpen?: (path: string) => void;
}) {
  const renderedText = useThrottledText(
    text,
    streaming ? STREAM_RENDER_INTERVAL_MS : 0,
  );
  const normalizedText = useMemo(
    () => normalizeMathDelimiters(renderedText),
    [renderedText],
  );

  return (
    <div className="sd-prose">
      <MarkdownContent
        text={normalizedText}
        streaming={streaming}
        lineNumbers={lineNumbers}
        codeBlockMaxHeight={codeBlockMaxHeight}
        onLocalFileOpen={onLocalFileOpen}
      />
    </div>
  );
});

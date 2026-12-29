import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { FsReadResponse } from "@codefly/protocol";
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  RefreshCw,
  Slash,
  TextWrap,
} from "lucide-react";
import { api, asApiError } from "../../lib/api.js";
import { cn } from "../../lib/utils.js";
import { MarkdownRenderer } from "../MarkdownRenderer.js";
import { Button } from "../ui.js";
import { BinaryFileContentView } from "./BinaryFileContentView.js";
import {
  fencedCode,
  filePreviewKind,
  isMarkdownPath,
  languageForPath,
} from "./file-viewer-utils.js";

export interface FileContentViewProps {
  sessionId: string;
  path: string;
  reloadToken: number;
  /** Whether this tab is active (and may render actions into the panel bar). */
  active?: boolean;
  /** Toolbar slot in the right panel path bar for file actions. */
  actionsTarget?: HTMLElement | null;
}

function NoWrapIcon() {
  return (
    <span
      className="relative inline-flex h-3.5 w-3.5 items-center justify-center"
      aria-hidden="true"
    >
      <TextWrap className="h-3.5 w-3.5 opacity-50" />
      <Slash className="absolute h-4 w-4" />
    </span>
  );
}

function TextFileContentView({
  sessionId,
  path,
  reloadToken,
  active = false,
  actionsTarget = null,
}: FileContentViewProps) {
  const [file, setFile] = useState<FsReadResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [localReload, setLocalReload] = useState(0);
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setFile(null);
    setCopied(false);
    api
      .readFile(sessionId, path)
      .then((result) => {
        if (active) setFile(result);
      })
      .catch((reason: unknown) => {
        if (active) setError(asApiError(reason).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId, path, reloadToken, localReload]);

  const copy = (): void => {
    if (!file || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(file.content)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  const markdown = isMarkdownPath(path);
  const wrapLabel = wrap ? "取消换行" : "使用换行";
  const rendered = file
    ? markdown
      ? file.content
      : fencedCode(file.content, languageForPath(path))
    : "";

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label="文件预览">
      {active && actionsTarget
        ? createPortal(
            <>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0"
                aria-pressed={wrap}
                aria-label={wrapLabel}
                title={wrapLabel}
                onClick={() => setWrap((value) => !value)}
              >
                {wrap ? <NoWrapIcon /> : <TextWrap className="h-3.5 w-3.5" />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0"
                aria-label={copied ? "已复制" : "复制文件内容"}
                title={copied ? "已复制" : "复制文件内容"}
                disabled={!file}
                onClick={copy}
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0"
                aria-label="刷新文件"
                title="刷新文件"
                onClick={() => setLocalReload((value) => value + 1)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </>,
            actionsTarget,
          )
        : null}

      <div
        className={cn(
          "min-h-0 flex-1 overflow-auto",
          wrap && "[&_pre]:whitespace-pre-wrap [&_pre]:break-words",
        )}
      >
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在读取文件…
          </div>
        ) : error ? (
          <div
            className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
            role="alert"
          >
            <AlertTriangle className="h-6 w-6 text-warning" />
            <p className="max-w-md break-words text-xs leading-5 text-muted-foreground">
              {error}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLocalReload((value) => value + 1)}
            >
              重试
            </Button>
          </div>
        ) : file?.content === "" ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            文件为空
          </div>
        ) : file ? (
          <div className={cn("h-full min-h-0", markdown ? "p-4" : "cf-file-code")}>
            <MarkdownRenderer
              text={rendered}
              lineNumbers={!markdown}
              codeBlockMaxHeight={markdown ? undefined : 0}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function FileContentView(props: FileContentViewProps) {
  const kind = filePreviewKind(props.path);
  if (kind === "text") return <TextFileContentView {...props} />;
  return <BinaryFileContentView {...props} kind={kind} />;
}

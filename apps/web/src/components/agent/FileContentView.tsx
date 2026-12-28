import { useEffect, useState } from "react";
import type { FsReadResponse } from "@codefly/protocol";
import {
  AlertTriangle,
  Check,
  Copy,
  FileText,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { api, asApiError } from "../../lib/api.js";
import { basename, cn } from "../../lib/utils.js";
import { MarkdownRenderer } from "../MarkdownRenderer.js";
import { Button } from "../ui.js";
import {
  fencedCode,
  isMarkdownPath,
  languageForPath,
} from "./file-viewer-utils.js";

interface FileContentViewProps {
  sessionId: string;
  path: string;
  reloadToken: number;
}

export function FileContentView({
  sessionId,
  path,
  reloadToken,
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
  const rendered = file
    ? markdown
      ? file.content
      : fencedCode(file.content, languageForPath(path))
    : "";

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label="文件预览">
      <header className="flex min-h-11 shrink-0 items-center gap-1.5 border-b border-border px-3 py-1.5">
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium" title={path}>
            {basename(path)}
          </div>
          <div
            className="truncate font-mono text-[10px] text-muted-foreground/70"
            title={path}
          >
            {path}
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 px-2 text-[11px]"
          aria-pressed={wrap}
          onClick={() => setWrap((value) => !value)}
        >
          {wrap ? "不换行" : "换行"}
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
      </header>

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

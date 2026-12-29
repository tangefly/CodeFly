import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { api, asApiError } from "../../lib/api.js";
import { basename } from "../../lib/utils.js";
import { Button } from "../ui.js";
import { PdfPreview } from "./PdfPreview.js";
import type { FilePreviewKind } from "./file-viewer-utils.js";

interface BinaryFileContentViewProps {
  sessionId: string;
  path: string;
  reloadToken: number;
  kind: Exclude<FilePreviewKind, "text">;
  active?: boolean;
  actionsTarget?: HTMLElement | null;
}

export function BinaryFileContentView({
  sessionId,
  path,
  reloadToken,
  kind,
  active = false,
  actionsTarget = null,
}: BinaryFileContentViewProps) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [localReload, setLocalReload] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setBlob(null);
    api
      .readFileBlob(sessionId, path, controller.signal)
      .then((result) => {
        if (active) setBlob(result);
      })
      .catch((reason: unknown) => {
        if (active && !controller.signal.aborted) {
          setError(asApiError(reason).message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [sessionId, path, reloadToken, localReload]);

  useEffect(() => {
    if (kind !== "image" || blob === null) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setImageUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [blob, kind]);

  const retry = (): void => setLocalReload((value) => value + 1);
  const name = basename(path);

  return (
    <section
      className="flex h-full min-h-0 flex-col"
      aria-label={kind === "image" ? "图片预览" : "PDF 预览"}
    >
      {active && actionsTarget
        ? createPortal(
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0"
              aria-label="刷新文件"
              title="刷新文件"
              onClick={retry}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>,
            actionsTarget,
          )
        : null}

      <div className="min-h-0 flex-1 overflow-auto bg-canvas/30">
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
            <Button variant="outline" size="sm" onClick={retry}>
              重试
            </Button>
          </div>
        ) : blob === null ? null : kind === "pdf" ? (
          <PdfPreview blob={blob} />
        ) : imageUrl ? (
          <div className="flex min-h-full items-center justify-center p-4">
            <img
              src={imageUrl}
              alt={name}
              decoding="async"
              referrerPolicy="no-referrer"
              className="max-h-full max-w-full object-contain"
              onError={() => setError("图片加载失败，请重试。")}
            />
          </div>
        ) : (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在准备图片…
          </div>
        )}
      </div>
    </section>
  );
}

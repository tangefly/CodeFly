import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
} from "pdfjs-dist";
import type { TextLayerBuilder } from "pdfjs-dist/web/pdf_viewer.mjs";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import { Button } from "../ui.js";
import "./PdfPreview.css";

const MAX_PAGE_PIXELS = 16_777_216;

type PdfRuntime = {
  document: PDFDocumentProxy;
  textLayerBuilder: typeof TextLayerBuilder;
};

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function PdfPreview({ blob }: { blob: Blob }) {
  const [runtime, setRuntime] = useState<PdfRuntime | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let loadingTask: PDFDocumentLoadingTask | undefined;
    setLoading(true);
    setError(null);
    setRuntime(null);

    const load = async (): Promise<void> => {
      // The viewer reads globalThis.pdfjsLib while it is being evaluated.
      const pdfjs = await import("pdfjs-dist");
      if (!active) return;
      const viewer = await import("pdfjs-dist/web/pdf_viewer.mjs");
      if (!active) return;
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      const buffer = await blob.arrayBuffer();
      if (!active) return;
      loadingTask = pdfjs.getDocument({
        data: new Uint8Array(buffer),
        cMapPacked: true,
        useWorkerFetch: false,
        enableXfa: false,
        stopAtErrors: true,
        isEvalSupported: false,
      });
      const document = await loadingTask.promise;
      if (!active) return;
      setRuntime({ document, textLayerBuilder: viewer.TextLayerBuilder });
      setLoading(false);
    };

    void load().catch((reason: unknown) => {
      if (!active) return;
      setError(errorMessage(reason));
      setLoading(false);
    });
    return () => {
      active = false;
      if (loadingTask) void loadingTask.destroy().catch(() => undefined);
    };
  }, [blob, attempt]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        正在加载 PDF…
      </div>
    );
  }
  if (error) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
        role="alert"
      >
        <AlertTriangle className="h-6 w-6 text-warning" />
        <p className="max-w-md break-words text-xs leading-5 text-muted-foreground">
          {error}
        </p>
        <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
          重试
        </Button>
      </div>
    );
  }
  if (!runtime) return null;

  return (
    <div className="cf-pdf-document">
      <div className="cf-pdf-meta">共 {runtime.document.numPages} 页</div>
      <div className="cf-pdf-pages">
        {Array.from({ length: runtime.document.numPages }, (_, index) => {
          const pageNumber = index + 1;
          return (
            <PdfPage
              key={pageNumber}
              document={runtime.document}
              textLayerBuilder={runtime.textLayerBuilder}
              pageNumber={pageNumber}
              initiallyRequested={pageNumber === 1}
            />
          );
        })}
      </div>
    </div>
  );
}

interface PdfPageProps {
  document: PDFDocumentProxy;
  textLayerBuilder: typeof TextLayerBuilder;
  pageNumber: number;
  initiallyRequested: boolean;
}

function PdfPage({
  document,
  textLayerBuilder,
  pageNumber,
  initiallyRequested,
}: PdfPageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [requested, setRequested] = useState(initiallyRequested);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (requested) return;
    const host = hostRef.current;
    if (!host) return;
    if (typeof IntersectionObserver === "undefined") {
      setRequested(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRequested(true);
          observer.disconnect();
        }
      },
      { rootMargin: "100% 0px" },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [requested]);

  useEffect(() => {
    if (!requested) return;
    const host = hostRef.current;
    const canvas = canvasRef.current;
    const textHost = textRef.current;
    if (!host || !canvas || !textHost) return;

    let active = true;
    let page: PDFPageProxy | undefined;
    let pageCleaned = false;
    let renderTask: RenderTask | undefined;
    let textLayer: TextLayerBuilder | undefined;
    let textTask: Promise<void> | undefined;
    let resizeObserver: ResizeObserver | undefined;
    const cleanPage = (): void => {
      if (page && !pageCleaned) {
        pageCleaned = true;
        page.cleanup();
      }
    };

    setStatus("loading");
    setError(null);
    const render = async (): Promise<void> => {
      page = await document.getPage(pageNumber);
      if (!active) {
        cleanPage();
        return;
      }
      const viewport = page.getViewport({ scale: 96 / 72 });
      host.style.maxWidth = `${viewport.width}px`;
      host.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        Math.sqrt(MAX_PAGE_PIXELS / Math.max(1, viewport.width * viewport.height)),
      );
      canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
      canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
      renderTask = page.render({
        canvas,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });

      textLayer = new textLayerBuilder({
        pdfPage: page,
        onAppend: () => {
          if (!active) textLayer?.cancel();
          else if (textLayer) textHost.append(textLayer.div);
        },
      });
      textLayer.div.style.setProperty(
        "--total-scale-factor",
        String(viewport.scale * viewport.userUnit),
      );
      textLayer.div.style.setProperty("--scale-round-x", "1px");
      textLayer.div.style.setProperty("--scale-round-y", "1px");
      const resize = (): void => {
        if (!textLayer) return;
        const scale = textHost.getBoundingClientRect().width / viewport.width;
        textLayer.div.style.scale = String(scale);
      };
      resize();
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(textHost);
      }
      textTask = textLayer.render({ viewport });
      await Promise.all([renderTask.promise, textTask]);
      if (active) setStatus("ready");
    };

    void render().catch((reason: unknown) => {
      if (!active) return;
      setError(errorMessage(reason));
      setStatus("error");
    });
    return () => {
      active = false;
      renderTask?.cancel();
      textLayer?.cancel();
      resizeObserver?.disconnect();
      void Promise.allSettled([renderTask?.promise, textTask]).then(() => {
        cleanPage();
        canvas.width = 0;
        canvas.height = 0;
      });
    };
  }, [document, pageNumber, requested, attempt, textLayerBuilder]);

  return (
    <div ref={hostRef} className="cf-pdf-page" data-pdf-page={pageNumber}>
      {status !== "ready" && status !== "error" ? (
        <div className="cf-pdf-placeholder" role="status" aria-label="正在渲染 PDF 页面" />
      ) : null}
      <canvas ref={canvasRef} className="cf-pdf-canvas" role="img" aria-label={`PDF 第 ${pageNumber} 页`} />
      <div ref={textRef} className="cf-pdf-text" />
      {status === "error" ? (
        <div className="cf-pdf-status" role="alert">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
            重试
          </Button>
        </div>
      ) : null}
    </div>
  );
}

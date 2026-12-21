import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  FileText,
  Library,
  Loader2,
  Plus,
  Search,
  Star,
} from "lucide-react";
import type {
  AcademicPaper,
  ArxivPaper,
  PaperOutline,
  PaperRecord,
} from "@codefly/protocol";
import type { ToolMessage } from "../../lib/store.js";
import { useAppStore } from "../../lib/store.js";
import { PAPER_TOOL_LABEL } from "../../lib/tool-labels.js";
import { cn, formatDuration } from "../../lib/utils.js";
import { ProcessRow } from "../ProcessRow.js";
import { Button } from "../ui.js";

interface PaperToolData {
  results?: Array<ArxivPaper | AcademicPaper>;
  paper?: ArxivPaper | AcademicPaper | PaperRecord;
  papers?: PaperRecord[];
  paperId?: string | null;
  action?: string;
  outline?: PaperOutline;
  hits?: Array<{ page: number; excerpt: string }>;
  startPage?: number;
  endPage?: number;
  section?: string | null;
  chars?: number;
  format?: string;
  total?: number;
  errors?: Array<{ source: string; message: string }>;
  sourceCounts?: Record<string, number>;
  inLibrary?: boolean;
}

interface PaperRef {
  arxivId?: string;
  doi?: string;
  semanticScholarId?: string;
  openAlexId?: string;
  url?: string;
}

const SOURCE_LABEL: Record<string, string> = {
  semantic_scholar: "Semantic Scholar",
  openalex: "OpenAlex",
  crossref: "Crossref",
  arxiv: "arXiv",
};

const VENUE_TYPE_LABEL: Record<string, string> = {
  journal: "期刊",
  conference: "会议",
  preprint: "预印本",
  other: "其他",
};

const STATUS_LABEL: Record<string, string> = {
  unread: "未读",
  reading: "在读",
  read: "已读",
};

function isAcademicPaper(value: unknown): value is AcademicPaper {
  return (
    typeof value === "object" &&
    value !== null &&
    "sources" in value &&
    Array.isArray((value as AcademicPaper).sources) &&
    "venue" in value &&
    "semanticScholarId" in value &&
    !("id" in value)
  );
}

function isArxivPaper(value: unknown): value is ArxivPaper {
  return (
    typeof value === "object" &&
    value !== null &&
    "arxivId" in value &&
    typeof (value as ArxivPaper).arxivId === "string" &&
    "updatedAt" in value &&
    !("sources" in value) &&
    !("id" in value)
  );
}

function academicKey(paper: AcademicPaper, index: number): string {
  return (
    paper.doi ??
    paper.arxivId ??
    paper.openAlexId ??
    paper.semanticScholarId ??
    `result-${index}`
  );
}

function refForAcademic(paper: AcademicPaper): PaperRef {
  if (paper.doi !== null) return { doi: paper.doi };
  if (paper.arxivId !== null) return { arxivId: paper.arxivId };
  if (paper.openAlexId !== null) return { openAlexId: paper.openAlexId };
  if (paper.semanticScholarId !== null) {
    return { semanticScholarId: paper.semanticScholarId };
  }
  return { url: paper.absUrl };
}

function isPaperRecord(value: unknown): value is PaperRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof (value as PaperRecord).id === "string" &&
    "status" in value
  );
}

export function PaperToolCard({ message }: { message: ToolMessage }) {
  const meta = message.meta ?? {};
  const data = (meta.data ?? {}) as PaperToolData;
  const addPaperByRef = useAppStore((state) => state.addPaperByRef);
  const addPaperToContext = useAppStore((state) => state.addPaperToContext);
  const openPaperLibrary = useAppStore((state) => state.openPaperLibrary);
  const openPaperDetail = useAppStore((state) => state.openPaperDetail);
  const [busy, setBusy] = useState<string | null>(null);
  const [outputOpen, setOutputOpen] = useState(false);
  const label = PAPER_TOOL_LABEL[message.toolName] ?? message.toolName;

  const addToLibrary = async (ref: PaperRef, key: string): Promise<void> => {
    setBusy(`add:${key}`);
    await addPaperByRef(ref);
    setBusy(null);
  };

  const bringIntoContext = async (paperId: string): Promise<void> => {
    setBusy(`context:${paperId}`);
    await addPaperToContext(paperId);
    setBusy(null);
  };

  const addRefToContext = async (ref: PaperRef, key: string): Promise<void> => {
    setBusy(`context:${key}`);
    const added = await addPaperByRef(ref);
    if (added !== null) await addPaperToContext(added.id);
    setBusy(null);
  };

  const openLibraryPaper = (paperId: string): void => {
    openPaperLibrary();
    openPaperDetail(paperId);
  };

  const results = data.results ?? [];
  const arxivResults = results.filter(isArxivPaper);
  const academicResults = results.filter(isAcademicPaper);
  const paper = data.paper;
  const outline = data.outline;
  const hits = data.hits ?? [];

  // A card folds its execution details behind the header. Live runs open
  // themselves; settled calls fold back up unless the user toggled it by hand.
  // Failures fold when they arrive, but remain manually expandable.
  const hasDetails =
    message.status === "running" ||
    (message.status === "error" && Boolean(message.content)) ||
    (message.toolName === "arxiv_search" && arxivResults.length > 0) ||
    (message.toolName === "scholar_search" &&
      (results.length > 0 || (data.errors?.length ?? 0) > 0)) ||
    (message.toolName === "arxiv_get" && isArxivPaper(paper)) ||
    (message.toolName === "scholar_get" && isAcademicPaper(paper)) ||
    ["paper_outline", "paper_read", "paper_search"].includes(
      message.toolName,
    ) ||
    message.toolName.startsWith("library_");
  const autoOpen = hasDetails && message.status === "running";
  const [open, setOpen] = useState(autoOpen);
  const manual = useRef(false);

  useEffect(() => {
    if (!manual.current) setOpen(autoOpen);
  }, [autoOpen]);

  useEffect(() => {
    if (message.status === "error") setOpen(false);
  }, [message.status]);

  const toggle = (): void => {
    manual.current = true;
    setOpen((value) => !value);
  };

  const summaryParts = [
    typeof meta.query === "string" ? `“${meta.query}”` : null,
    typeof meta.venue === "string" ? meta.venue : null,
    meta.paperTitle ??
      (isArxivPaper(paper)
        ? paper.title
        : isAcademicPaper(paper)
          ? paper.title
          : isPaperRecord(paper)
            ? paper.title
            : null),
    typeof meta.resultCount === "number" ? `${meta.resultCount} 条` : null,
    typeof meta.pageRange === "string" ? `第 ${meta.pageRange} 页` : null,
    typeof meta.charCount === "number"
      ? `${Math.round(meta.charCount / 1000)}k 字符`
      : null,
  ].filter((part): part is string => part !== null && part !== "");
  const summary = summaryParts.join(" · ");

  return (
    <ProcessRow
      className="cf-fade-up"
      icon={
        message.toolName.startsWith("arxiv") ||
        message.toolName.startsWith("scholar") ? (
          <Search className="h-3.5 w-3.5" />
        ) : message.toolName.startsWith("library") ? (
          <Library className="h-3.5 w-3.5" />
        ) : (
          <BookOpen className="h-3.5 w-3.5" />
        )
      }
      title={label}
      summary={summary}
      suffix={
        <>
          {message.status === "error" ? (
            <span className="text-danger/80">失败</span>
          ) : null}
          {message.status === "cancelled" ? <span>已取消</span> : null}
          {typeof meta.durationMs === "number" ? (
            <span>{formatDuration(meta.durationMs)}</span>
          ) : null}
        </>
      }
      status={message.status === "running" ? "running" : undefined}
      open={open}
      expandable={hasDetails}
      onToggle={toggle}
      bodyClassName="ml-0 border-0 pl-0"
    >

      {open ? (
        <>
          {message.status === "running" ? (
            <div className="flex items-center gap-2 border-t border-border/60 bg-panel px-4 py-2 text-[11px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin text-primary/80" />
              {message.progress ?? "论文工具执行中…"}
            </div>
          ) : null}

          {message.toolName === "scholar_search" && academicResults.length > 0 ? (
            <div className="space-y-2 border-t border-border/60 bg-panel p-2.5">
              {academicResults.map((result, index) => {
                const key = academicKey(result, index);
                const ref = refForAcademic(result);
                return (
                  <div
                    key={`${key}-${index}`}
                    className="rounded-lg border border-border/60 bg-card/45 p-2.5"
                  >
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 shrink-0 font-mono text-[10px] text-primary/70">
                        {index + 1}.
                      </span>
                      {result.absUrl !== "" ? (
                        <a
                          href={result.absUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="min-w-0 flex-1 text-xs font-medium leading-5 text-link hover:underline"
                        >
                          {result.title}
                        </a>
                      ) : (
                        <span className="min-w-0 flex-1 text-xs font-medium leading-5 text-foreground">
                          {result.title}
                        </span>
                      )}
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground/50">
                        {result.publishedAt?.slice(0, 10) ?? ""}
                      </span>
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted-foreground/70">
                      <span className="truncate">
                        {result.authors.slice(0, 5).join(", ")}
                        {result.authors.length > 5 ? " et al." : ""}
                      </span>
                      {result.venue ? (
                        <>
                          <span>·</span>
                          <span>{result.venue}</span>
                        </>
                      ) : null}
                      {result.venueType ? (
                        <span className="rounded border border-border/60 px-1 py-px text-[10px]">
                          {VENUE_TYPE_LABEL[result.venueType] ?? result.venueType}
                        </span>
                      ) : null}
                      {result.citationCount !== null ? (
                        <>
                          <span>·</span>
                          <span>引用 {result.citationCount}</span>
                        </>
                      ) : null}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted-foreground/60">
                      {result.doi ? (
                        <span className="font-mono">DOI {result.doi}</span>
                      ) : null}
                      {result.arxivId ? (
                        <span className="font-mono">arXiv {result.arxivId}</span>
                      ) : null}
                      <span className="ml-auto flex flex-wrap gap-1">
                        {result.sources.map((source) => (
                          <span
                            key={source}
                            className="rounded bg-muted/50 px-1 py-px text-[10px]"
                          >
                            {SOURCE_LABEL[source] ?? source}
                          </span>
                        ))}
                      </span>
                    </p>
                    <p className="mt-1 line-clamp-3 text-[10px] leading-5 text-muted-foreground/80">
                      {result.abstract}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7"
                        disabled={busy !== null}
                        onClick={() => void addToLibrary(ref, key)}
                      >
                        {busy === `add:${key}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Plus className="h-3 w-3" />
                        )}
                        加入论文库
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7"
                        disabled={busy !== null}
                        onClick={() => void addRefToContext(ref, key)}
                      >
                        {busy === `context:${key}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <BookOpen className="h-3 w-3" />
                        )}
                        加入上下文
                      </Button>
                      {result.pdfUrl ? (
                        <a
                          href={result.pdfUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="ml-auto inline-flex items-center gap-1 text-[10px] text-link hover:underline"
                        >
                          PDF
                          <ArrowUpRight className="h-3 w-3" />
                        </a>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {message.toolName === "scholar_search" &&
          data.errors !== undefined &&
          data.errors.length > 0 ? (
            <div className="border-t border-warning/30 bg-warning/5 px-3 py-2 text-[10px] leading-4 text-warning/90">
              部分来源失败：{data.errors.map((entry) => entry.message).join("；")}
            </div>
          ) : null}

          {message.toolName === "arxiv_search" && arxivResults.length > 0 ? (
            <div className="space-y-2 border-t border-border/60 bg-panel p-2.5">
              {arxivResults.map((result, index) => (
                <div
                  key={`${result.arxivId}-${index}`}
                  className="rounded-lg border border-border/60 bg-card/45 p-2.5"
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 shrink-0 font-mono text-[10px] text-primary/70">
                      {index + 1}.
                    </span>
                    <a
                      href={result.absUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="min-w-0 flex-1 text-xs font-medium leading-5 text-link hover:underline"
                    >
                      {result.title}
                    </a>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground/50">
                      {result.publishedAt.slice(0, 10)}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-[10px] text-muted-foreground/70">
                    {result.authors.slice(0, 5).join(", ")}
                    {result.authors.length > 5 ? " et al." : ""} ·{" "}
                    <span className="font-mono">{result.arxivId}</span> ·{" "}
                    {result.categories.join(", ")}
                  </p>
                  <p className="mt-1 line-clamp-3 text-[10px] leading-5 text-muted-foreground/80">
                    {result.abstract}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7"
                      disabled={busy !== null}
                      onClick={() =>
                        void addToLibrary(
                          { arxivId: result.arxivId },
                          result.arxivId,
                        )
                      }
                    >
                      {busy === `add:${result.arxivId}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Plus className="h-3 w-3" />
                      )}
                      加入论文库
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7"
                      disabled={busy !== null}
                      onClick={() =>
                        void addRefToContext(
                          { arxivId: result.arxivId },
                          result.arxivId,
                        )
                      }
                    >
                      {busy === `context-arxiv:${result.arxivId}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <BookOpen className="h-3 w-3" />
                      )}
                      加入上下文
                    </Button>
                    <a
                      href={result.pdfUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="ml-auto inline-flex items-center gap-1 text-[10px] text-link hover:underline"
                    >
                      PDF
                      <ArrowUpRight className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {message.toolName === "arxiv_get" && isArxivPaper(paper) ? (
            <div className="border-t border-border/60 bg-panel p-3">
              <div className="flex items-start gap-2">
                <a
                  href={paper.absUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 flex-1 text-xs font-medium leading-5 text-link hover:underline"
                >
                  {paper.title}
                </a>
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground/50">
                  {paper.arxivId}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground/70">
                {paper.authors.join(", ")} · {paper.publishedAt.slice(0, 10)}
              </p>
              <p className="mt-2 whitespace-pre-wrap text-[10px] leading-5 text-muted-foreground/80">
                {paper.abstract}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7"
                  disabled={busy !== null}
                  onClick={() =>
                    void addToLibrary({ arxivId: paper.arxivId }, paper.arxivId)
                  }
                >
                  <Plus className="h-3 w-3" />
                  加入论文库
                </Button>
                {typeof data.paperId === "string" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7"
                    onClick={() => openLibraryPaper(data.paperId as string)}
                  >
                    <Library className="h-3 w-3" />
                    在论文库中查看
                  </Button>
                ) : null}
                <a
                  href={paper.pdfUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto inline-flex items-center gap-1 text-[10px] text-link hover:underline"
                >
                  PDF
                  <ArrowUpRight className="h-3 w-3" />
                </a>
              </div>
            </div>
          ) : null}

          {message.toolName === "scholar_get" && isAcademicPaper(paper) ? (
            <div className="border-t border-border/60 bg-panel p-3">
              <div className="flex items-start gap-2">
                {paper.absUrl !== "" ? (
                  <a
                    href={paper.absUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 flex-1 text-xs font-medium leading-5 text-link hover:underline"
                  >
                    {paper.title}
                  </a>
                ) : (
                  <span className="min-w-0 flex-1 text-xs font-medium leading-5 text-foreground">
                    {paper.title}
                  </span>
                )}
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground/50">
                  {paper.publishedAt?.slice(0, 10) ?? ""}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground/70">
                {paper.authors.slice(0, 6).join(", ")}
                {paper.authors.length > 6 ? " et al." : ""}
                {paper.venue ? ` · ${paper.venue}` : ""}
                {paper.venueType
                  ? ` (${VENUE_TYPE_LABEL[paper.venueType] ?? paper.venueType})`
                  : ""}
                {paper.citationCount !== null
                  ? ` · 引用 ${paper.citationCount}`
                  : ""}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground/60">
                {paper.doi ? (
                  <span className="font-mono">DOI {paper.doi}</span>
                ) : null}
                {paper.arxivId ? (
                  <span className="font-mono">arXiv {paper.arxivId}</span>
                ) : null}
                {paper.sources.map((source) => (
                  <span
                    key={source}
                    className="rounded bg-muted/50 px-1 py-px text-[10px]"
                  >
                    {SOURCE_LABEL[source] ?? source}
                  </span>
                ))}
              </p>
              <p className="mt-2 whitespace-pre-wrap text-[10px] leading-5 text-muted-foreground/80">
                {paper.abstract || "（无摘要）"}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7"
                  disabled={busy !== null}
                  onClick={() => {
                    const key = academicKey(paper, 0);
                    void addToLibrary(refForAcademic(paper), key);
                  }}
                >
                  <Plus className="h-3 w-3" />
                  加入论文库
                </Button>
                {typeof data.paperId === "string" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7"
                    onClick={() => openLibraryPaper(data.paperId as string)}
                  >
                    <Library className="h-3 w-3" />
                    在论文库中查看
                  </Button>
                ) : null}
                {paper.pdfUrl ? (
                  <a
                    href={paper.pdfUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-auto inline-flex items-center gap-1 text-[10px] text-link hover:underline"
                  >
                    PDF
                    <ArrowUpRight className="h-3 w-3" />
                  </a>
                ) : null}
              </div>
            </div>
          ) : null}

          {["paper_outline", "paper_read", "paper_search"].includes(
            message.toolName,
          ) ? (
            <div className="space-y-2 border-t border-border/60 bg-panel p-3">
              <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground/65">
                {meta.pageRange ? (
                  <span className="rounded border border-border/60 px-1.5 py-0.5">
                    第 {meta.pageRange} 页
                  </span>
                ) : null}
                {typeof meta.charCount === "number" ? (
                  <span>{Math.round(meta.charCount / 1000)}k 字符</span>
                ) : null}
                {typeof meta.libraryStatus === "string" ? (
                  <span className="rounded-full border border-border px-1.5 py-px">
                    {STATUS_LABEL[meta.libraryStatus] ?? meta.libraryStatus}
                  </span>
                ) : null}
                {typeof meta.paperId === "string" &&
                data.inLibrary !== false ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto h-6 px-2 text-[10px]"
                    onClick={() => openLibraryPaper(meta.paperId as string)}
                  >
                    <Library className="h-3 w-3" />
                    论文库
                  </Button>
                ) : data.inLibrary === false ? (
                  <span className="ml-auto rounded-full border border-border px-1.5 py-px text-[10px]">
                    临时阅读 · 未入库
                  </span>
                ) : null}
              </div>

              {outline !== undefined ? (
                <div className="space-y-1">
                  {outline.sections.map((section, index) => (
                    <div
                      key={`${section.title}-${index}`}
                      className="flex items-center gap-2 rounded border border-border/40 bg-card/30 px-2 py-1 text-[10px] text-muted-foreground/80"
                    >
                      <span className="font-mono text-[11px] text-primary/60">
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{section.title}</span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground/50">
                        p{section.startPage}-{section.endPage}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}

              {hits.length > 0 ? (
                <div className="space-y-1.5">
                  {hits.map((hit, index) => (
                    <div
                      key={`${hit.page}-${index}`}
                      className="rounded border border-border/40 bg-card/30 px-2 py-1.5 text-[10px] leading-5 text-muted-foreground/80"
                    >
                      <span className="mr-1.5 rounded bg-muted/60 px-1 py-px font-mono text-[10px] text-muted-foreground/70">
                        p{hit.page}
                      </span>
                      {hit.excerpt}
                    </div>
                  ))}
                </div>
              ) : null}

              {message.content && message.status !== "running" ? (
                <div className="overflow-hidden rounded-lg border border-border/50">
                  <button
                    type="button"
                    onClick={() => setOutputOpen((value) => !value)}
                    className="flex w-full items-center gap-2 bg-card/30 px-2 py-1.5 text-left text-[10px] text-muted-foreground/70 hover:bg-muted/20"
                  >
                    <ChevronRight
                      className={cn(
                        "h-3 w-3 transition-transform",
                        outputOpen && "rotate-90",
                      )}
                    />
                    {message.toolName === "paper_read"
                      ? "阅读内容"
                      : message.toolName === "paper_search"
                        ? "检索结果"
                        : "目录详情"}
                  </button>
                  {outputOpen ? (
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words bg-panel px-2 py-1.5 font-mono cf-tool-output leading-5 text-foreground/80">
                      {message.content}
                    </pre>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {message.toolName.startsWith("library_") ? (
            <div className="space-y-2 border-t border-border/60 bg-panel p-3">
              {isPaperRecord(paper) ? (
                <div className="rounded-lg border border-border/60 bg-card/40 p-2.5">
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => openLibraryPaper(paper.id)}
                      className="min-w-0 flex-1 text-left text-xs font-medium leading-5 text-foreground hover:text-primary"
                    >
                      {paper.title}
                    </button>
                    {paper.starred ? (
                      <Star className="h-3 w-3 shrink-0 fill-warning text-warning" />
                    ) : null}
                    <span className="shrink-0 rounded-full border border-border px-1.5 py-px text-[11px] text-muted-foreground/70">
                      {STATUS_LABEL[paper.status] ?? paper.status}
                    </span>
                  </div>
                  <p className="mt-1 text-[10px] text-muted-foreground/70">
                    {paper.authors.slice(0, 4).join(", ")}
                    {paper.authors.length > 4 ? " et al." : ""}
                    {paper.venue ? ` · ${paper.venue}` : ""}
                    {paper.arxivId
                      ? ` · arXiv ${paper.arxivId}`
                      : paper.doi
                        ? ` · DOI ${paper.doi}`
                        : ""}
                    {paper.citationCount !== null
                      ? ` · 引用 ${paper.citationCount}`
                      : ""}
                  </p>
                  {paper.tags.length > 0 ? (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {paper.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-muted/50 px-1 py-px text-[10px] text-muted-foreground/70"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7"
                      disabled={busy !== null}
                      onClick={() => void bringIntoContext(paper.id)}
                    >
                      {busy === `context:${paper.id}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <BookOpen className="h-3 w-3" />
                      )}
                      加入上下文
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7"
                      onClick={() => openLibraryPaper(paper.id)}
                    >
                      <Library className="h-3 w-3" />
                      在论文库中整理
                    </Button>
                  </div>
                </div>
              ) : null}

              {data.papers !== undefined && data.papers.length > 0 ? (
                <div className="space-y-1.5">
                  {data.papers.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center gap-2 rounded border border-border/40 bg-card/30 px-2 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => openLibraryPaper(entry.id)}
                        className="min-w-0 flex-1 truncate text-left text-[10px] text-foreground/80 hover:text-primary"
                        title={entry.title}
                      >
                        {entry.title}
                      </button>
                      <span className="shrink-0 text-[11px] text-muted-foreground/50">
                        {STATUS_LABEL[entry.status] ?? entry.status}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5"
                        onClick={() => void bringIntoContext(entry.id)}
                      >
                        <BookOpen className="h-3 w-3" />
                      </Button>
                    </div>
                  ))}
                </div>
              ) : null}

              {message.toolName === "library_export" && message.content ? (
                <div className="overflow-hidden rounded-lg border border-border/50">
                  <button
                    type="button"
                    onClick={() => setOutputOpen((value) => !value)}
                    className="flex w-full items-center gap-2 bg-card/30 px-2 py-1.5 text-left text-[10px] text-muted-foreground/70 hover:bg-muted/20"
                  >
                    <ChevronRight
                      className={cn(
                        "h-3 w-3 transition-transform",
                        outputOpen && "rotate-90",
                      )}
                    />
                    导出内容（{data.format === "bibtex" ? "BibTeX" : "Markdown"}）
                  </button>
                  {outputOpen ? (
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words bg-panel px-2 py-1.5 font-mono cf-tool-output leading-5 text-foreground/80">
                      {message.content}
                    </pre>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {message.status === "error" && message.content ? (
            <div className="border-t border-danger/20 bg-danger/5 px-3 py-2 cf-tool-output leading-5 text-danger/90">
              {message.content}
            </div>
          ) : null}
        </>
      ) : null}
    </ProcessRow>
  );
}

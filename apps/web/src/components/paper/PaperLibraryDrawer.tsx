import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Download,
  FileText,
  Loader2,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import type { PaperReadStatus, PaperRecord } from "@codefly/protocol";
import { api } from "../../lib/api.js";
import { useAppStore } from "../../lib/store.js";
import { cn } from "../../lib/utils.js";
import { Button, Modal } from "../ui.js";

const STATUS_LABEL: Record<PaperReadStatus, string> = {
  unread: "未读",
  reading: "在读",
  read: "已读",
};

const STATUS_STYLE: Record<PaperReadStatus, string> = {
  unread: "border-border bg-muted/40 text-muted-foreground",
  reading: "border-info/30 bg-info/10 text-info",
  read: "border-primary/30 bg-primary/10 text-primary",
};

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

function downloadText(content: string, filename: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

interface FilterOption {
  value: string;
  label: string;
}

/** Compact styled filter dropdown replacing native selects in the library toolbar. */
function FilterDropdown({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    minWidth: number;
    maxHeight: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updatePosition = (): void => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const minWidth = Math.max(rect.width, 148);
    const left = Math.max(
      8,
      Math.min(rect.left, window.innerWidth - minWidth - 8),
    );
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const available = Math.max(120, openUp ? spaceAbove : spaceBelow);
    setPosition({
      left,
      ...(openUp
        ? { bottom: window.innerHeight - rect.top + 6 }
        : { top: rect.bottom + 6 }),
      minWidth,
      maxHeight: Math.min(288, available),
    });
  };

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    updatePosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    const close = (): void => setOpen(false);
    const onScroll = (event: Event): void => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  const selected = options.find((option) => option.value === value) ?? options[0];

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "inline-flex h-8 max-w-[11rem] items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-[11px] text-foreground transition-colors",
          "hover:border-primary/35 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
          open && "border-primary/45 bg-muted/30",
          className,
        )}
      >
        <span className="min-w-0 truncate">{selected?.label ?? label}</span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open && position !== null
        ? createPortal(
            <div
              ref={menuRef}
              role="listbox"
              aria-label={label}
              className="cf-fade-up fixed z-[60] overflow-hidden rounded-xl border border-border bg-card p-1 shadow-2xl"
              style={{
                left: position.left,
                top: position.top,
                bottom: position.bottom,
                minWidth: position.minWidth,
                maxWidth: "min(18rem, calc(100vw - 16px))",
              }}
            >
              <div
                className="overflow-y-auto"
                style={{ maxHeight: position.maxHeight }}
              >
                {options.map((option) => {
                  const active = option.value === value;
                  return (
                    <button
                      key={option.value === "" ? "__all__" : option.value}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        onChange(option.value);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] transition-colors",
                        active
                          ? "bg-primary/10 text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {option.label}
                      </span>
                      {active ? (
                        <Check className="h-3 w-3 shrink-0 text-primary" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

const STATUS_OPTIONS: FilterOption[] = [
  { value: "", label: "全部状态" },
  { value: "unread", label: "未读" },
  { value: "reading", label: "在读" },
  { value: "read", label: "已读" },
];

export function PaperLibraryDrawer() {
  const open = useAppStore((state) => state.ui.paperLibraryOpen);
  const close = useAppStore((state) => state.closePaperLibrary);
  const papers = useAppStore((state) => state.papers);
  const paperIndex = useAppStore((state) => state.paperIndex);
  const paperTotal = useAppStore((state) => state.paperTotal);
  const paperTags = useAppStore((state) => state.paperTags);
  const paperCollections = useAppStore((state) => state.paperCollections);
  const paperLoading = useAppStore((state) => state.paperLoading);
  const paperUploading = useAppStore((state) => state.paperUploading);
  const paperQuery = useAppStore((state) => state.paperQuery);
  const setPaperQuery = useAppStore((state) => state.setPaperQuery);
  const paperDetailId = useAppStore((state) => state.paperDetailId);
  const openPaperDetail = useAppStore((state) => state.openPaperDetail);
  const closePaperDetail = useAppStore((state) => state.closePaperDetail);
  const updatePaper = useAppStore((state) => state.updatePaper);
  const deletePaper = useAppStore((state) => state.deletePaper);
  const uploadPaper = useAppStore((state) => state.uploadPaper);
  const extractPaper = useAppStore((state) => state.extractPaper);
  const addPaperToContext = useAppStore((state) => state.addPaperToContext);
  const addPaperByRef = useAppStore((state) => state.addPaperByRef);

  const [query, setQuery] = useState(paperQuery.query);
  const [refInput, setRefInput] = useState("");
  const [addingRef, setAddingRef] = useState(false);
  const [fallback, setFallback] = useState<PaperRecord | null>(null);
  const [draft, setDraft] = useState({
    title: "",
    authors: "",
    tags: "",
    status: "unread" as PaperReadStatus,
    notes: "",
    summary: "",
  });
  const [saving, setSaving] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [openingPdf, setOpeningPdf] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery(paperQuery.query);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = useMemo(
    () =>
      papers.find((paper) => paper.id === paperDetailId) ??
      (paperDetailId !== null ? paperIndex[paperDetailId] : undefined) ??
      (fallback?.id === paperDetailId ? fallback : null),
    [papers, paperIndex, paperDetailId, fallback],
  );

  useEffect(() => {
    if (paperDetailId === null) {
      setFallback(null);
      return;
    }
    if (paperIndex[paperDetailId] !== undefined) return;
    let cancelled = false;
    api
      .getPaper(paperDetailId)
      .then(({ paper }) => {
        if (!cancelled) setFallback(paper);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [paperDetailId, paperIndex]);

  useEffect(() => {
    if (selected === null) return;
    setDraft({
      title: selected.title,
      authors: selected.authors.join(", "),
      tags: selected.tags.join(", "),
      status: selected.status,
      notes: selected.notes,
      summary: selected.summary,
    });
    setPendingDelete(false);
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const submitSearch = (): void => {
    setPaperQuery({ query: query.trim() });
  };

  const addByReference = async (): Promise<void> => {
    const value = refInput.trim();
    if (value === "" || addingRef) return;
    setAddingRef(true);
    const paper = await addPaperByRef({ url: value });
    setAddingRef(false);
    if (paper !== null) {
      setRefInput("");
      openPaperDetail(paper.id);
    }
  };

  const saveDraft = async (): Promise<void> => {
    if (selected === null || saving) return;
    setSaving(true);
    const ok = await updatePaper(selected.id, {
      title: draft.title.trim() || selected.title,
      authors: splitList(draft.authors),
      tags: splitList(draft.tags),
      status: draft.status,
      notes: draft.notes,
      summary: draft.summary,
    });
    setSaving(false);
    if (ok) setFallback(null);
  };

  const openPdf = async (paper: PaperRecord): Promise<void> => {
    if (openingPdf) return;
    setOpeningPdf(true);
    try {
      const blob = await api.paperPdf(paper.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      useAppStore
        .getState()
        .notify(
          "error",
          error instanceof Error ? error.message : "无法打开 PDF",
        );
    } finally {
      setOpeningPdf(false);
    }
  };

  const runExtract = async (): Promise<void> => {
    if (selected === null || extracting) return;
    setExtracting(true);
    await extractPaper(selected.id);
    setExtracting(false);
    setFallback(null);
  };

  const exportLibrary = async (
    format: "bibtex" | "markdown",
  ): Promise<void> => {
    try {
      const result = await api.exportPapers({ format });
      downloadText(
        result.content,
        format === "bibtex" ? "papers.bib" : "papers.md",
      );
    } catch (error) {
      useAppStore
        .getState()
        .notify(
          "error",
          error instanceof Error ? error.message : "导出失败",
        );
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="论文库"
      description={`${paperTotal} 篇论文 · 标签、阅读状态、笔记与结构化摘要`}
      className="max-w-6xl"
    >
      <div className="flex min-h-[28rem] flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[12rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/50" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submitSearch();
                }
              }}
              placeholder="搜索标题、作者、摘要、笔记、标签、DOI 或 arXiv ID"
              className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-2 text-xs text-foreground placeholder:text-muted-foreground/45 focus:border-primary/40 focus:outline-none"
            />
          </div>
          <Button size="sm" variant="outline" onClick={submitSearch}>
            搜索
          </Button>
          <FilterDropdown
            label="阅读状态筛选"
            value={paperQuery.status}
            options={STATUS_OPTIONS}
            onChange={(value) =>
              setPaperQuery({ status: value as PaperReadStatus | "" })
            }
          />
          {paperTags.length > 0 ? (
            <FilterDropdown
              label="标签筛选"
              value={paperQuery.tag}
              options={[
                { value: "", label: "全部标签" },
                ...paperTags.map((tag) => ({ value: tag, label: tag })),
              ]}
              onChange={(value) => setPaperQuery({ tag: value })}
            />
          ) : null}
          {paperCollections.length > 0 ? (
            <FilterDropdown
              label="集合筛选"
              value={paperQuery.collection}
              options={[
                { value: "", label: "全部集合" },
                ...paperCollections.map((collection) => ({
                  value: collection,
                  label: collection,
                })),
              ]}
              onChange={(value) => setPaperQuery({ collection: value })}
            />
          ) : null}
          <div className="ml-auto flex items-center gap-1.5">
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void uploadPaper(file);
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={paperUploading}
              onClick={() => fileRef.current?.click()}
            >
              {paperUploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              上传 PDF
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void exportLibrary("bibtex")}
              title="导出 BibTeX"
            >
              <Download className="h-3.5 w-3.5" />
              BibTeX
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void exportLibrary("markdown")}
              title="导出 Markdown 阅读列表"
            >
              <Download className="h-3.5 w-3.5" />
              Markdown
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[14rem] flex-1">
            <Plus className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/50" />
            <input
              value={refInput}
              onChange={(event) => setRefInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void addByReference();
                }
              }}
              placeholder="输入 arXiv ID、DOI 或论文链接（OpenAlex / Semantic Scholar / 出版社），直接加入论文库"
              className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-2 text-xs text-foreground placeholder:text-muted-foreground/45 focus:border-primary/40 focus:outline-none"
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={addingRef || refInput.trim() === ""}
            onClick={() => void addByReference()}
          >
            {addingRef ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            添加论文
          </Button>
        </div>

        <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div className="min-h-0 overflow-y-auto rounded-xl border border-border/70 bg-background/40">
            {paperLoading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载论文库…
              </div>
            ) : papers.length === 0 ? (
              <div className="px-5 py-16 text-center text-xs leading-6 text-muted-foreground/70">
                <BookOpen className="mx-auto mb-2 h-6 w-6 text-muted-foreground/40" />
                没有匹配的论文。
                <br />
                可以让论文助手检索会议/期刊/arXiv，或输入 DOI、上传本地 PDF。
              </div>
            ) : (
              <ul className="divide-y divide-border/50">
                {papers.map((paper) => {
                  const active = paper.id === paperDetailId;
                  return (
                    <li key={paper.id}>
                      <button
                        type="button"
                        onClick={() => openPaperDetail(paper.id)}
                        className={cn(
                          "w-full px-3 py-2.5 text-left transition-colors",
                          active
                            ? "bg-primary/10"
                            : "hover:bg-muted/30",
                        )}
                      >
                        <div className="flex items-start gap-2">
                          <span
                            className={cn(
                              "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px]",
                              active
                                ? "border-primary/30 bg-primary/15 text-primary"
                                : "border-border bg-muted/30 text-muted-foreground/60",
                            )}
                          >
                            <FileText className="h-3 w-3" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-2 text-xs font-medium leading-5 text-foreground">
                              {paper.title}
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground/60">
                              <span className="truncate">
                                {paper.authors.slice(0, 2).join(", ") ||
                                  "unknown"}
                              </span>
                              <span>·</span>
                              <span>
                                {(paper.publishedAt ?? "").slice(0, 4) ||
                                  "n.d."}
                              </span>
                              {paper.venue ? (
                                <>
                                  <span>·</span>
                                  <span className="max-w-[12rem] truncate">
                                    {paper.venue}
                                  </span>
                                </>
                              ) : paper.arxivId ? (
                                <>
                                  <span>·</span>
                                  <span className="font-mono">
                                    {paper.arxivId}
                                  </span>
                                </>
                              ) : paper.doi ? (
                                <>
                                  <span>·</span>
                                  <span className="max-w-[12rem] truncate font-mono">
                                    {paper.doi}
                                  </span>
                                </>
                              ) : null}
                              <span
                                className={cn(
                                  "ml-auto rounded-full border px-1 py-px",
                                  STATUS_STYLE[paper.status],
                                )}
                              >
                                {STATUS_LABEL[paper.status]}
                              </span>
                            </span>
                            {paper.tags.length > 0 ? (
                              <span className="mt-1 flex flex-wrap gap-1">
                                {paper.tags.slice(0, 4).map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded bg-muted/50 px-1 py-px text-[10px] text-muted-foreground/70"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </span>
                            ) : null}
                          </span>
                          {paper.starred ? (
                            <Star className="h-3 w-3 shrink-0 fill-warning text-warning" />
                          ) : null}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="min-h-0 overflow-y-auto rounded-xl border border-border/70 bg-background/40 p-3">
            {selected === null ? (
              <div className="flex h-full min-h-[18rem] flex-col items-center justify-center text-center text-xs leading-6 text-muted-foreground/60">
                <FileText className="mb-2 h-6 w-6 text-muted-foreground/30" />
                选择左侧论文查看详情、笔记与操作
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-start gap-2">
                  <input
                    value={draft.title}
                    onChange={(event) =>
                      setDraft((value) => ({
                        ...value,
                        title: event.target.value,
                      }))
                    }
                    className="min-w-0 flex-1 rounded border border-transparent bg-transparent text-sm font-semibold text-foreground hover:border-border focus:border-primary/40 focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={selected.starred ? "取消星标" : "添加星标"}
                    onClick={() =>
                      void updatePaper(selected.id, {
                        starred: !selected.starred,
                      })
                    }
                    className="rounded p-1 hover:bg-muted/50"
                  >
                    <Star
                      className={cn(
                        "h-4 w-4",
                        selected.starred
                          ? "fill-warning text-warning"
                          : "text-muted-foreground/50",
                      )}
                    />
                  </button>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block text-[10px] text-muted-foreground/60">
                    作者（逗号分隔）
                    <input
                      value={draft.authors}
                      onChange={(event) =>
                        setDraft((value) => ({
                          ...value,
                          authors: event.target.value,
                        }))
                      }
                      className="mt-1 h-8 w-full rounded border border-border bg-background px-2 text-[11px] text-foreground focus:border-primary/40 focus:outline-none"
                    />
                  </label>
                  <label className="block text-[10px] text-muted-foreground/60">
                    标签（逗号分隔）
                    <input
                      value={draft.tags}
                      onChange={(event) =>
                        setDraft((value) => ({
                          ...value,
                          tags: event.target.value,
                        }))
                      }
                      className="mt-1 h-8 w-full rounded border border-border bg-background px-2 text-[11px] text-foreground focus:border-primary/40 focus:outline-none"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(["unread", "reading", "read"] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() =>
                        setDraft((value) => ({ ...value, status }))
                      }
                      className={cn(
                        "rounded-full border px-2 py-1 text-[10px] transition-colors",
                        draft.status === status
                          ? STATUS_STYLE[status]
                          : "border-border bg-transparent text-muted-foreground/60 hover:bg-muted/40",
                      )}
                    >
                      {STATUS_LABEL[status]}
                    </button>
                  ))}
                  {selected.arxivId || selected.doi || selected.absUrl ? (
                    <a
                      href={
                        selected.absUrl ??
                        (selected.arxivId
                          ? `https://arxiv.org/abs/${selected.arxivId}`
                          : `https://doi.org/${selected.doi}`)
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="ml-auto inline-flex items-center gap-1 text-[10px] text-link hover:underline"
                    >
                      {selected.arxivId
                        ? "arXiv"
                        : selected.doi
                          ? "DOI"
                          : "原文"}
                      <ArrowUpRight className="h-3 w-3" />
                    </a>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={openingPdf}
                    onClick={() => void openPdf(selected)}
                  >
                    {openingPdf ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileText className="h-3.5 w-3.5" />
                    )}
                    {openingPdf ? "正在获取 PDF…" : "打开 PDF"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={extracting || selected.textStatus === "pending"}
                    onClick={() => void runExtract()}
                  >
                    {extracting || selected.textStatus === "pending" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <BookOpen className="h-3.5 w-3.5" />
                    )}
                    {selected.textStatus === "ready" ? "重新解析" : "解析文本"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void addPaperToContext(selected.id)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    加入当前上下文
                  </Button>
                  {pendingDelete ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        void deletePaper(selected.id);
                        setPendingDelete(false);
                        closePaperDetail();
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      确认删除
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger/80 hover:text-danger"
                      onClick={() => setPendingDelete(true)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground/60">
                  {selected.venue ? (
                    <span>
                      {selected.venue}
                      {selected.venueType
                        ? `（${
                            selected.venueType === "journal"
                              ? "期刊"
                              : selected.venueType === "conference"
                                ? "会议"
                                : selected.venueType === "preprint"
                                  ? "预印本"
                                  : "其他"
                          }）`
                        : ""}
                    </span>
                  ) : null}
                  {selected.citationCount !== null ? (
                    <span>· 引用 {selected.citationCount}</span>
                  ) : null}
                  {selected.doi ? (
                    <span className="font-mono">· {selected.doi}</span>
                  ) : null}
                  <span>
                    {selected.pageCount !== null
                      ? `${selected.pageCount} 页`
                      : "未解析"}
                  </span>
                  {selected.charCount !== null ? (
                    <span>· {Math.round(selected.charCount / 1000)}k 字符</span>
                  ) : null}
                  {selected.textStatus === "error" ? (
                    <span className="text-danger/80">
                      · 解析失败：{selected.extractionError}
                    </span>
                  ) : null}
                  {selected.fileHash ? <span>· 本地 PDF</span> : null}
                </div>

                <details className="rounded-lg border border-border/60 bg-card/40 p-2">
                  <summary className="cursor-pointer text-[11px] font-medium text-muted-foreground">
                    摘要
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap text-[11px] leading-5 text-muted-foreground/85">
                    {selected.abstract || "（无摘要）"}
                  </p>
                </details>

                <label className="block text-[10px] text-muted-foreground/60">
                  结构化笔记（AI summary）
                  <textarea
                    value={draft.summary}
                    onChange={(event) =>
                      setDraft((value) => ({
                        ...value,
                        summary: event.target.value,
                      }))
                    }
                    rows={5}
                    className="mt-1 w-full resize-y rounded border border-border bg-background px-2 py-1.5 font-mono text-[11px] leading-5 text-foreground focus:border-primary/40 focus:outline-none"
                    placeholder={"## TL;DR\n## 研究问题与动机\n## 核心方法（问题形式化 / 模块与流程 / 关键公式 / 设计差异）\n## 实验与结果（数据 / 基线 / 指标 / 关键数值 / 消融）\n## 局限与边界\n## 结论与启示"}
                  />
                </label>

                <label className="block text-[10px] text-muted-foreground/60">
                  我的笔记
                  <textarea
                    value={draft.notes}
                    onChange={(event) =>
                      setDraft((value) => ({
                        ...value,
                        notes: event.target.value,
                      }))
                    }
                    rows={4}
                    className="mt-1 w-full resize-y rounded border border-border bg-background px-2 py-1.5 font-mono text-[11px] leading-5 text-foreground focus:border-primary/40 focus:outline-none"
                    placeholder="记录自己的理解、疑问和想法"
                  />
                </label>

                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={saving}
                    onClick={() => void saveDraft()}
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    保存修改
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

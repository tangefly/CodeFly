import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  ScheduleAgendaItem,
  ScheduleAgendaModel,
  ScheduleConfidence,
  SchedulePriority,
} from "@codefly/protocol";
import sharp from "sharp";
import { pruneExportedImages } from "./exports.js";
import { formatDateTimeInTimezone } from "./time.js";

export interface RenderAgendaInput {
  agenda: ScheduleAgendaModel;
  outputDir: string;
  /**
   * Rasterization scale. The layout is authored at 820px logical width; the
   * default of 3 renders at roughly 300 DPI on A4, which is print quality.
   */
  scale?: number;
}

export interface RenderAgendaResult {
  agenda: ScheduleAgendaModel;
  buffer: Buffer;
  filePath: string;
  width: number;
  height: number;
  dataUrl: string | null;
}

/** One row per item; a course with several parallel tasks grows by lines. */
const ITEM_HEIGHT = 38;
const PARALLEL_LINE_HEIGHT = 18;

function clockMinutes(clock: string): number {
  const [hour, minute] = clock.split(":");
  return Number(hour) * 60 + Number(minute);
}

/**
 * Groups chronologically sorted items whose time windows overlap. Items are
 * already sorted by start, so a whole group is contiguous: keep extending it
 * while the next item starts before the group's latest end.
 */
export function overlapGroups(
  items: ScheduleAgendaItem[],
): Array<{ first: number; last: number }> {
  const groups: Array<{ first: number; last: number }> = [];
  let first = 0;
  while (first < items.length) {
    let last = first;
    let groupEnd = clockMinutes(items[first]!.end);
    for (let index = first + 1; index < items.length; index += 1) {
      if (clockMinutes(items[index]!.start) >= groupEnd) break;
      last = index;
      groupEnd = Math.max(groupEnd, clockMinutes(items[index]!.end));
    }
    if (last > first) groups.push({ first, last });
    first = last + 1;
  }
  return groups;
}

function rowHeightFor(item: ScheduleAgendaItem): number {
  const parallelCount = item.parallelBlocks?.length ?? 0;
  return parallelCount > 1
    ? ITEM_HEIGHT + (parallelCount - 1) * PARALLEL_LINE_HEIGHT
    : ITEM_HEIGHT;
}

/**
 * Inline images travel to LLM providers, which reject any image whose width
 * or height exceeds 8192 px. A tall agenda at print-quality scale grows past
 * that, so the data URL carries a downscaled copy capped at 4096 px on its
 * long edge — comfortably inside provider limits and cheaper in tokens. The
 * file on disk (and `buffer`) keeps full print quality for export and email.
 */
const INLINE_MAX_EDGE = 4096;

export const PRIORITY_LABEL: Record<SchedulePriority, string> = {
  urgent: "紧急",
  high: "高",
  medium: "中",
  low: "低",
};

export const CONFIDENCE_LABEL: Record<ScheduleConfidence, string> = {
  low: "置信低",
  medium: "置信中",
  high: "置信高",
};

const DEADLINE_PRIORITY_COLOR: Record<SchedulePriority, string> = {
  urgent: "#dc2626",
  high: "#ea580c",
  medium: "#2563eb",
  low: "#94a3b8",
};

/** Max deadline rows drawn in the footer; the rest collapse into a count. */
const MAX_RENDERED_DEADLINES = 8;

function deadlineDaysLabel(daysLeft: number): string {
  if (daysLeft < 0) return `已逾期 ${-daysLeft} 天`;
  if (daysLeft === 0) return "今天";
  if (daysLeft === 1) return "明天";
  return `${daysLeft} 天后`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function charWidth(char: string, fontSize: number): number {
  const code = char.codePointAt(0) ?? 0;
  if (code > 0x2e7f) return fontSize;
  if ("MW@#%&".includes(char)) return fontSize * 0.78;
  if (char === " ") return fontSize * 0.28;
  return fontSize * 0.55;
}

function textWidth(value: string, fontSize: number): number {
  let width = 0;
  for (const char of value) width += charWidth(char, fontSize);
  return width;
}

function truncate(value: string, maxWidth: number, fontSize: number): string {
  if (textWidth(value, fontSize) <= maxWidth) return value;
  let result = "";
  let width = textWidth("…", fontSize);
  for (const char of value) {
    const next = charWidth(char, fontSize);
    if (width + next > maxWidth) break;
    result += char;
    width += next;
  }
  return `${result}…`;
}

function wrap(
  value: string,
  maxWidth: number,
  fontSize: number,
  maxLines: number,
): string[] {
  const lines: string[] = [];
  let current = "";
  let width = 0;
  for (const char of value) {
    const next = charWidth(char, fontSize);
    if (width + next > maxWidth && current !== "") {
      lines.push(current);
      if (lines.length >= maxLines) break;
      current = "";
      width = 0;
    }
    current += char;
    width += next;
  }
  if (lines.length < maxLines && current !== "") lines.push(current);
  if (lines.length === maxLines && textWidth(value, fontSize) > maxWidth * maxLines) {
    lines[maxLines - 1] = truncate(lines[maxLines - 1]!, maxWidth, fontSize);
  }
  return lines;
}

function minutesLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
}

/** Compact "11h40m" form used in the day header, where space is tight. */
function compactMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h${rest}m`;
}

function itemColor(item: ScheduleAgendaItem): string {
  if (item.status === "done") return "#047857";
  if (item.status === "skipped") return "#9ca3af";
  return item.kind === "fixed" ? "#0f766e" : "#1d4ed8";
}

/**
 * Renders the rolling agenda to a portrait PNG: one section per day, with
 * fixed commitments and task blocks in chronological order. This intentionally
 * uses a light printable palette rather than the app's dark theme.
 */
export async function renderAgendaPng(
  input: RenderAgendaInput,
): Promise<RenderAgendaResult> {
  const { agenda } = input;
  const margin = 36;
  const width = 820;
  const scale = Math.min(4, Math.max(1, input.scale ?? 3));
  const contentWidth = width - margin * 2;
  const daysTop = 100;
  const dayHeaderHeight = 34;
  const emptyHeight = 34;
  const dayBottomPadding = 10;
  const dayGap = 14;

  const dayLayouts = agenda.days.map((day) => {
    const groups = overlapGroups(day.items);
    const overlapFlags = day.items.map(() => ({
      grouped: false,
      first: false,
      last: false,
    }));
    for (const group of groups) {
      for (let index = group.first; index <= group.last; index += 1) {
        overlapFlags[index] = {
          grouped: true,
          first: index === group.first,
          last: index === group.last,
        };
      }
    }
    const rows = day.items.map((item, index) => ({
      item,
      height: rowHeightFor(item),
      overlap: overlapFlags[index]!,
    }));
    return {
      day,
      rows,
      height:
        dayHeaderHeight +
        (rows.length === 0
          ? emptyHeight
          : rows.reduce((total, row) => total + row.height, 0)) +
        dayBottomPadding,
    };
  });
  const daysHeight = dayLayouts.reduce(
    (total, layout, index) => total + layout.height + (index === 0 ? 0 : dayGap),
    0,
  );

  const notesLines =
    agenda.notes.trim() === ""
      ? 0
      : wrap(agenda.notes.trim(), contentWidth - 8, 11.5, 5).length;

  // Deadline footer: always rendered, so the image consistently answers
  // "what is due this week" even when the answer is "nothing".
  const deadlines = agenda.deadlines ?? [];
  const shownDeadlines = deadlines.slice(0, MAX_RENDERED_DEADLINES);
  const hiddenDeadlineCount = deadlines.length - shownDeadlines.length;
  const deadlineRowHeight = 22;
  const deadlineHeaderHeight = 30;
  const deadlineCardHeight =
    deadlineHeaderHeight +
    (shownDeadlines.length > 0
      ? shownDeadlines.length * deadlineRowHeight +
        (hiddenDeadlineCount > 0 ? 16 : 0)
      : 22) +
    10;
  const deadlineGap = 20;

  // Warnings use the same card treatment as deadlines, in red.
  const warningHeaderHeight = 30;
  const warningRowHeight = 22;
  const warningCardHeight =
    agenda.warnings.length > 0
      ? warningHeaderHeight + agenda.warnings.length * warningRowHeight + 10
      : 0;

  const footerTop = daysTop + daysHeight + 28;
  const unscheduledHeight =
    agenda.unscheduled.length > 0
      ? 20 + agenda.unscheduled.length * 18 + 8
      : 0;
  const notesHeight = notesLines > 0 ? 20 + notesLines * 18 : 0;
  const footerHeight =
    unscheduledHeight +
    // A card needs breathing room above it, including before the deadline card.
    (warningCardHeight > 0 ? deadlineGap + warningCardHeight : 0) +
    deadlineGap +
    deadlineCardHeight +
    // Notes are rendered last, after the deadline card.
    (notesHeight > 0 ? deadlineGap + notesHeight : 0) +
    44;
  const height = footerTop + footerHeight + margin;

  const parts: string[] = [];
  const push = (value: string): void => {
    parts.push(value);
  };

  push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}" font-family="Noto Sans CJK SC, Noto Sans, sans-serif">`,
  );
  push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);

  push(
    `<text x="${margin}" y="50" font-size="25" font-weight="700" fill="#111827">${escapeXml(
      `${agenda.startDate} ~ ${agenda.endDate}`,
    )}</text>`,
  );
  push(
    `<text x="${margin}" y="74" font-size="12" fill="#6b7280">${escapeXml(
      `生成于 ${formatDateTimeInTimezone(
        agenda.generatedAt,
        agenda.timezone,
      )}`,
    )}</text>`,
  );

  let y = daysTop;
  dayLayouts.forEach((layout) => {
    const { day } = layout;
    const isToday = day.date === agenda.today;
    push(
      `<rect x="${margin}" y="${y}" width="${contentWidth}" height="${layout.height}" rx="10" fill="${
        isToday ? "#f0f7ff" : "#ffffff"
      }" stroke="${isToday ? "#bfdbfe" : "#e2e8f0"}"/>`,
    );
    push(
      `<rect x="${margin}" y="${y}" width="${contentWidth}" height="${dayHeaderHeight}" rx="10" fill="${
        isToday ? "#dbeafe" : "#f1f5f9"
      }"/>`,
    );
    push(
      `<text x="${margin + 14}" y="${y + 22}" font-size="13.5" font-weight="700" fill="#1f2937">${escapeXml(
        `${day.weekday} · ${day.date}`,
      )}</text>`,
    );
    if (isToday) {
      push(
        `<rect x="${margin + 146}" y="${y + 8}" width="38" height="18" rx="9" fill="#2563eb"/>`,
      );
      push(
        `<text x="${margin + 165}" y="${y + 21}" font-size="10" font-weight="600" fill="#ffffff" text-anchor="middle">今天</text>`,
      );
    }
    const freeLabel =
      day.freeMinutes === null
        ? day.items.length > 0
          ? "非工作日"
          : "休息日"
        : `空闲 ${compactMinutes(Math.max(0, day.freeMinutes))}`;
    push(
      `<text x="${margin + contentWidth - 14}" y="${y + 22}" font-size="11" fill="#64748b" text-anchor="end">${escapeXml(
        `计划 ${compactMinutes(day.plannedMinutes)}，${freeLabel}`,
      )}</text>`,
    );

    let rowY = y + dayHeaderHeight;
    if (layout.rows.length === 0) {
      push(
        `<text x="${margin + 14}" y="${rowY + 22}" font-size="11.5" fill="#9ca3af">${escapeXml(
          "无安排",
        )}</text>`,
      );
      rowY += emptyHeight;
    } else {
      layout.rows.forEach((row, index) => {
        const { item, height, overlap } = row;
        const color = itemColor(item);
        if (overlap.grouped) {
          // Soft amber band marks rows that share a time slot.
          push(
            `<rect x="${margin + 1}" y="${rowY}" width="${contentWidth - 2}" height="${height}" fill="#fff7ed"/>`,
          );
        } else if (index % 2 === 1) {
          push(
            `<rect x="${margin + 1}" y="${rowY}" width="${contentWidth - 2}" height="${height}" fill="#fafbfd"/>`,
          );
        }
        push(
          `<rect x="${margin + 1}" y="${rowY + 7}" width="3" height="${height - 14}" rx="1.5" fill="${color}"/>`,
        );
        if (overlap.grouped) {
          // Left bracket with end ticks: keeps the row layout unchanged while
          // showing that these items happen simultaneously.
          const bracketX = margin + 7;
          const top = rowY + (overlap.first ? 6 : 0);
          const bottom = rowY + height - (overlap.last ? 6 : 0);
          push(
            `<line x1="${bracketX}" y1="${top}" x2="${bracketX}" y2="${bottom}" stroke="#f59e0b" stroke-width="2" stroke-linecap="round"/>`,
          );
          if (overlap.first) {
            push(
              `<line x1="${bracketX}" y1="${top}" x2="${bracketX + 4}" y2="${top}" stroke="#f59e0b" stroke-width="2" stroke-linecap="round"/>`,
            );
          }
          if (overlap.last) {
            push(
              `<line x1="${bracketX}" y1="${bottom}" x2="${bracketX + 4}" y2="${bottom}" stroke="#f59e0b" stroke-width="2" stroke-linecap="round"/>`,
            );
          }
        }
        if (item.parallelBlocks !== undefined && item.parallelBlocks.length > 0) {
          // Course on the left, task blocks running inside it on the right.
          // One block per line keeps every block readable; the row grows to
          // fit instead of truncating or dropping the overflow.
          const splitX = margin + Math.round(contentWidth * 0.44);
          push(
            `<line x1="${splitX}" y1="${rowY + 8}" x2="${splitX}" y2="${rowY + height - 8}" stroke="#dbe4ee"/>`,
          );
          push(
            `<text x="${margin + 14}" y="${rowY + 23}" font-size="11.5" fill="${color}">${escapeXml(
              `${item.start}-${item.end}`,
            )}</text>`,
          );
          push(
            `<text x="${margin + 108}" y="${rowY + 23}" font-size="12.5" font-weight="600" fill="#111827">${escapeXml(
              truncate(item.title, splitX - (margin + 108) - 12, 12.5),
            )}</text>`,
          );
          const taskAreaStart = splitX + 14;
          const taskAreaEnd = margin + contentWidth - 14;
          item.parallelBlocks.forEach((block, blockIndex) => {
            const lineY = rowY + 23 + blockIndex * PARALLEL_LINE_HEIGHT;
            const time = `${block.start}-${block.end} `;
            const mark =
              block.status === "done"
                ? "✓ "
                : block.status === "skipped"
                  ? "— "
                  : "";
            const title = `${mark}${block.title}`;
            const timeWidth = textWidth(time, 11.5);
            const maxTitleWidth = Math.max(
              40,
              taskAreaEnd - taskAreaStart - timeWidth,
            );
            push(
              `<text x="${taskAreaStart}" y="${lineY}" font-size="11.5" fill="#1d4ed8">${escapeXml(time)}</text>`,
            );
            push(
              `<text x="${taskAreaStart + timeWidth}" y="${lineY}" font-size="11.5" font-weight="600" fill="${
                block.status === "skipped" ? "#9ca3af" : "#111827"
              }">${escapeXml(truncate(title, maxTitleWidth, 11.5))}</text>`,
            );
          });
        } else {
          push(
            `<text x="${margin + 14}" y="${rowY + 23}" font-size="11.5" fill="${color}">${escapeXml(
              `${item.start}-${item.end}`,
            )}</text>`,
          );
          const titleMax = contentWidth - 110 - 14;
          push(
            `<text x="${margin + 108}" y="${rowY + 23}" font-size="12.5" font-weight="600" fill="${
              item.status === "skipped" ? "#9ca3af" : "#111827"
            }">${escapeXml(
              truncate(
                `${item.status === "done" ? "✓ " : item.status === "skipped" ? "— " : ""}${item.title}`,
                titleMax,
                12.5,
              ),
            )}</text>`,
          );
        }
        if (index < layout.rows.length - 1) {
          push(
            `<line x1="${margin + 14}" y1="${rowY + height}" x2="${margin + contentWidth - 14}" y2="${rowY + height}" stroke="#eef2f7"/>`,
          );
        }
        rowY += height;
      });
    }

    y += layout.height + dayGap;
  });

  // Footer: unscheduled work, warnings and deadlines. Notes come last.
  let footerY = footerTop;
  if (agenda.unscheduled.length > 0) {
    push(
      `<text x="${margin}" y="${footerY}" font-size="13" font-weight="700" fill="#b45309">${escapeXml(
        "未排期任务",
      )}</text>`,
    );
    footerY += 20;
    for (const item of agenda.unscheduled) {
      push(
        `<text x="${margin + 8}" y="${footerY}" font-size="11.5" fill="#6b7280">${escapeXml(
          truncate(
            `• ${item.title} · 剩余 ${minutesLabel(item.remainingMinutes)} · ${item.reason}`,
            contentWidth - 8,
            11.5,
          ),
        )}</text>`,
      );
      footerY += 18;
    }
    footerY += 8;
  }
  if (agenda.warnings.length > 0) {
    footerY += deadlineGap;
    const warningCardTop = footerY;
    push(
      `<rect x="${margin}" y="${warningCardTop}" width="${contentWidth}" height="${warningCardHeight}" rx="10" fill="#fef2f2" stroke="#fecaca"/>`,
    );
    push(
      `<text x="${margin + 16}" y="${warningCardTop + 20}" font-size="13" font-weight="700" fill="#b91c1c">${escapeXml(
        "提醒",
      )}</text>`,
    );
    push(
      `<text x="${margin + contentWidth - 16}" y="${warningCardTop + 20}" font-size="10.5" fill="#b91c1c" text-anchor="end">${escapeXml(
        `${agenda.warnings.length} 条`,
      )}</text>`,
    );
    let warningY = warningCardTop + warningHeaderHeight;
    for (const warning of agenda.warnings) {
      push(
        `<rect x="${margin + 16}" y="${warningY + 6}" width="3" height="12" rx="1.5" fill="#dc2626"/>`,
      );
      push(
        `<text x="${margin + 30}" y="${warningY + 15}" font-size="11.5" fill="#7f1d1d">${escapeXml(
          truncate(warning, contentWidth - 30 - 16, 11.5),
        )}</text>`,
      );
      warningY += warningRowHeight;
    }
    footerY = warningCardTop + warningCardHeight;
  }

  // Deadline card: always present at the bottom so the next few days' due
  // dates are visible in one glance, even when the day list is crowded.
  footerY += deadlineGap;
  const deadlineCardTop = footerY;
  push(
    `<rect x="${margin}" y="${deadlineCardTop}" width="${contentWidth}" height="${deadlineCardHeight}" rx="10" fill="#fffaf2" stroke="#f0d7ac"/>`,
  );
  push(
    `<text x="${margin + 16}" y="${deadlineCardTop + 20}" font-size="13" font-weight="700" fill="#b45309">${escapeXml(
      `近 ${agenda.days.length} 天 DDL`,
    )}</text>`,
  );
  push(
    `<text x="${margin + contentWidth - 16}" y="${deadlineCardTop + 20}" font-size="10.5" fill="#9a6b2f" text-anchor="end">${escapeXml(
      `${agenda.startDate.slice(5)} ~ ${agenda.endDate.slice(5)} · ${deadlines.length} 项`,
    )}</text>`,
  );

  let deadlineY = deadlineCardTop + deadlineHeaderHeight;
  if (shownDeadlines.length === 0) {
    push(
      `<text x="${margin + 16}" y="${deadlineY + 14}" font-size="11" fill="#94a3b8">${escapeXml(
        `近 ${agenda.days.length} 天没有待办 DDL`,
      )}</text>`,
    );
  } else {
    const deadlineDateWidth = 132;
    const titleX = margin + 16 + deadlineDateWidth;
    for (const deadline of shownDeadlines) {
      const dateColor =
        deadline.daysLeft < 0
          ? "#b91c1c"
          : deadline.daysLeft <= 1
            ? "#ea580c"
            : "#64748b";
      const dateLabel = truncate(
        `${deadline.deadline.slice(5)} ${deadline.weekday} · ${deadlineDaysLabel(deadline.daysLeft)}`,
        deadlineDateWidth - 8,
        11,
      );
      push(
        `<text x="${margin + 16}" y="${deadlineY + 15}" font-size="11" fill="${dateColor}">${escapeXml(
          dateLabel,
        )}</text>`,
      );
      push(
        `<rect x="${titleX - 10}" y="${deadlineY + 6}" width="3" height="12" rx="1.5" fill="${
          DEADLINE_PRIORITY_COLOR[deadline.priority]
        }"/>`,
      );
      const remainingLabel =
        deadline.remainingMinutes > 0
          ? `剩余 ${minutesLabel(deadline.remainingMinutes)}`
          : "剩余 0 分钟";
      const remainingWidth = textWidth(remainingLabel, 10.5);
      const titleMax = Math.max(
        80,
        margin + contentWidth - 16 - remainingWidth - 12 - titleX,
      );
      push(
        `<text x="${titleX}" y="${deadlineY + 15}" font-size="12" font-weight="600" fill="#111827">${escapeXml(
          truncate(deadline.title, titleMax, 12),
        )}</text>`,
      );
      push(
        `<text x="${margin + contentWidth - 16}" y="${deadlineY + 15}" font-size="10.5" fill="#6b7280" text-anchor="end">${escapeXml(
          remainingLabel,
        )}</text>`,
      );
      deadlineY += deadlineRowHeight;
    }
    if (hiddenDeadlineCount > 0) {
      push(
        `<text x="${margin + 16}" y="${deadlineY + 12}" font-size="10.5" fill="#9ca3af">${escapeXml(
          `另有 ${hiddenDeadlineCount} 项 DDL 未展示`,
        )}</text>`,
      );
    }
  }

  footerY = deadlineCardTop + deadlineCardHeight;
  if (agenda.notes.trim() !== "") {
    footerY += deadlineGap;
    push(
      `<text x="${margin}" y="${footerY}" font-size="13" font-weight="700" fill="#374151">${escapeXml(
        "备注",
      )}</text>`,
    );
    footerY += 20;
    for (const line of wrap(agenda.notes.trim(), contentWidth - 8, 11.5, 5)) {
      push(
        `<text x="${margin + 8}" y="${footerY}" font-size="11.5" fill="#6b7280">${escapeXml(
          line,
        )}</text>`,
      );
      footerY += 18;
    }
  }

  push(
    `<text x="${margin}" y="${height - 18}" font-size="10" fill="#9ca3af">${escapeXml(
      "CodeFly 日程助手 · 按天议程 · 时间均为本地墙钟时间",
    )}</text>`,
  );
  push("</svg>");

  const svg = parts.join("\n");
  const image = sharp(Buffer.from(svg)).png({ compressionLevel: 9 });
  const { data, info } = await image.toBuffer({ resolveWithObject: true });
  // Keep the file stamp consistent with the timestamp printed on the PNG:
  // both use the user's timezone, never raw UTC.
  const stamp = formatDateTimeInTimezone(
    agenda.generatedAt,
    agenda.timezone,
  ).replace(/\D/g, "");
  const fileName = `week-${agenda.startDate}-${stamp}-${randomUUID().slice(0, 6)}.png`;
  const filePath = path.join(input.outputDir, fileName);
  await writeFile(filePath, data);
  // Every plan render saves a new PNG, so keep the export directory bounded:
  // the newest three are enough to compare recent versions of the plan.
  await pruneExportedImages(input.outputDir);

  const inline =
    Math.max(info.width, info.height) <= INLINE_MAX_EDGE
      ? data
      : await sharp(data)
          .resize({
            width: INLINE_MAX_EDGE,
            height: INLINE_MAX_EDGE,
            fit: "inside",
            withoutEnlargement: true,
          })
          .png({ compressionLevel: 9 })
          .toBuffer();

  return {
    agenda,
    buffer: data,
    filePath,
    width: info.width,
    height: info.height,
    dataUrl:
      inline.byteLength <= 1_500_000
        ? `data:image/png;base64,${inline.toString("base64")}`
        : null,
  };
}

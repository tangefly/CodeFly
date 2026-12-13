import type {
  ScheduleAgendaDay,
  ScheduleAgendaItem,
  ScheduleAgendaModel,
  SchedulePriority,
} from "@codefly/protocol";
import { cn } from "../../lib/utils.js";

const PRIORITY_LABEL: Record<SchedulePriority, string> = {
  urgent: "紧急",
  high: "高",
  medium: "中",
  low: "低",
};

function minutesLabel(minutes: number): string {
  if (minutes <= 0) return "0m";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h${rest}m`;
}

function clockMinutes(clock: string): number {
  const [hour, minute] = clock.split(":");
  return Number(hour) * 60 + Number(minute);
}

function itemTone(item: ScheduleAgendaItem): string {
  if (item.status === "done") return "border-success/70 bg-success/[0.06]";
  if (item.status === "skipped") return "border-border bg-muted/20 opacity-60";
  return item.kind === "fixed"
    ? "border-teal/70 bg-teal/[0.06]"
    : "border-info/70 bg-info/[0.06]";
}

/** Detail shown on hover now that rows only render time + title. */
function itemTooltip(item: ScheduleAgendaItem): string {
  const parts = [item.title];
  if (item.kind === "fixed") {
    const location = item.location.trim();
    if (location !== "") parts.push(location);
    if (item.busy === false) parts.push("可并行");
  } else {
    if (item.priority !== null) {
      parts.push(PRIORITY_LABEL[item.priority] ?? item.priority);
    }
    parts.push(
      item.status === "done"
        ? "已完成"
        : item.status === "skipped"
          ? "已跳过"
          : "待办",
    );
    if (item.actualMinutes !== null && item.actualMinutes > 0) {
      parts.push(`实际 ${item.actualMinutes}m`);
    }
  }
  if (item.note.trim() !== "") parts.push(item.note.trim());
  return parts.join(" · ");
}

function freeLabel(day: ScheduleAgendaDay): string {
  if (day.freeMinutes === null) {
    return day.items.length > 0 ? "非工作日" : "休息日";
  }
  return `空闲 ${minutesLabel(Math.max(0, day.freeMinutes))}`;
}

interface DayBlock {
  items: ScheduleAgendaItem[];
  overlap: boolean;
}

/**
 * Groups adjacent items that share a time slot, mirroring the PNG agenda's
 * orange bracket. Items are already sorted by start, so overlapping items are
 * contiguous.
 */
function dayBlocks(items: ScheduleAgendaItem[]): DayBlock[] {
  const blocks: DayBlock[] = [];
  let index = 0;
  while (index < items.length) {
    let last = index;
    let groupEnd = clockMinutes(items[index]!.end);
    for (let next = index + 1; next < items.length; next += 1) {
      if (clockMinutes(items[next]!.start) >= groupEnd) break;
      last = next;
      groupEnd = Math.max(groupEnd, clockMinutes(items[next]!.end));
    }
    if (last > index) {
      blocks.push({ items: items.slice(index, last + 1), overlap: true });
      index = last + 1;
    } else {
      blocks.push({ items: [items[index]!], overlap: false });
      index += 1;
    }
  }
  return blocks;
}

function statusMark(item: ScheduleAgendaItem): string {
  return item.status === "done" ? "✓ " : item.status === "skipped" ? "— " : "";
}

function ItemRow({
  item,
  compact,
}: {
  item: ScheduleAgendaItem;
  compact: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-r-md border-l-2 px-2 py-1",
        itemTone(item),
      )}
    >
      <span
        className={cn(
          "shrink-0 font-mono text-muted-foreground/80",
          compact ? "w-[4.2rem] text-[9px]" : "w-20 text-[10px]",
          item.status === "skipped" && "line-through",
        )}
      >
        {item.start}-{item.end}
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 truncate font-medium text-foreground/90",
          compact ? "text-[10.5px]" : "text-[11px]",
          item.status === "skipped" && "line-through",
        )}
        title={itemTooltip(item)}
      >
        {statusMark(item)}
        {item.title}
      </span>
    </div>
  );
}

function ParallelRow({
  item,
  compact,
}: {
  item: ScheduleAgendaItem;
  compact: boolean;
}) {
  return (
    <div className="rounded-r-md border-l-2 border-teal/70 bg-teal/[0.05]">
      <div className="flex items-center gap-2 px-2 py-1">
        <span
          className={cn(
            "shrink-0 font-mono text-teal/80",
            compact ? "w-[4.2rem] text-[9px]" : "w-20 text-[10px]",
          )}
        >
          {item.start}-{item.end}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate font-medium text-foreground/90",
            compact ? "text-[10.5px]" : "text-[11px]",
          )}
          title={`${item.title} · 固定 · 可并行`}
        >
          {item.title}
        </span>
      </div>
      <div className="border-t border-teal/20">
        {item.parallelBlocks?.map((block) => (
          <div
            key={block.blockId}
            className="flex items-center gap-2 px-2 py-0.5"
            title={`${block.title} · ${block.start}-${block.end}`}
          >
            <span className="shrink-0 text-[9px] text-info/60">∥</span>
            <span
              className={cn(
                "shrink-0 font-mono text-info/80",
                compact ? "text-[9px]" : "text-[10px]",
                block.status === "skipped" && "line-through",
              )}
            >
              {block.start}-{block.end}
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 truncate font-medium text-foreground/90",
                compact ? "text-[10.5px]" : "text-[11px]",
                block.status === "skipped" && "line-through",
              )}
            >
              {block.status === "done" ? "✓ " : block.status === "skipped" ? "— " : ""}
              {block.title}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function DayCard({
  day,
  today,
  compact,
}: {
  day: ScheduleAgendaDay;
  today: string;
  compact: boolean;
}) {
  const isToday = day.date === today;
  const blocks = dayBlocks(day.items);
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border bg-background/40",
        isToday ? "border-primary/40 ring-1 ring-primary/15" : "border-border/70",
      )}
    >
      <div
        className={cn(
          "flex items-center gap-2 border-b border-border/60 px-2.5",
          compact ? "py-1.5" : "py-2",
          isToday ? "bg-primary/[0.07]" : "bg-muted/25",
        )}
      >
        <span className={cn("font-semibold", compact ? "text-[11px]" : "text-xs")}>
          {day.weekday}
        </span>
        <span className="font-mono text-[9px] text-muted-foreground/70">
          {day.date.slice(5)}
        </span>
        {isToday ? (
          <span className="rounded-full bg-primary/15 px-1.5 py-px text-[8px] font-medium text-primary">
            今天
          </span>
        ) : null}
        <span
          className="ml-auto min-w-0 truncate whitespace-nowrap font-mono text-[9px] text-muted-foreground/70"
          title={`共 ${day.items.length} 项 · 计划 ${minutesLabel(day.plannedMinutes)}`}
        >
          计划 {minutesLabel(day.plannedMinutes)}，{freeLabel(day)}
        </span>
      </div>

      <div className={cn(compact ? "px-1.5 py-1" : "px-2 py-1.5")}>
        {blocks.length === 0 ? (
          <p className="px-1 py-2 text-[10px] text-muted-foreground/50">
            这一天没有安排
          </p>
        ) : (
          <div className={compact ? "space-y-1" : "space-y-1.5"}>
            {blocks.map((block) =>
              block.overlap ? (
                <div
                  key={`group:${block.items[0]!.id}`}
                  className="rounded-r-md border-l-2 border-warning/70 bg-warning/[0.05] py-0.5 pl-1.5"
                >
                  <div className={compact ? "space-y-0.5" : "space-y-1"}>
                    {block.items.map((item) => (
                      <div key={item.id}>
                        {item.parallelBlocks !== undefined &&
                        item.parallelBlocks.length > 0 ? (
                          <ParallelRow item={item} compact={compact} />
                        ) : (
                          <ItemRow item={item} compact={compact} />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : block.items[0]!.parallelBlocks !== undefined &&
                block.items[0]!.parallelBlocks.length > 0 ? (
                <ParallelRow
                  key={block.items[0]!.id}
                  item={block.items[0]!}
                  compact={compact}
                />
              ) : (
                <ItemRow
                  key={block.items[0]!.id}
                  item={block.items[0]!}
                  compact={compact}
                />
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Rolling 7-day agenda: a compact load strip on top, then one card per day
 * with fixed commitments and task blocks in chronological order.
 */
export function ScheduleAgenda({
  agenda,
  compact = false,
}: {
  agenda: ScheduleAgendaModel;
  compact?: boolean;
}) {
  const maxPlanned = Math.max(1, ...agenda.days.map((day) => day.plannedMinutes));
  return (
    <div className={cn(compact ? "space-y-2" : "space-y-3")}>
      <div className={cn("grid grid-cols-7", compact ? "gap-0.5" : "gap-1")}>
        {agenda.days.map((day) => {
          const isToday = day.date === agenda.today;
          const load = Math.round((day.plannedMinutes / maxPlanned) * 100);
          return (
            <div
              key={day.date}
              className={cn(
                "min-w-0 rounded-lg border px-1 py-1 text-center",
                isToday
                  ? "border-primary/40 bg-primary/10"
                  : "border-border/60 bg-background/30",
              )}
              title={`${day.weekday} ${day.date} · ${day.items.length} 项 · ${minutesLabel(day.plannedMinutes)}`}
            >
              <p
                className={cn(
                  "truncate text-[9px] font-medium",
                  isToday ? "text-primary" : "text-muted-foreground/80",
                )}
              >
                {day.weekday}
              </p>
              <p className="font-mono text-[8px] text-muted-foreground/55">
                {day.date.slice(5)}
              </p>
              <div className="mt-0.5 h-0.5 overflow-hidden rounded-full bg-muted/50">
                <div
                  className={cn(
                    "h-full rounded-full",
                    isToday ? "bg-primary/80" : "bg-primary/45",
                  )}
                  style={{ width: `${load}%` }}
                />
              </div>
              <p className="mt-0.5 truncate text-[8px] text-muted-foreground/60">
                {day.plannedMinutes > 0 ? minutesLabel(day.plannedMinutes) : "空闲"}
              </p>
            </div>
          );
        })}
      </div>

      <div
        className={cn(
          compact ? "space-y-1.5" : "grid gap-2 md:grid-cols-2",
        )}
      >
        {agenda.days.map((day) => (
          <DayCard
            key={day.date}
            day={day}
            today={agenda.today}
            compact={compact}
          />
        ))}
      </div>
    </div>
  );
}

import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ScheduleAgendaItem,
  ScheduleBlock,
  ScheduleFixedEvent,
  SchedulePlanSummary,
  SchedulePreferences,
  ScheduleTask,
  ScheduleWindow,
} from "@codefly/protocol";
import { buildScheduleAgenda } from "../src/schedule/agenda.js";
import { MAX_KEPT_EXPORTS, pruneExportedImages } from "../src/schedule/exports.js";
import { overlapGroups, renderAgendaPng } from "../src/schedule/render.js";
import sharp from "sharp";

const preferences: SchedulePreferences = {
  timezone: "Asia/Shanghai",
  workdays: [1, 2, 3, 4, 5],
  workStart: "09:00",
  workEnd: "18:00",
  breaks: [{ label: "午休", start: "12:00", end: "13:00" }],
  maxFocusMinutes: 90,
  minBlockMinutes: 30,
  bufferRatio: 0.15,
  gapMinutes: 0,
  dailyFocusLimitMinutes: 480,
  rules: [],
};

const task: ScheduleTask = {
  id: "task_1",
  title: "写论文初稿：方法部分与实验分析",
  notes: "",
  project: "论文",
  priority: "high",
  status: "in_progress",
  estimatedMinutes: 180,
  remainingMinutes: 120,
  actualMinutes: 60,
  estimateConfidence: "low",
  deadline: "2026-11-30",
  splittable: true,
  minBlockMinutes: 30,
  preferredTimeOfDay: "morning",
  steps: [],
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

const window: ScheduleWindow = {
  startDate: "2026-11-16",
  endDate: "2026-11-22",
  timezone: "Asia/Shanghai",
  blocks: [
    {
      id: "b1",
      taskId: task.id,
      date: "2026-11-16",
      start: "09:00",
      end: "10:30",
      status: "done",
      actualMinutes: 90,
      note: "",
    },
    {
      id: "b2",
      taskId: task.id,
      date: "2026-11-17",
      start: "09:00",
      end: "10:30",
      status: "planned",
      actualMinutes: null,
      note: "",
    },
  ],
  unscheduled: [
    {
      taskId: task.id,
      title: "写论文初稿：方法部分与实验分析",
      remainingMinutes: 30,
      reason: "可用容量不足",
    },
  ],
  warnings: ["「写论文初稿」预计排到 2026-11-17，晚于截止 2026-11-16。"],
  notes: "周五下午留给组会。",
};

const summary: SchedulePlanSummary = {
  rangeStart: window.startDate,
  rangeEnd: window.endDate,
  timezone: window.timezone,
  planId: null,
  totalPlannedMinutes: 180,
  taskCount: 1,
  doneMinutes: 90,
  unscheduled: window.unscheduled,
  warnings: window.warnings,
};

const fixedEvents: ScheduleFixedEvent[] = [
  {
    id: "fixed_meeting",
    title: "线上会议 A",
    kind: "weekly",
    weekday: 1,
    date: null,
    start: "16:00",
    end: "17:30",
    location: "线上",
    note: "",
    busy: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  },
  {
    id: "fixed_seminar",
    title: "讲座",
    kind: "once",
    weekday: null,
    date: "2026-11-18",
    start: "10:00",
    end: "12:00",
    location: "",
    note: "",
    busy: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  },
];

function agendaFor(
  input: {
    window?: ScheduleWindow | null;
    events?: ScheduleFixedEvent[];
    summary?: SchedulePlanSummary;
    tasks?: ScheduleTask[];
  } = {},
) {
  return buildScheduleAgenda({
    window: input.window === undefined ? window : input.window,
    tasks: input.tasks ?? [task],
    fixedEvents: input.events ?? [],
    preferences,
    startDate: "2026-11-16",
    endDate: "2026-11-22",
    today: "2026-11-16",
    nowClock: "08:00",
    summary: input.summary ?? summary,
  });
}

describe("schedule agenda renderer", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-schedule-render-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("builds a chronological day agenda and renders a real PNG", async () => {
    const agenda = agendaFor({ events: fixedEvents });
    expect(agenda.days).toHaveLength(7);
    expect(agenda.days[0]?.date).toBe("2026-11-16");
    expect(agenda.days[0]?.items.map((item) => item.title)).toEqual([
      "写论文初稿：方法部分与实验分析",
      "线上会议 A",
    ]);
    expect(agenda.days[0]?.items[0]).toMatchObject({
      kind: "task",
      status: "done",
      start: "09:00",
      end: "10:30",
    });
    expect(agenda.days[0]?.items[1]).toMatchObject({
      kind: "fixed",
      start: "16:00",
      end: "17:30",
      location: "线上",
    });
    expect(agenda.days[2]?.items[0]).toMatchObject({
      kind: "fixed",
      title: "讲座",
      start: "10:00",
    });
    expect(agenda.days[0]?.freeMinutes).not.toBeNull();

    const result = await renderAgendaPng({ agenda, outputDir: dir });
    // Default raster scale is 3x so the PNG is print-quality (≈300 DPI on A4).
    expect(result.width).toBe(820 * 3);
    expect(result.height).toBeGreaterThan(2000);
    expect(result.dataUrl).toMatch(/^data:image\/png;base64,/);

    const data = await readFile(result.filePath);
    expect([...data.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect((await stat(result.filePath)).size).toBeGreaterThan(5000);
  });

  it("renders a window without any plan or fixed events", async () => {
    const emptySummary: SchedulePlanSummary = {
      rangeStart: "2026-11-16",
      rangeEnd: "2026-11-22",
      timezone: preferences.timezone,
      planId: null,
      totalPlannedMinutes: 0,
      taskCount: 0,
      doneMinutes: 0,
      unscheduled: [],
      warnings: [],
    };
    const agenda = agendaFor({ window: null, summary: emptySummary });
    expect(agenda.days).toHaveLength(7);
    expect(agenda.days.every((day) => day.items.length === 0)).toBe(true);
    const result = await renderAgendaPng({ agenda, outputDir: dir });
    expect(result.buffer.byteLength).toBeGreaterThan(1000);
  });

  it("supports an explicit raster scale", async () => {
    const agenda = agendaFor();
    const result = await renderAgendaPng({ agenda, outputDir: dir, scale: 1 });
    expect(result.width).toBe(820);
    expect(result.height).toBeGreaterThan(700);
  });

  it("marks non-working days with null free time", () => {
    const agenda = agendaFor();
    // 2026-11-21 is Saturday and 2026-11-22 is Sunday.
    expect(agenda.days[5]?.freeMinutes).toBeNull();
    expect(agenda.days[6]?.freeMinutes).toBeNull();
  });

  it("collects unfinished deadlines inside the window, soonest first", () => {
    const urgent: ScheduleTask = {
      ...task,
      id: "task_urgent",
      title: "提交实验报告",
      deadline: "2026-11-17",
      priority: "urgent",
      status: "todo",
    };
    const high: ScheduleTask = {
      ...task,
      id: "task_high",
      title: "写论文初稿",
      deadline: "2026-11-17",
      priority: "high",
      status: "in_progress",
    };
    const done: ScheduleTask = {
      ...task,
      id: "task_done",
      title: "已完成任务",
      deadline: "2026-11-18",
      status: "done",
    };
    const beyondWindow: ScheduleTask = {
      ...task,
      id: "task_later",
      title: "下周任务",
      deadline: "2026-11-25",
    };
    const agenda = agendaFor({
      tasks: [beyondWindow, done, high, urgent, task],
    });
    expect(agenda.deadlines.map((item) => item.taskId)).toEqual([
      "task_urgent",
      "task_high",
    ]);
    expect(agenda.deadlines[0]).toMatchObject({
      title: "提交实验报告",
      deadline: "2026-11-17",
      weekday: "周二",
      priority: "urgent",
      daysLeft: 1,
      remainingMinutes: task.remainingMinutes,
    });
  });

  it("renders the deadline footer even when the window has no DDLs", async () => {
    const agenda = agendaFor();
    expect(agenda.deadlines).toEqual([]);
    const result = await renderAgendaPng({ agenda, outputDir: dir, scale: 1 });
    expect(result.buffer.byteLength).toBeGreaterThan(1000);
  });

  it("renders task blocks inside a non-busy course side by side", async () => {
    const parallelCourse: ScheduleFixedEvent = {
      id: "fixed_class",
      title: "线性代数",
      kind: "weekly",
      weekday: 1,
      date: null,
      start: "09:00",
      end: "11:00",
      location: "3-130",
      note: "",
      busy: false,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    };
    const agenda = agendaFor({ events: [parallelCourse, ...fixedEvents] });
    const monday = agenda.days[0]!;
    // The block b1 (09:00-10:30, done) is absorbed into the course item
    // instead of standing alone, and the course itself stays listed.
    expect(monday.items.map((item) => item.kind)).toEqual(["fixed", "fixed"]);
    const courseItem = monday.items[0]!;
    expect(courseItem).toMatchObject({
      title: "线性代数",
      busy: false,
    });
    expect(courseItem.parallelBlocks).toHaveLength(1);
    expect(courseItem.parallelBlocks?.[0]).toMatchObject({
      blockId: "b1",
      title: task.title,
      start: "09:00",
      end: "10:30",
      status: "done",
    });
    // The course time stays free; only the block inside it (90m) and the
    // busy meeting (16:00-17:30) consume the 480-minute workday.
    expect(monday.plannedMinutes).toBe(90 + 90);
    expect(monday.freeMinutes).toBe(480 - 90 - 90);

    const result = await renderAgendaPng({ agenda, outputDir: dir, scale: 1 });
    expect(result.buffer.byteLength).toBeGreaterThan(1000);
  });

  it("groups only items whose time windows actually overlap", () => {
    const item = (
      id: string,
      start: string,
      end: string,
    ): ScheduleAgendaItem => ({
      id,
      kind: "task",
      title: id,
      start,
      end,
      status: "planned",
      actualMinutes: null,
      priority: null,
      location: "",
      note: "",
      busy: null,
    });
    const items = [
      item("a", "08:00", "09:00"),
      item("b", "08:30", "09:30"),
      // Starts exactly when b ends: adjacent, not overlapping.
      item("c", "09:30", "10:00"),
      item("d", "11:00", "12:00"),
      item("e", "11:20", "13:00"),
      // Starts inside e, so it joins d's group transitively.
      item("f", "12:30", "13:30"),
    ];
    expect(overlapGroups(items)).toEqual([
      { first: 0, last: 1 },
      { first: 3, last: 5 },
    ]);
  });

  it("grows a course row so every parallel task stays readable", async () => {
    const course: ScheduleFixedEvent = {
      id: "fixed_long_course",
      title: "长时段课程",
      kind: "weekly",
      weekday: 1,
      date: null,
      start: "09:00",
      end: "12:00",
      location: "",
      note: "",
      busy: false,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    };
    const blocks: ScheduleBlock[] = ["09:00", "10:00", "11:00"].map(
      (start, index) => ({
        id: `parallel_${index}`,
        taskId: task.id,
        date: "2026-11-16",
        start,
        end: `${String(Number(start.slice(0, 2)) + 1).padStart(2, "0")}:00`,
        status: "planned" as const,
        actualMinutes: null,
        note: "",
      }),
    );
    const threeBlocks: ScheduleWindow = { ...window, blocks };
    const oneBlock: ScheduleWindow = { ...window, blocks: blocks.slice(0, 1) };

    const threeAgenda = agendaFor({ window: threeBlocks, events: [course] });
    expect(threeAgenda.days[0]!.items).toHaveLength(1);
    expect(threeAgenda.days[0]!.items[0]!.parallelBlocks).toHaveLength(3);

    const renderedOne = await renderAgendaPng({
      agenda: agendaFor({ window: oneBlock, events: [course] }),
      outputDir: dir,
      scale: 1,
    });
    const renderedThree = await renderAgendaPng({
      agenda: threeAgenda,
      outputDir: dir,
      scale: 1,
    });
    // Two extra lines of 18px each, instead of truncating or dropping blocks.
    expect(renderedThree.height - renderedOne.height).toBe(2 * 18);
  });

  it("downsizes the inline data URL when the print PNG exceeds provider limits", async () => {
    // A dense day (75 rows) pushes the 3x print raster past the 8192 px cap
    // that LLM providers enforce on inline images.
    const tallWindow: ScheduleWindow = {
      ...window,
      blocks: Array.from({ length: 75 }, (_, index) => ({
        id: `tall_${index}`,
        taskId: task.id,
        date: "2026-11-16",
        start: "09:00",
        end: "09:30",
        status: "planned",
        actualMinutes: null,
        note: "",
      })),
    };
    const agenda = agendaFor({ window: tallWindow });
    const result = await renderAgendaPng({ agenda, outputDir: dir });
    expect(result.height).toBeGreaterThan(8192);
    // The inline copy stays small enough for providers to accept.
    expect(result.dataUrl).not.toBeNull();
    const base64 = result.dataUrl!.slice("data:image/png;base64,".length);
    const decoded = await sharp(Buffer.from(base64, "base64")).metadata();
    expect(Math.max(decoded.width ?? 0, decoded.height ?? 0)).toBeLessThanOrEqual(
      4096,
    );
  });

  it("keeps only the newest exported images", async () => {
    const names = Array.from(
      { length: 6 },
      (_, index) =>
        `week-2026-11-${String(16 + index).padStart(2, "0")}-2026010100000${index}-abcde${index}.png`,
    );
    for (const [index, name] of names.entries()) {
      const file = path.join(dir, name);
      await writeFile(file, "png");
      const time = new Date(Date.UTC(2026, 0, 1, 0, 0, index));
      await utimes(file, time, time);
    }
    // Files this feature did not generate must survive cleanup.
    await writeFile(path.join(dir, "notes.txt"), "keep");

    await pruneExportedImages(dir, MAX_KEPT_EXPORTS);

    const remaining = (await readdir(dir)).sort();
    expect(remaining).toEqual([...names.slice(-MAX_KEPT_EXPORTS), "notes.txt"].sort());
  });

  it("prunes older exports when a new PNG is rendered", async () => {
    const stale = ["week-2026-11-01-20260101000000-aaaaaa.png", "week-2026-11-02-20260101000001-bbbbbb.png", "week-2026-11-03-20260101000002-cccccc.png"];
    for (const [index, name] of stale.entries()) {
      const file = path.join(dir, name);
      await writeFile(file, "old");
      const time = new Date(Date.UTC(2026, 0, 1, 0, 0, index));
      await utimes(file, time, time);
    }

    const result = await renderAgendaPng({ agenda: agendaFor(), outputDir: dir, scale: 1 });

    const remaining = (await readdir(dir)).filter((name) => name.endsWith(".png")).sort();
    expect(remaining).toHaveLength(MAX_KEPT_EXPORTS);
    expect(remaining).toContain(path.basename(result.filePath));
    // The two newest stale images survive, the oldest is deleted.
    expect(remaining).toContain(stale[2]);
    expect(remaining).toContain(stale[1]);
    expect(remaining).not.toContain(stale[0]);
  });
});

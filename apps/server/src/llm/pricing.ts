import chineseDays from "chinese-days";
import type {
  ChatUsage,
  MessageCost,
  ModelPricing,
  ModelPricingSchedule,
} from "@codefly/protocol";

const SHANGHAI = "Asia/Shanghai";

const shanghaiFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: SHANGHAI,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  weekday: "short",
});

const WEEKDAY_INDEX: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

interface ShanghaiClock {
  /** YYYY-MM-DD in Beijing time. */
  date: string;
  /** 1 = Monday … 7 = Sunday. */
  weekday: number;
  /** Minutes since midnight. */
  minutes: number;
}

function shanghaiClock(at: Date): ShanghaiClock | null {
  const parts = shanghaiFormatter.formatToParts(at);
  const value = (type: string): string =>
    parts.find((part) => part.type === type)?.value ?? "";
  const year = value("year");
  const month = value("month");
  const day = value("day");
  const hourText = value("hour");
  const minuteText = value("minute");
  const weekday = WEEKDAY_INDEX[value("weekday")] ?? 0;
  if (
    year === "" ||
    month === "" ||
    day === "" ||
    hourText === "" ||
    minuteText === "" ||
    weekday === 0
  ) {
    return null;
  }
  return {
    date: `${year}-${month}-${day}`,
    weekday,
    minutes: Number(hourText) * 60 + Number(minuteText),
  };
}

/**
 * Whether a pricing schedule's peak window applies. DeepSeek's peak hours
 * are Beijing time Monday–Friday 9:00–12:00 and 14:00–18:00, excluding
 * Chinese statutory holidays; everything else is off-peak.
 */
export function isPeakTime(
  at: Date,
  schedule: ModelPricingSchedule,
): boolean {
  if (schedule !== "deepseek-cn") return true;
  const clock = shanghaiClock(at);
  if (clock === null) return true;
  // Weekends stay off-peak even when a make-up workday falls on them.
  if (clock.weekday < 1 || clock.weekday > 5) return false;
  // `isWorkday` is also false on statutory holidays for weekdays.
  if (!chineseDays.isWorkday(clock.date)) return false;
  return (
    (clock.minutes >= 9 * 60 && clock.minutes < 12 * 60) ||
    (clock.minutes >= 14 * 60 && clock.minutes < 18 * 60)
  );
}

function discountMultiplier(pricing: ModelPricing, at: Date): number {
  const multiplier = pricing.offPeakMultiplier;
  if (multiplier === undefined || multiplier >= 1) return 1;
  if (pricing.schedule === undefined) return 1;
  return isPeakTime(at, pricing.schedule) ? 1 : multiplier;
}

/**
 * Cost of one model request from provider-reported usage. Cached prompt
 * tokens use `cachedInputPerMillion` when present, and reasoning tokens are
 * already part of `completionTokens`. Returns null when nothing is priced or
 * no usage was reported.
 */
export function computeMessageCost(
  pricing: ModelPricing | null,
  usage: ChatUsage | undefined,
  at: Date,
): MessageCost | null {
  if (pricing === null || usage === undefined) return null;

  const promptTokens = usage.promptTokens;
  const completionTokens =
    usage.completionTokens ??
    (usage.totalTokens !== undefined && promptTokens !== undefined
      ? Math.max(0, usage.totalTokens - promptTokens)
      : undefined);
  if (promptTokens === undefined && completionTokens === undefined) {
    return null;
  }

  const input = Math.max(0, promptTokens ?? 0);
  const output = Math.max(0, completionTokens ?? 0);
  const cached = Math.min(Math.max(0, usage.cachedTokens ?? 0), input);
  const cachedPrice = pricing.cachedInputPerMillion ?? pricing.inputPerMillion;
  const baseCost =
    ((input - cached) * pricing.inputPerMillion +
      cached * cachedPrice +
      output * pricing.outputPerMillion) /
    1_000_000;
  const amount = baseCost * discountMultiplier(pricing, at);
  if (!Number.isFinite(amount) || amount < 0) return null;

  return {
    amount: Math.round(amount * 1e8) / 1e8,
    currency: pricing.currency,
  };
}

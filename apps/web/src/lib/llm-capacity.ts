const CAPACITY_PATTERN = /^(\d+(?:\.\d+)?)([km])?$/i;
const CAPACITY_SCALE = { k: 1_000, m: 1_000_000 } as const;

/**
 * Parse a token capacity, using decimal K/M suffixes. Blank input uses the
 * supplied default; invalid input returns NaN for the form's validation.
 */
export function parseCapacity(text: string, defaultValue: number): number {
  const trimmed = text.trim();
  if (trimmed === "") return defaultValue;

  const match = CAPACITY_PATTERN.exec(trimmed);
  if (match === null) return Number.NaN;

  const suffix = match[2]?.toLowerCase();
  const scale =
    suffix === "k" ? CAPACITY_SCALE.k : suffix === "m" ? CAPACITY_SCALE.m : 1;
  const scaled = Number(match[1]) * scale;
  const rounded = Math.round(scaled);
  const value = Math.abs(scaled - rounded) < 1e-6 ? rounded : scaled;
  return Number.isSafeInteger(value) && value > 0 ? value : Number.NaN;
}

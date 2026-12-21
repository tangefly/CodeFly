import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FONT_SIZES,
  FONT_SIZE_STORAGE_KEY,
  clampFontSize,
  normalizeFontSizes,
  parseFontSizeInput,
  readStoredFontSizes,
  useFontSizeStore,
} from "./font-size.js";

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  useFontSizeStore.setState({ sizes: { ...DEFAULT_FONT_SIZES } });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("font size preferences", () => {
  it("clamps and rounds values within each role's range", () => {
    expect(clampFontSize("code", 9)).toBe(10);
    expect(clampFontSize("code", 17)).toBe(16);
    expect(clampFontSize("code", 11.6)).toBe(12);
    expect(clampFontSize("conversation", 99)).toBe(22);
    expect(clampFontSize("ui", 4)).toBe(10);
  });

  it("parses manual input and falls back for empty or invalid values", () => {
    expect(parseFontSizeInput("code", "12", 11)).toBe(12);
    expect(parseFontSizeInput("code", "99", 11)).toBe(16);
    expect(parseFontSizeInput("code", "12.6", 11)).toBe(13);
    expect(parseFontSizeInput("code", "", 11)).toBe(11);
    expect(parseFontSizeInput("code", "not a number", 11)).toBe(11);
  });

  it("normalizes missing and invalid stored values", () => {
    expect(
      normalizeFontSizes({ code: 12.4, conversation: 99, ui: "large" }),
    ).toEqual({ code: 12, conversation: 22, ui: 13 });
    expect(normalizeFontSizes(null)).toEqual(DEFAULT_FONT_SIZES);
  });

  it("persists clamped values and reads them back", () => {
    useFontSizeStore.getState().setFontSize("code", 99);

    expect(storage.get(FONT_SIZE_STORAGE_KEY)).toBe(
      JSON.stringify({ code: 16, conversation: 14, ui: 13 }),
    );
    expect(readStoredFontSizes()).toEqual({ code: 16, conversation: 14, ui: 13 });
  });

  it("falls back to defaults for invalid JSON", () => {
    storage.set(FONT_SIZE_STORAGE_KEY, "not json");
    expect(readStoredFontSizes()).toEqual(DEFAULT_FONT_SIZES);
  });
});

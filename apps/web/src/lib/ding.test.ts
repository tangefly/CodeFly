import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(active = false) {
  const audio = {
    preload: "",
    muted: false,
    currentTime: 1,
    pause: vi.fn(),
    play: vi.fn().mockResolvedValue(undefined),
  };
  const AudioMock = vi.fn(function (_url: string) {
    return audio;
  });
  const listeners = new Map<string, () => void>();

  vi.stubGlobal("Audio", AudioMock);
  vi.stubGlobal("document", {
    visibilityState: active ? "visible" : "hidden",
    hasFocus: () => active,
  });
  vi.stubGlobal("window", {
    addEventListener: vi.fn((name: string, listener: () => void) => {
      listeners.set(name, listener);
    }),
    removeEventListener: vi.fn((name: string) => {
      listeners.delete(name);
    }),
  });

  return { audio, AudioMock, listeners };
}

describe("dingWhenAway", () => {
  it("plays the ZCode sound when the page is inactive", async () => {
    const { audio, AudioMock } = setup();
    const { dingWhenAway } = await import("./ding.js");

    dingWhenAway();

    expect(AudioMock).toHaveBeenCalledWith(
      expect.stringContaining("task-notification-pop"),
    );
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(audio.currentTime).toBe(0);
  });

  it("stays silent while the page is active", async () => {
    const { audio, AudioMock } = setup(true);
    const { dingWhenAway } = await import("./ding.js");

    dingWhenAway();

    expect(AudioMock).not.toHaveBeenCalled();
    expect(audio.play).not.toHaveBeenCalled();
  });

  it("unlocks playback with a muted first user interaction", async () => {
    const { audio, listeners } = setup();
    const { initDing } = await import("./ding.js");

    initDing();
    const unlock = listeners.get("pointerdown");
    expect(unlock).toBeDefined();
    await unlock?.();

    expect(audio.muted).toBe(false);
    expect(audio.pause).toHaveBeenCalled();
    expect(listeners.has("pointerdown")).toBe(false);
  });
});

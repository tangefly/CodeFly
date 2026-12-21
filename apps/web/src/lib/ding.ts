import taskNotificationPopUrl from "../assets/notification-sounds/task-notification-pop.mp3";

/**
 * Attention chime for finished runs: plays ZCode's notification sound when a
 * run stops (completes, fails, or waits for the user) while the user is away
 * from CodeFly — the tab is hidden or the window lost focus. Stays silent
 * whenever the page is visible and focused.
 */

let taskNotificationAudio: HTMLAudioElement | null = null;
let unlockListenersAttached = false;
let unlocking = false;
let initialized = false;

function pageActive(): boolean {
  return (
    typeof document !== "undefined" &&
    document.visibilityState === "visible" &&
    document.hasFocus()
  );
}

function getTaskNotificationAudio(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  if (taskNotificationAudio === null) {
    taskNotificationAudio = new Audio(taskNotificationPopUrl);
    taskNotificationAudio.preload = "auto";
  }
  return taskNotificationAudio;
}

function removeUnlockListeners(): void {
  if (!unlockListenersAttached || typeof window === "undefined") return;
  window.removeEventListener("pointerdown", unlockTaskNotificationAudio);
  window.removeEventListener("keydown", unlockTaskNotificationAudio);
  unlockListenersAttached = false;
}

function addUnlockListeners(): void {
  if (unlockListenersAttached || typeof window === "undefined") return;
  window.addEventListener("pointerdown", unlockTaskNotificationAudio);
  window.addEventListener("keydown", unlockTaskNotificationAudio);
  unlockListenersAttached = true;
}

/** Unlock audible playback after the user's first interaction with the page. */
async function unlockTaskNotificationAudio(): Promise<void> {
  if (unlocking) return;
  const audio = getTaskNotificationAudio();
  if (!audio) return;

  unlocking = true;
  audio.muted = true;
  try {
    audio.currentTime = 0;
    await audio.play();
    audio.pause();
    audio.currentTime = 0;
    audio.muted = false;
    removeUnlockListeners();
  } catch {
    // Keep the listeners so a later user gesture can retry.
    audio.muted = false;
  } finally {
    unlocking = false;
  }
}

/** Preload the sound and unlock it on the first user interaction. */
export function initDing(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  getTaskNotificationAudio();
  addUnlockListeners();
}

/** Plays the notification sound, but only when the user is away from CodeFly. */
export function dingWhenAway(): void {
  try {
    if (pageActive()) return;
    const audio = getTaskNotificationAudio();
    if (!audio) return;

    audio.pause();
    audio.currentTime = 0;
    audio.muted = false;
    void Promise.resolve(audio.play())
      .then(() => removeUnlockListeners())
      .catch(() => addUnlockListeners());
  } catch {
    addUnlockListeners();
  }
}

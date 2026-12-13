/**
 * Document Picture-in-Picture helper: opens a same-origin window and gives it
 * the app's compiled styles and current theme. The returned window can host a
 * React portal, so the floating paper translator keeps its state and stream
 * while detached from the tab.
 */

const STYLE_SELECTOR = 'link[rel="stylesheet"], style';

function copyStyles(target: Document): void {
  for (const node of Array.from(document.querySelectorAll(STYLE_SELECTOR))) {
    if (node instanceof HTMLLinkElement) {
      const link = target.createElement("link");
      link.rel = "stylesheet";
      // The PiP document has its own base URL, so use the resolved href.
      link.href = node.href;
      link.crossOrigin = node.crossOrigin;
      link.integrity = node.integrity;
      target.head.appendChild(link);
    } else if (node instanceof HTMLStyleElement) {
      target.head.appendChild(node.cloneNode(true));
    }
  }
}

function syncRootAppearance(target: Document): void {
  const source = document.documentElement;
  const root = target.documentElement;
  root.className = source.className;
  root.lang = source.lang;
  root.dir = source.dir;
  root.style.colorScheme = source.style.colorScheme;
  // Inline fallback so a dark-mode PiP window never flashes white while the
  // cloned stylesheet is still loading.
  const background = getComputedStyle(source)
    .getPropertyValue("--background")
    .trim();
  if (background !== "") root.style.background = background;
}

export function supportsDocumentPip(): boolean {
  return (
    typeof window !== "undefined" &&
    window.documentPictureInPicture !== undefined
  );
}

export interface PipSession {
  window: Window;
  /** Stops the theme observer; safe to call more than once. */
  dispose(): void;
}

/** Opens an always-on-top window and mirrors the app's styles and theme. */
export async function openDocumentPip(options?: {
  width?: number;
  height?: number;
  title?: string;
}): Promise<PipSession> {
  const pip = window.documentPictureInPicture;
  if (!pip) {
    throw new Error("当前浏览器不支持画中画小窗，请使用 Chrome 或 Edge。");
  }

  const win = await pip.requestWindow({
    width: options?.width ?? 420,
    height: options?.height ?? 580,
    // Hides Chrome's "return to tab" button; the window stays cleaner and the
    // translator's own collapse button closes it.
    disallowReturnToOpener: true,
  });

  copyStyles(win.document);
  syncRootAppearance(win.document);
  win.document.body.style.margin = "0";
  win.document.body.className = "bg-background text-foreground";
  if (options?.title) win.document.title = options.title;

  // The window shares the main window's document lifetime, but it does not
  // inherit class changes: keep following light/dark toggles.
  const observer = new MutationObserver(() => syncRootAppearance(win.document));
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style"],
  });

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
  };
  win.addEventListener("pagehide", dispose, { once: true });

  return { window: win, dispose };
}

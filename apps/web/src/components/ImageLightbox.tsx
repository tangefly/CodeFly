import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

/** Full-viewport preview of an image attached to a message. */
export function ImageLightbox({
  src,
  alt,
  onClose,
}: {
  src: string;
  alt: string;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "Tab") {
        // The close button is the only focusable control in the lightbox.
        event.preventDefault();
        closeRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      restoreRef.current?.focus();
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center p-10"
      role="dialog"
      aria-modal="true"
      aria-label="原图预览"
    >
      <div
        className="absolute inset-0 bg-black/80 backdrop-blur-[2px]"
        aria-hidden="true"
        onClick={onClose}
      />
      <img
        src={src}
        alt={alt}
        className="relative max-h-full max-w-full rounded-xl object-contain shadow-2xl"
      />
      <button
        ref={closeRef}
        type="button"
        aria-label="关闭原图预览"
        title="关闭"
        onClick={onClose}
        className="absolute right-5 top-5 z-10 grid h-9 w-9 place-items-center rounded-full border border-white/20 bg-black/50 text-white transition-colors hover:bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        <X className="h-4 w-4" />
      </button>
    </div>,
    document.body,
  );
}

import { X } from "lucide-react";
import type { ComposerImage } from "../lib/composer-images.js";

/** Draft image thumbnails above the composer textarea. */
export function ComposerImageRail({
  images,
  onRemove,
}: {
  images: ComposerImage[];
  onRemove: (id: string) => void;
}) {
  if (images.length === 0) return null;

  return (
    <div
      className="flex gap-2 overflow-x-auto px-3 pt-2"
      data-composer-attachments
      aria-label="待发送图片"
    >
      {images.map((image) => (
        <div
          key={image.id}
          data-composer-card
          className="group relative h-16 w-16 shrink-0"
        >
          <img
            src={image.dataUrl}
            alt={image.name}
            title={image.name}
            className="h-16 w-16 rounded-lg border border-border object-cover"
          />
          <button
            type="button"
            aria-label={`移除图片 ${image.name}`}
            title="移除图片"
            onClick={() => onRemove(image.id)}
            className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors hover:text-foreground"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ))}
    </div>
  );
}

import type { ChatImage } from "@codefly/protocol";

/** Read-only images attached to a sent user message. */
export function ImageGallery({ images }: { images: readonly ChatImage[] }) {
  if (images.length === 0) return null;

  return (
    <div className="flex max-w-full flex-wrap gap-2">
      {images.map((image, index) => (
        <img
          key={`${image.name ?? "image"}-${index}`}
          src={image.dataUrl}
          alt={image.name || `图片 ${index + 1}`}
          className="max-h-60 max-w-full rounded-xl border border-border/60 object-contain sm:max-w-60"
        />
      ))}
    </div>
  );
}

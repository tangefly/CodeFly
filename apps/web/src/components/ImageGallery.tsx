import { useCallback, useState } from "react";
import type { ChatImage } from "@codefly/protocol";
import { ImageLightbox } from "./ImageLightbox.js";

type SelectedImage = { image: ChatImage; index: number };

/** Read-only images attached to a sent user message. */
export function ImageGallery({ images }: { images: readonly ChatImage[] }) {
  const [selected, setSelected] = useState<SelectedImage | null>(null);
  const closePreview = useCallback(() => setSelected(null), []);

  if (images.length === 0) return null;

  return (
    <>
      <div className="flex max-w-full flex-wrap gap-2">
        {images.map((image, index) => {
          const alt = image.name || `图片 ${index + 1}`;
          return (
            <button
              key={`${image.name ?? "image"}-${index}`}
              type="button"
              aria-label={`查看原图 ${alt}`}
              title="查看原图"
              onClick={() => setSelected({ image, index })}
              className="inline-flex max-w-full cursor-zoom-in rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <img
                src={image.dataUrl}
                alt={alt}
                className="block max-h-60 max-w-full rounded-xl border border-border/60 object-contain sm:max-w-60"
              />
            </button>
          );
        })}
      </div>
      {selected ? (
        <ImageLightbox
          src={selected.image.dataUrl}
          alt={selected.image.name || `图片 ${selected.index + 1}`}
          onClose={closePreview}
        />
      ) : null}
    </>
  );
}

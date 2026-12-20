import { useCallback, useRef, useState } from "react";
import type { ClipboardEvent as ReactClipboardEvent } from "react";
import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGE_MAX_COUNT,
  CHAT_IMAGE_MIME_TYPES,
  type ChatImage,
  type ChatImageMimeType,
} from "@codefly/protocol";
import { uid } from "./utils.js";

export interface ComposerImage extends ChatImage {
  id: string;
  name: string;
  mimeType: ChatImageMimeType;
  bytes: number;
}

const MIME_TYPES = new Set<string>(CHAT_IMAGE_MIME_TYPES);
const EXTENSION_MIME_TYPES: Record<string, ChatImageMimeType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};
const MAX_TOTAL_BYTES = CHAT_IMAGE_MAX_BYTES * CHAT_IMAGE_MAX_COUNT;

function mimeTypeFor(file: File): ChatImageMimeType | null {
  const declared = file.type.toLowerCase();
  if (declared === "image/jpg") return "image/jpeg";
  if (MIME_TYPES.has(declared)) return declared as ChatImageMimeType;
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_MIME_TYPES[extension] ?? null;
}

function displayName(file: File, mimeType: ChatImageMimeType, index: number): string {
  const original = file.name.trim();
  const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.split("/")[1];
  if (original === "") return `image-${index + 1}.${extension}`;
  if (/\.[A-Za-z0-9]+$/.test(original)) return original;
  return `${original}.${extension}`;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Image read did not return a data URL"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Image read failed"));
    reader.readAsDataURL(file);
  });
}

/** Read image files from either clipboard items or the files fallback list. */
export function clipboardImageFiles(data: DataTransfer | null): File[] {
  if (data === null) return [];
  const files: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file !== null && mimeTypeFor(file) !== null) files.push(file);
  }
  if (files.length === 0) {
    for (const file of Array.from(data.files ?? [])) {
      if (mimeTypeFor(file) !== null) files.push(file);
    }
  }
  return files;
}

/**
 * Preserve native text paste for mixed clipboard content. A file-only paste
 * is consumed here so the browser does not insert a filename or placeholder.
 */
export function handleComposerPaste(
  event: ReactClipboardEvent<HTMLElement>,
  addFiles: (files: readonly File[]) => void | Promise<void>,
): void {
  const data = event.clipboardData;
  if (data === null) return;
  const files = clipboardImageFiles(data);
  if (files.length === 0) return;
  if (data.getData("text/plain") === "") event.preventDefault();
  void addFiles(files);
}

/** Owns the temporary, bounded image draft shared by all composer variants. */
export function useComposerImages(
  onError: (message: string) => void,
): {
  images: ComposerImage[];
  pending: number;
  isPending: () => boolean;
  addFiles: (files: readonly File[]) => Promise<void>;
  remove: (id: string) => void;
  clear: () => void;
  imageInputs: () => ChatImage[];
} {
  const [images, setImages] = useState<ComposerImage[]>([]);
  const [pending, setPending] = useState(0);
  const imagesRef = useRef<ComposerImage[]>([]);
  const pendingRef = useRef(0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const commit = useCallback((next: ComposerImage[]): void => {
    imagesRef.current = next;
    setImages(next);
  }, []);

  const addFiles = useCallback(
    (files: readonly File[]): Promise<void> => {
      if (files.length === 0) return Promise.resolve();
      pendingRef.current += 1;
      setPending(pendingRef.current);
      return (async () => {
        const current = imagesRef.current;
        if (current.length + files.length > CHAT_IMAGE_MAX_COUNT) {
          onErrorRef.current(`每次最多添加 ${CHAT_IMAGE_MAX_COUNT} 张图片`);
          return;
        }
        if (files.some((file) => file.size === 0 || file.size > CHAT_IMAGE_MAX_BYTES)) {
          onErrorRef.current("单张图片不能超过 2 MiB");
          return;
        }
        const totalBytes =
          current.reduce((total, image) => total + image.bytes, 0) +
          files.reduce((total, file) => total + file.size, 0);
        if (totalBytes > MAX_TOTAL_BYTES) {
          onErrorRef.current("图片总大小不能超过 8 MiB");
          return;
        }
        if (files.some((file) => mimeTypeFor(file) === null)) {
          onErrorRef.current("仅支持 PNG、JPEG、WebP 和 GIF 图片");
          return;
        }

        try {
          const additions = await Promise.all(
            files.map(async (file, index): Promise<ComposerImage> => {
              const mimeType = mimeTypeFor(file);
              if (mimeType === null) throw new Error("Unsupported image type");
              const normalized =
                file.type.toLowerCase() === mimeType
                  ? file
                  : new File([file], file.name, { type: mimeType });
              const dataUrl = await readAsDataUrl(normalized);
              return {
                id: uid(),
                name: displayName(file, mimeType, index),
                mimeType,
                dataUrl,
                bytes: file.size,
              };
            }),
          );
          const latest = imagesRef.current;
          const latestBytes = latest.reduce(
            (total, image) => total + image.bytes,
            0,
          );
          const addedBytes = additions.reduce(
            (total, image) => total + image.bytes,
            0,
          );
          if (latest.length + additions.length > CHAT_IMAGE_MAX_COUNT) {
            onErrorRef.current(`每次最多添加 ${CHAT_IMAGE_MAX_COUNT} 张图片`);
            return;
          }
          if (latestBytes + addedBytes > MAX_TOTAL_BYTES) {
            onErrorRef.current("图片总大小不能超过 8 MiB");
            return;
          }
          commit([...latest, ...additions]);
        } catch {
          onErrorRef.current("图片读取失败，请重试");
        }
      })().finally(() => {
        pendingRef.current -= 1;
        setPending(pendingRef.current);
      });
    },
    [commit],
  );

  const isPending = useCallback((): boolean => pendingRef.current > 0, []);

  const remove = useCallback(
    (id: string): void => {
      commit(imagesRef.current.filter((image) => image.id !== id));
    },
    [commit],
  );

  const clear = useCallback((): void => {
    commit([]);
  }, [commit]);

  const imageInputs = useCallback((): ChatImage[] => {
    return imagesRef.current.map((image) => ({
      name: image.name,
      mimeType: image.mimeType,
      dataUrl: image.dataUrl,
    }));
  }, []);

  return { images, pending, isPending, addFiles, remove, clear, imageInputs };
}

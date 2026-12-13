import { readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";

/** How many rendered agenda PNGs to keep under data/schedule/exports. */
export const MAX_KEPT_EXPORTS = 3;

/** Only files this feature generated are eligible for cleanup. */
const EXPORT_FILE = /^week-.+\.png$/;

/**
 * Keeps only the newest `keep` rendered agenda images in `outputDir` and
 * deletes the rest. Rendering overwrites nothing (each run gets a unique
 * name), so without this the export directory grows one large PNG per render.
 *
 * Housekeeping never fails a render or a store load: a missing directory or
 * an unreadable/unlinkable file is ignored.
 */
export async function pruneExportedImages(
  outputDir: string,
  keep = MAX_KEPT_EXPORTS,
): Promise<void> {
  let names: string[];
  try {
    const entries = await readdir(outputDir, { withFileTypes: true });
    names = entries
      .filter((entry) => entry.isFile() && EXPORT_FILE.test(entry.name))
      .map((entry) => entry.name);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      console.error("[schedule] cannot list exported images", error);
    }
    return;
  }

  const files = (
    await Promise.all(
      names.map(async (name) => {
        const filePath = path.join(outputDir, name);
        try {
          return { filePath, mtimeMs: (await stat(filePath)).mtimeMs };
        } catch {
          return null;
        }
      }),
    )
  ).filter((file): file is { filePath: string; mtimeMs: number } => file !== null);

  // Newest first; the name breaks mtime ties deterministically.
  files.sort(
    (a, b) => b.mtimeMs - a.mtimeMs || b.filePath.localeCompare(a.filePath),
  );
  await Promise.all(
    files
      .slice(Math.max(0, keep))
      .map((file) => unlink(file.filePath).catch(() => undefined)),
  );
}

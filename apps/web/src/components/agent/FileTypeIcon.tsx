import { cn } from "../../lib/utils.js";
import {
  buildMaterialFileIconSrc,
  nextFileIconSrc,
  resolveIconName,
} from "./file-icons/zcode-file-display.js";
import { codeFileTypeForPath, fileIconKind } from "./file-viewer-utils.js";

interface FileTypeIconProps {
  path: string;
  className?: string;
  size?: number;
}

export function FileTypeIcon({
  path,
  className,
  size = 14,
}: FileTypeIconProps) {
  const iconName = resolveIconName(path);
  const dataType = codeFileTypeForPath(path) ?? fileIconKind(path);
  const documentSrc = buildMaterialFileIconSrc("document");

  return (
    <img
      src={buildMaterialFileIconSrc(iconName)}
      alt=""
      width={size}
      height={size}
      className={cn("shrink-0", className)}
      aria-hidden="true"
      data-file-type={dataType}
      onError={(event) => {
        const image = event.currentTarget;
        const currentSrc = image.getAttribute("src");
        const nextSrc = nextFileIconSrc(currentSrc, documentSrc);
        if (nextSrc !== currentSrc) image.src = nextSrc;
      }}
    />
  );
}

import logoUrl from "../assets/kunpeng.png";
import { cn } from "../lib/utils.js";

/** CodeFly's kunpeng brand mark. */
export function BrandLogo({
  className,
  alt = "CodeFly",
}: {
  className?: string;
  alt?: string;
}) {
  return (
    <img
      src={logoUrl}
      alt={alt}
      draggable={false}
      className={cn("shrink-0 select-none object-contain", className)}
    />
  );
}

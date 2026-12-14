import { BrandLogo } from "./BrandLogo.js";

/**
 * New-session hero chrome, mirroring deepseek-harness's HeroShell layout:
 * the brand mark leads the headline inline and wraps onto its own centered
 * line when the viewport narrows.
 */
export function SessionHero() {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-3 select-none text-center">
      <BrandLogo alt="" className="w-16" />
      <span className="text-[26px] font-medium leading-8 text-foreground">
        扶摇直上九万里
      </span>
    </div>
  );
}

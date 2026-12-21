import { BrandLogo } from "./BrandLogo.js";

/** New-session hero: brand mark + tagline. */
export function SessionHero() {
  return (
    <div className="mb-5 flex flex-col items-center text-center select-none">
      <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-3">
        <BrandLogo alt="" className="h-11 w-auto" />
        <h1 className="text-[30px] font-semibold leading-tight tracking-tight text-foreground">
          扶摇直上九万里
        </h1>
      </div>
    </div>
  );
}

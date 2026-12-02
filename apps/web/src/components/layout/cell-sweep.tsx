import type { CSSProperties } from "react"
import { cn } from "@/lib/utils"
import { bannerHue } from "@/components/blog/hero-particles"

/**
 * Cell sweep shared by the home banner and the admin login page: a
 * static-masked window slides over a cell texture that counter-translates
 * to stay pinned to the page grid. transform-only, so it composites; the
 * earlier mask-position recipe re-rasterised the full-bleed masked layer
 * every frame, which is what choked low-end machines.
 *
 * textureClassName/tint the destination grid (banner-grid or the login
 * page's 50px grid); textureStyle carries that grid's alignment.
 */
export function CellSweep({
  className,
  textureClassName,
  textureStyle,
}: {
  className?: string
  textureClassName?: string
  textureStyle?: CSSProperties
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "ambient-fx pointer-events-none absolute inset-0 hidden overflow-hidden motion-safe:block",
        className
      )}
    >
      <div
        className="absolute inset-y-0 left-0 w-full"
        style={{
          maskImage:
            "linear-gradient(90deg, transparent 0%, black 25%, black 75%, transparent 100%)",
          WebkitMaskImage:
            "linear-gradient(90deg, transparent 0%, black 25%, black 75%, transparent 100%)",
          animation: "hero-cells-sweep 8s linear infinite",
        }}
      >
        <div
          className={cn("absolute inset-y-0 left-0 w-full", textureClassName)}
          style={{
            backgroundImage: `conic-gradient(from 90deg at 2px 2px, transparent 90deg, oklch(0.6 0.2 ${bannerHue(33)}) 0)`,
            // Reverse of the window's -100%→100%: the texture's net page
            // position stays zero, so the cells never drift.
            animation: "hero-cells-sweep 8s linear infinite reverse",
            ...textureStyle,
          }}
        />
      </div>
    </div>
  )
}

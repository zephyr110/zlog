import { cn } from "@/lib/utils"
import {
  bannerHue,
  blinkingParticles,
  floatingParticles,
  HeroParticle,
  HeroPixel,
} from "@/components/blog/hero-particles"

/** 首页 hero 与内页 PageHeader 共用的最小高度，避免内页 banner 明显更矮。 */
export const pageBannerMinClass =
  "min-h-[22rem] md:min-h-[28rem] lg:min-h-[34rem]"

/** 内页 banner 右侧装饰列的响应式宽度；骨架与真实 header 共用。 */
export const pageBannerDecorClass =
  "hidden w-56 shrink-0 lg:block xl:w-64 2xl:w-72"

/** 与首页 hero 相同的网格、扫光和粒子层。 */
export function BannerArt({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}
    >
      <div
        className="banner-grid absolute inset-0"
        style={{
          backgroundImage: `
            linear-gradient(to right, color-mix(in oklab, var(--color-foreground) 9%, transparent) 1px, transparent 1px),
            linear-gradient(to bottom, color-mix(in oklab, var(--color-foreground) 9%, transparent) 1px, transparent 1px)
          `,
          maskImage: "radial-gradient(ellipse 95% 90% at 50% 0%, black 35%, transparent 80%)",
          WebkitMaskImage: "radial-gradient(ellipse 95% 90% at 50% 0%, black 35%, transparent 80%)",
        }}
      />
      {/* Sweep: a static-masked window slides over a texture that
          counter-translates to stay pinned to the page grid. transform-only
          (composited); the earlier mask-position recipe re-rasterised this
          full-bleed layer every frame. */}
      <div className="ambient-fx absolute inset-0 hidden overflow-hidden opacity-[0.10] motion-safe:block dark:opacity-[0.16]">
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
            className="banner-grid absolute inset-y-0 left-0 w-full"
            style={{
              backgroundImage: `conic-gradient(from 90deg at 2px 2px, transparent 90deg, oklch(0.6 0.2 ${bannerHue(33)}) 0)`,
              animation: "hero-cells-sweep-counter 8s linear infinite",
            }}
          />
        </div>
      </div>
      <div className="ambient-fx absolute inset-0 hidden motion-safe:block">
        {blinkingParticles.map((p, i) => (
          <HeroPixel key={`blink-${i}`} p={p} />
        ))}
        {floatingParticles.map((p, i) => (
          <HeroParticle key={`float-${i}`} p={p} className="hero-particle" />
        ))}
      </div>
      <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-band to-transparent" />
    </div>
  )
}

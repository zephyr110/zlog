import { cn } from "@/lib/utils"
import {
  blinkingParticles,
  floatingParticles,
  HeroParticle,
  HeroPixel,
} from "@/components/blog/hero-particles"
import { CellSweep } from "@/components/layout/cell-sweep"

/** 首页 hero 与内页 PageHeader 共用的最小高度：密度高的 hero 由内容撑开，
 *  内页标题块矮，靠这个地板保持体量，又不留一片空墙。 */
export const pageBannerMinClass =
  "min-h-[16rem] md:min-h-[18rem] lg:min-h-[20rem]"

/** 内页 banner 右侧装饰列的响应式宽度；骨架与真实 header 共用。 */
export const pageBannerDecorClass =
  "hidden w-56 shrink-0 lg:block xl:w-64 2xl:w-72"

/** banner 底边溶入页面背景的遮罩。无封面 banner 与文章页封面头图共用，
 *  高度约占 banner 三分之一的底边，消掉硬切线又不吃掉内容。 */
export function BandDissolve({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-background to-transparent md:h-24 lg:h-28",
        className
      )}
    />
  )
}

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
      {/* Cell sweep — shared recipe, see CellSweep. */}
      <CellSweep
        className="opacity-[0.10] dark:opacity-[0.16]"
        textureClassName="banner-grid"
      />
      <div className="ambient-fx absolute inset-0 hidden motion-safe:block">
        {blinkingParticles.map((p, i) => (
          <HeroPixel key={`blink-${i}`} p={p} />
        ))}
        {floatingParticles.map((p, i) => (
          <HeroParticle key={`float-${i}`} p={p} className="hero-particle" />
        ))}
      </div>
      <BandDissolve />
    </div>
  )
}

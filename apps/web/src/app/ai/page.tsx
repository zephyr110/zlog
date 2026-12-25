import { type Metadata } from "next"
import { notFound } from "next/navigation"
import { ArrowUpRight, Radar } from "lucide-react"
import { listAiRadarDigests, type AiRadarTrack } from "@zlog/database"
import { getSiteConfig } from "@/lib/get-site-config"
import { parseDigestContent } from "@/lib/ai-radar/digest"
import { PageHeader } from "@/components/layout/page-header"
import { PageHeaderDecor } from "@/components/layout/page-header-decor"
import { EmptyState } from "@/components/ui/empty-state"
import { Trans } from "@/components/layout/trans"
import { defaultLocale, t } from "@/lib/i18n"

/** 线上 ISR：摘要生成后最长 60s 生效（桌面 standalone 构建注入
 *  force-dynamic，每请求实时，不受此影响）。 */
export const revalidate = 60

type TrackI18nKey =
  | "ai.trackEngineering"
  | "ai.trackResearch"
  | "ai.trackInvestment"

const TRACK_KEYS: Record<AiRadarTrack, TrackI18nKey> = {
  engineering: "ai.trackEngineering",
  research: "ai.trackResearch",
  investment: "ai.trackInvestment",
}

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSiteConfig()
  if (!site.aiEnabled) {
    return { title: t(defaultLocale, "site.notFound") as string }
  }
  return {
    title: t(defaultLocale, "ai.title"),
    description: t(defaultLocale, "ai.description"),
  }
}

export default async function AiRadarPage() {
  const site = await getSiteConfig()
  // 总开关关闭：页面不产出，导航也无入口（同 /projects）。
  if (!site.aiEnabled) notFound()
  const rows = await listAiRadarDigests(30)
  const digests = rows
    .map((row) => ({ ...row, parsed: parseDigestContent(row.content) }))
    .filter((row) => row.parsed.tracks.length > 0)

  return (
    <div className="min-h-[calc(100vh-var(--header-h))]">
      <PageHeader
        breadcrumb={[
          { href: "/", label: <Trans k="site.home" /> },
          { href: "/ai", label: <Trans k="ai.title" /> },
        ]}
        icon={<Radar size={22} />}
        title={<Trans k="ai.title" />}
        description={<Trans k="ai.description" />}
        decor={<PageHeaderDecor variant="ai" />}
      />

      <div className="container mx-auto max-w-5xl px-4 py-12 md:py-16 2xl:max-w-7xl">
        {digests.length === 0 ? (
          <EmptyState
            size="lg"
            titleAs="h2"
            icon={<Radar className="size-8" />}
            title={<Trans k="ai.empty" />}
            description={<Trans k="ai.emptyHint" />}
          />
        ) : (
          <div className="space-y-16">
            {digests.map((digest) => (
              <section
                key={digest.digestDate}
                aria-labelledby={`ai-digest-${digest.digestDate}`}
              >
                <div className="mb-8 flex items-center gap-4">
                  <h2
                    id={`ai-digest-${digest.digestDate}`}
                    className="font-mono text-sm font-medium tracking-wider text-foreground tabular-nums"
                  >
                    <time dateTime={digest.digestDate}>{digest.digestDate}</time>
                  </h2>
                  <span className="h-px flex-1 bg-border" />
                </div>
                <div className="space-y-10 sm:space-y-12">
                  {digest.parsed.tracks.map((track) => (
                    <section key={track.track}>
                      <h3 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-foreground">
                        <span
                          aria-hidden
                          className="h-5 w-1 shrink-0 rounded-full bg-gradient-to-b from-primary/70 to-primary/20"
                        />
                        <Trans k={TRACK_KEYS[track.track]} />
                      </h3>
                      {track.summary && (
                        <p
                          lang="zh"
                          className="mt-2.5 max-w-prose text-sm leading-relaxed text-muted-foreground"
                        >
                          {track.summary}
                        </p>
                      )}
                      <ul className="mt-4 divide-y divide-border/50 border-y border-border/50">
                        {track.items.map((item, index) => (
                          <li key={item.itemId || item.url}>
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={item.title}
                              className="group -mx-2 flex flex-col gap-1.5 rounded-md px-2 py-4 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6"
                            >
                              <div className="flex min-w-0 items-baseline gap-2">
                                <span
                                  aria-hidden
                                  className="w-6 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground"
                                >
                                  {index + 1}.
                                </span>
                                <div className="min-w-0">
                                  <span className="block text-sm font-medium leading-relaxed text-foreground transition-colors group-hover:text-primary">
                                    {item.title}
                                  </span>
                                  {item.comment && (
                                    <p
                                      lang="zh"
                                      className="mt-1 max-w-prose text-sm leading-relaxed text-muted-foreground"
                                    >
                                      {item.comment}
                                    </p>
                                  )}
                                </div>
                              </div>
                              {item.sourceName && (
                                <span className="flex shrink-0 items-center gap-1 self-start pl-8 font-mono text-xs text-muted-foreground sm:self-baseline sm:pl-0">
                                  {item.sourceName}
                                  <ArrowUpRight
                                    className="size-3.5 -translate-x-1 translate-y-1 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:translate-y-0 group-hover:opacity-100 motion-reduce:transition-none"
                                    aria-hidden
                                  />
                                </span>
                              )}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

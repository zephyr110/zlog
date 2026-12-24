import { type Metadata } from "next"
import { notFound } from "next/navigation"
import { Radar } from "lucide-react"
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
                <div
                  className={
                    digest.parsed.tracks.length >= 3
                      ? "grid gap-6 lg:grid-cols-3"
                      : digest.parsed.tracks.length === 2
                        ? "grid gap-6 md:grid-cols-2"
                        : "grid gap-6"
                  }
                >
                  {digest.parsed.tracks.map((track) => (
                    <article
                      key={track.track}
                      className="flex flex-col rounded-xl border bg-card p-6"
                    >
                      <h3 className="flex items-center gap-2 font-mono text-xs font-medium uppercase tracking-widest text-primary">
                        <span className="size-1.5 rounded-full bg-primary/70" />
                        <Trans k={TRACK_KEYS[track.track]} />
                      </h3>
                      {track.summary && (
                        <p
                          lang="zh"
                          className="mt-3 text-sm leading-relaxed text-muted-foreground"
                        >
                          {track.summary}
                        </p>
                      )}
                      <ul className="mt-5 space-y-4 border-t pt-5">
                        {track.items.map((item) => (
                          <li key={item.itemId || item.url}>
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group block"
                            >
                              <span className="text-sm font-medium leading-snug text-foreground transition-colors group-hover:text-primary">
                                {item.title}
                              </span>
                            </a>
                            {item.comment && (
                              <p
                                lang="zh"
                                className="mt-1.5 text-sm leading-relaxed text-muted-foreground"
                              >
                                {item.comment}
                              </p>
                            )}
                            {item.sourceName && (
                              <p className="mt-2 font-mono text-xs text-muted-foreground">
                                {item.sourceName}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </article>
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

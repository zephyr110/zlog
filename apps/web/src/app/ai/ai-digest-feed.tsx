"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowUpRight, ChevronDown } from "lucide-react"
import type { AiRadarTrack } from "@zlog/database"
import type { PublicAiDigest } from "@/lib/ai-radar/public-digest"
import {
  appendOlderPage,
  initialFeedState,
  toggleCollapsedDate,
  type DigestFeedState,
} from "@/lib/ai-radar/feed"
import { useT } from "@/components/layout/trans"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

type TrackI18nKey =
  | "ai.trackEngineering"
  | "ai.trackResearch"
  | "ai.trackInvestment"

const TRACK_KEYS: Record<AiRadarTrack, TrackI18nKey> = {
  engineering: "ai.trackEngineering",
  research: "ai.trackResearch",
  investment: "ai.trackInvestment",
}

interface AiDigestFeedProps {
  initialDigests: PublicAiDigest[]
  initialNextBefore: string | null
  /** 当天日期（Asia/Shanghai）；默认只展开这一天，其余折叠。 */
  today: string
}

/** 按天折叠的摘要列表：默认仅当天展开，滚动到底部逐页加载更早的摘要。 */
export function AiDigestFeed({
  initialDigests,
  initialNextBefore,
  today,
}: AiDigestFeedProps) {
  const { t } = useT()
  const [feed, setFeed] = useState<DigestFeedState>(() =>
    initialFeedState(initialDigests, today)
  )
  const [nextBefore, setNextBefore] = useState(initialNextBefore)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const loadingRef = useRef(false)
  const sentinelRef = useRef<HTMLDivElement | null>(null)

  const loadMore = useCallback(
    async (retry = false) => {
      if (loadingRef.current || !nextBefore) return
      // 失败后不自动重试（避免滚到底连环请求），由重试按钮显式再触发
      if (failed && !retry) return
      loadingRef.current = true
      setLoading(true)
      setFailed(false)
      try {
        const res = await fetch(
          `/api/ai/digests?before=${encodeURIComponent(nextBefore)}`
        )
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as {
          digests?: PublicAiDigest[]
          nextBefore?: string | null
        }
        const incoming = Array.isArray(data.digests) ? data.digests : []
        setFeed((prev) => appendOlderPage(prev, incoming))
        setNextBefore(typeof data.nextBefore === "string" ? data.nextBefore : null)
      } catch {
        setFailed(true)
      } finally {
        loadingRef.current = false
        setLoading(false)
      }
    },
    [nextBefore, failed]
  )
  const loadMoreRef = useRef(loadMore)
  useEffect(() => {
    loadMoreRef.current = loadMore
  }, [loadMore])

  const hasMore = nextBefore !== null
  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel) return
    // 忽略挂载时的初始回调：若哨兵已在视口内，首屏仍只保留初始 7 天，
    // 之后要等用户真正滚动让哨兵重新进入视口才加载下一页。
    let primed = false
    const observer = new IntersectionObserver(
      (entries) => {
        if (!primed) {
          primed = true
          return
        }
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMoreRef.current()
        }
      },
      { rootMargin: "200px 0px" }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasMore])

  function toggle(date: string) {
    setFeed((prev) => ({
      ...prev,
      collapsed: toggleCollapsedDate(prev.collapsed, date),
    }))
  }

  return (
    <>
      <div className="space-y-8">
        {feed.digests.map((digest) => {
          const collapsed = feed.collapsed.has(digest.digestDate)
          const headingId = `ai-digest-${digest.digestDate}`
          const contentId = `${headingId}-content`
          const itemCount = digest.tracks.reduce(
            (sum, track) => sum + track.items.length,
            0
          )
          return (
            <section
              key={digest.digestDate}
              aria-labelledby={headingId}
            >
              {/* 日期标题行即折叠开关；h2 包住按钮保留标题层级 */}
              <h2 id={headingId}>
                <button
                  type="button"
                  onClick={() => toggle(digest.digestDate)}
                  aria-expanded={!collapsed}
                  aria-controls={contentId}
                  className="group/heading -mx-2 flex w-full items-center gap-4 rounded-md px-2 py-2 text-left font-mono text-sm font-medium tracking-wider text-foreground tabular-nums transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
                >
                  <time dateTime={digest.digestDate}>{digest.digestDate}</time>
                  <span className="font-sans text-xs font-normal tracking-normal text-muted-foreground">
                    {t("ai.digestCount")(itemCount)}
                  </span>
                  <span aria-hidden className="h-px flex-1 bg-border" />
                  <span
                    aria-hidden
                    className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border/60 text-muted-foreground/60 transition-all duration-300 group-hover/heading:border-border group-hover/heading:text-muted-foreground"
                  >
                    <ChevronDown
                      className={cn(
                        "size-3.5 transition-transform duration-300",
                        !collapsed && "rotate-180"
                      )}
                    />
                  </span>
                </button>
              </h2>
              <div
                id={contentId}
                className={cn(
                  "grid transition-[grid-template-rows] duration-300 ease-out",
                  collapsed ? "grid-rows-[0fr]" : "grid-rows-[1fr]"
                )}
              >
                <div className="overflow-hidden" inert={collapsed || undefined}>
                  <div className="space-y-10 pt-6 sm:space-y-12">
                    {digest.tracks.map((track) => (
                      <section key={track.track}>
                        <h3 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-foreground">
                          <span
                            aria-hidden
                            className="h-5 w-1 shrink-0 rounded-full bg-gradient-to-b from-primary/70 to-primary/20"
                          />
                          {t(TRACK_KEYS[track.track])}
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
                </div>
              </div>
            </section>
          )
        })}
      </div>

      <div className="mt-10 flex flex-col items-center gap-3">
        {nextBefore !== null ? (
          <>
            {failed && (
              <p role="alert" className="text-sm text-destructive">
                {t("ai.loadError")}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadMore(true)}
              disabled={loading}
              aria-busy={loading}
            >
              {loading && <Spinner size="sm" />}
              {loading
                ? t("ai.loading")
                : failed
                  ? t("ai.retry")
                  : t("ai.loadMore")}
            </Button>
            <div ref={sentinelRef} aria-hidden className="h-px w-full" />
          </>
        ) : (
          initialNextBefore !== null && (
            <p className="text-sm text-muted-foreground">
              {t("ai.allLoaded")}
            </p>
          )
        )}
      </div>
    </>
  )
}

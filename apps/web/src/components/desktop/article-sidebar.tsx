"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { ChevronLeft, ChevronRight, Layers } from "lucide-react"
import { cn } from "@/lib/utils"
import { useT } from "@/components/layout/trans"

export type ArticleSidebarSeries = {
  name: string
  position: number
  total: number
  posts: { slug: string; title: string }[]
  prev: { slug: string; title: string } | null
  next: { slug: string; title: string } | null
}

const SECTION_LABEL =
  "text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70"

/**
 * 系列上下文投影进桌面阅读壳的侧栏槽位（目录已移到正文右侧导轨）。
 */
export function ArticleSidebar({
  currentSlug,
  series,
}: {
  currentSlug: string
  series: ArticleSidebarSeries | null
}) {
  const { t } = useT()
  const [slot, setSlot] = useState<HTMLElement | null>(null)

  useEffect(() => {
    setSlot(document.getElementById("desktop-article-context")) // eslint-disable-line react-hooks/set-state-in-effect -- document is unavailable during SSR
  }, [])

  if (!slot || !series) return null

  return createPortal(
    <div className="flex flex-col gap-5">
      {/* 与导航区分隔的细线，和图标栏头部的分隔线同recipe */}
      <div aria-hidden className="h-px bg-border/70" />

      <section className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2 px-2.5">
          <span className={SECTION_LABEL}>{t("post.seriesLabel")}</span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {series.position}/{series.total}
          </span>
        </div>
        <Link
          href={`/series/${encodeURIComponent(series.name.toLowerCase())}`}
          title={series.name}
          className="mx-2.5 flex items-center gap-1.5 text-sm font-medium text-foreground transition-colors hover:text-primary"
        >
          <Layers size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{series.name}</span>
        </Link>
        <ol className="flex flex-col gap-0.5">
          {series.posts.map((post, index) => {
            const current = post.slug === currentSlug
            return (
              <li key={post.slug}>
                <Link
                  href={`/posts/${encodeURIComponent(post.slug)}`}
                  title={post.title}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] leading-5 transition-colors",
                    current
                      ? "bg-primary/10 font-medium text-sidebar-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )}
                >
                  <span className="w-4 shrink-0 text-right font-mono text-[11px] tabular-nums opacity-60">
                    {index + 1}
                  </span>
                  <span className="truncate">{post.title}</span>
                </Link>
              </li>
            )
          })}
        </ol>
        <div className="mx-2.5 flex items-center gap-2">
          {series.prev && (
            <Link
              href={`/posts/${encodeURIComponent(series.prev.slug)}`}
              title={series.prev.title}
              className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-border px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-foreground"
            >
              <ChevronLeft size={12} className="shrink-0" />
              <span className="truncate">{t("post.seriesPrev")}</span>
            </Link>
          )}
          {series.next && (
            <Link
              href={`/posts/${encodeURIComponent(series.next.slug)}`}
              title={series.next.title}
              className="flex min-w-0 flex-1 items-center justify-end gap-1 rounded-md border border-border px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-foreground"
            >
              <span className="truncate">{t("post.seriesNext")}</span>
              <ChevronRight size={12} className="shrink-0" />
            </Link>
          )}
        </div>
      </section>
    </div>,
    slot
  )
}

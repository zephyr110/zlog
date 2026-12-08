"use client"

import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { ChevronLeft, ChevronRight, Layers } from "lucide-react"
import { cn } from "@/lib/utils"
import { useT } from "@/components/layout/trans"
import { collectTocHeadings, type TocHeading } from "@/lib/toc"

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
 * 文章上下文（目录 / 阅读进度 / 系列大纲）投影进桌面阅读壳的侧栏槽位。
 * 标题直接读已渲染的正文 DOM，锚点 id 与页内标题保持同一来源。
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
  const [headings, setHeadings] = useState<TocHeading[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const activeRef = useRef<HTMLAnchorElement>(null)

  // 长目录里当前小节可能滚出侧栏可视区，跟随但只滚侧栏容器
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" })
  }, [activeId])

  useEffect(() => {
    setSlot(document.getElementById("desktop-article-context")) // eslint-disable-line react-hooks/set-state-in-effect -- document is unavailable during SSR
  }, [])

  useEffect(() => {
    const content = document.querySelector<HTMLElement>("[data-post-content]")
    if (!content) return
    const contentEl = content

    const list = collectTocHeadings(contentEl)
    setHeadings(list) // eslint-disable-line react-hooks/set-state-in-effect -- headings only exist after mount
    setActiveId(list[0]?.id ?? null)

    let frame = 0
    function update() {
      frame = 0
      const rect = contentEl.getBoundingClientRect()
      const scrollable = rect.height - window.innerHeight
      const ratio =
        scrollable > 0
          ? Math.min(Math.max(-rect.top / scrollable, 0), 1)
          : rect.top < 0
            ? 1
            : 0
      setProgress(Math.round(ratio * 100))

      let current = list[0]?.id ?? null
      for (const heading of list) {
        const el = document.getElementById(heading.id)
        if (el && el.getBoundingClientRect().top <= 140) current = heading.id
      }
      setActiveId(current)
    }
    function onScroll() {
      if (!frame) frame = window.requestAnimationFrame(update)
    }

    update()
    window.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", onScroll)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      window.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", onScroll)
    }
  }, [currentSlug])

  if (!slot) return null
  if (headings.length === 0 && !series) return null

  return createPortal(
    <div className="flex flex-col gap-5">
      <section
        aria-label={t("post.readingProgress")}
        className="flex flex-col gap-1.5 px-2.5"
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className={SECTION_LABEL}>{t("post.readingProgress")}</span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {progress}%
          </span>
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          aria-label={t("post.readingProgress")}
          className="h-1 overflow-hidden rounded-full bg-border"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>
      </section>

      {headings.length > 0 && (
        <section className="flex flex-col gap-1">
          <p className={cn(SECTION_LABEL, "px-2.5 pb-1")}>{t("post.toc")}</p>
          <nav aria-label={t("post.toc")} className="flex flex-col gap-0.5">
            {headings.map((heading) => {
              const active = heading.id === activeId
              return (
                <a
                  key={heading.id}
                  ref={active ? activeRef : undefined}
                  href={`#${heading.id}`}
                  aria-current={active ? "location" : undefined}
                  title={heading.text}
                  className={cn(
                    "flex items-center rounded-md py-1.5 pr-2.5 text-sm transition-colors",
                    heading.level === 3 ? "pl-[22px]" : "pl-2.5",
                    active
                      ? "bg-primary/10 font-medium text-primary"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )}
                >
                  <span className="truncate">{heading.text}</span>
                </a>
              )
            })}
          </nav>
        </section>
      )}

      {series && (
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
                        ? "bg-primary/10 font-medium text-primary"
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
      )}
    </div>,
    slot
  )
}

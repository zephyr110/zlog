"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronDown, List } from "lucide-react"
import { cn } from "@/lib/utils"
import { useT } from "@/components/layout/trans"
import {
  collectTocHeadings,
  resolveActiveHeadingId,
  type TocHeading,
} from "@/lib/toc"

const SECTION_LABEL =
  "text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70"

const ITEM_CLASSES =
  "flex items-center rounded-md py-1.5 pr-2.5 text-sm transition-colors"

/**
 * 正文目录：宽容器时是正文右侧的 sticky 导轨（Web 与桌面阅读壳共用），
 * 窄容器退化为正文顶部的折叠面板。标题直接读已渲染的正文 DOM，锚点 id
 * 与页内标题同源；首帧用服务端提取的标题占位，水合后换成 DOM 结果，
 * 避免目录出现时把正文横向挤一下。
 */
export function ArticleToc({
  slug,
  initialHeadings,
}: {
  slug: string
  initialHeadings: TocHeading[]
}) {
  const { t } = useT()
  const [headings, setHeadings] = useState<TocHeading[]>(initialHeadings)
  const [activeId, setActiveId] = useState<string | null>(
    initialHeadings[0]?.id ?? null
  )
  const activeRef = useRef<HTMLAnchorElement>(null)
  const railScrollRef = useRef<HTMLDivElement>(null)

  // 长目录里当前小节可能滚出导轨可视区，跟随但只滚导轨容器：
  // scrollIntoView 会连带滚动窗口，平滑锚点跳转途中把跳转打断
  useEffect(() => {
    const container = railScrollRef.current
    const link = activeRef.current
    if (!container || !link) return
    const view = container.getBoundingClientRect()
    const item = link.getBoundingClientRect()
    if (item.top < view.top) container.scrollTop += item.top - view.top - 8
    else if (item.bottom > view.bottom) container.scrollTop += item.bottom - view.bottom + 8
  }, [activeId])

  useEffect(() => {
    const content = document.querySelector<HTMLElement>("[data-post-content]")
    if (!content) return

    const list = collectTocHeadings(content)
    setHeadings(list) // eslint-disable-line react-hooks/set-state-in-effect -- headings only exist after mount
    setActiveId(list[0]?.id ?? null)

    let frame = 0
    function update() {
      frame = 0
      setActiveId(
        resolveActiveHeadingId(list, (id) => {
          const el = document.getElementById(id)
          return el ? el.getBoundingClientRect().top : null
        })
      )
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
  }, [slug])

  if (headings.length === 0) return null

  function items(withActiveRef: boolean) {
    return headings.map((heading) => {
      const active = heading.id === activeId
      return (
        <a
          key={heading.id}
          ref={withActiveRef && active ? activeRef : undefined}
          href={`#${heading.id}`}
          aria-current={active ? "location" : undefined}
          title={heading.text}
          className={cn(
            ITEM_CLASSES,
            heading.level === 3 ? "pl-[22px]" : "pl-2.5",
            // 深色彩色主题下 primary 文字叠 primary/10 几乎同亮度，选中标签用前景色
            active
              ? "bg-primary/10 font-medium text-foreground"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
          )}
        >
          <span className="truncate">{heading.text}</span>
        </a>
      )
    })
  }

  return (
    <>
      <details className="article-toc-inline group mb-8 rounded-2xl border bg-card/60">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <List size={14} className="text-muted-foreground" />
            {t("post.toc")}
          </span>
          <ChevronDown
            size={14}
            className="text-muted-foreground transition-transform group-open:rotate-180"
          />
        </summary>
        <nav
          aria-label={t("post.toc")}
          className="flex flex-col gap-0.5 border-t px-2 py-2"
        >
          {items(false)}
        </nav>
      </details>

      <aside className="article-toc-rail">
        <div
          ref={railScrollRef}
          className="sticky top-[calc(var(--header-h)+1.5rem)] flex max-h-[calc(100vh-var(--header-h)-3rem)] flex-col overflow-y-auto pb-2"
        >
          <p className={cn(SECTION_LABEL, "px-2.5 pb-1")}>{t("post.toc")}</p>
          <nav aria-label={t("post.toc")} className="flex flex-col gap-0.5">
            {items(true)}
          </nav>
        </div>
      </aside>
    </>
  )
}

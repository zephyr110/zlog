"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Card, CardAction, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { PostStats } from "@/components/admin/post-stats"
import { TrafficAnalytics, TrafficSkeleton } from "@/components/admin/traffic-analytics"
import { PostTrafficPanel, PostTrafficSkeleton } from "@/components/admin/post-traffic-panel"
import { ContributionCalendar } from "@/components/admin/contribution-calendar"
import { FormattedDate } from "@/components/blog/formatted-date"
import { Skeleton } from "@/components/ui/skeleton"
import { useT } from "@/components/layout/trans"
import { toast } from "sonner"
import { fetchAdminPosts } from "@/lib/admin-posts"
import { isPublished, isScheduled } from "@/lib/schedule"
import { publicTags } from "@/lib/series"
import { useCommentUnread } from "@/components/admin/comment-unread"
import { cn } from "@/lib/utils"
import { FileText, PenLine, Clock, Tag, MessageSquare } from "lucide-react"
import { AdminBlockEmpty } from "@/components/admin/admin-block-empty"
import { OnboardingChecklist } from "@/components/admin/onboarding-checklist"
import { type PostSummary } from "@zlog/database"

export default function AdminDashboardPage() {
  const { t } = useT()
  const [posts, setPosts] = useState<PostSummary[]>([])
  const [loading, setLoading] = useState(true)
  const { unread: unreadComments } = useCommentUnread()

  useEffect(() => {
    async function fetchPosts() {
      const result = await fetchAdminPosts()
      if (result.ok) {
        setPosts(result.posts)
      } else {
        toast.error(t("admin.loadFailed"))
      }
      setLoading(false)
    }
    fetchPosts()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-once fetch; adding `t` (new identity per render) would refetch on every render
  }, [])

  // Scheduled posts are public-facing "published" rows but not live yet —
  // count them with neither. Visibility is ignored on purpose: a hidden
  // post is still published here, unlike the site's public count.
  const published = posts.filter(isPublished)
  const drafts = posts.filter((p) => p.draft)
  // Series tags are series metadata, not browsable topics — every public
  // surface strips them, and so must the tag count.
  const allTags = new Set(posts.flatMap((p) => publicTags(p.tags)))

  const stats = [
    {
      label: t("admin.totalPosts"),
      value: posts.length,
      icon: FileText,
      tile: "bg-muted text-foreground",
      href: "/admin/posts",
    },
    {
      label: t("admin.published"),
      value: published.length,
      icon: PenLine,
      tile: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      href: "/admin/posts?status=published",
    },
    {
      label: t("admin.drafts"),
      value: drafts.length,
      icon: Clock,
      tile: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
      href: "/admin/posts?status=drafts",
    },
    {
      label: t("admin.tags"),
      value: allTags.size,
      icon: Tag,
      tile: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
    },
    {
      label: t("admin.unreadComments"),
      value: unreadComments,
      icon: MessageSquare,
      tile: "bg-primary/10 text-primary",
      href: "/admin/comments",
    },
  ]

  if (loading) {
    // Mirrors the loaded layout 1:1 — Statistics, Insights charts, Traffic,
    // post traffic, then recent posts.
    return (
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-4">
          <Skeleton className="h-7 w-32" />

          <div className="flex flex-col gap-6">
            {/* Stat cards — same grid as the loaded view (2-up on phones;
                the odd last card spans both columns there). */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  className="flex flex-col gap-4 rounded-xl bg-card py-4 ring-1 ring-foreground/10 max-lg:last:col-span-2"
                >
                  <div className="flex items-start justify-between px-4">
                    <Skeleton className="h-4 w-16" />
                    <Skeleton className="size-8 rounded-lg" />
                  </div>
                  <div className="px-4">
                    <Skeleton className="h-9 w-10" />
                  </div>
                </div>
              ))}
            </div>

            {/* Contribution calendar card — the header carries the title,
                the writing-streak cluster and the year filter (the loaded
                card wraps them, action column on the right). Heatmap
                skeleton is breakpoint-split: phones get a clipped
                multi-column hint; md+ fills the card like the real flex
                year grid. */}
            <div className="flex flex-col gap-4 rounded-xl bg-card py-4 ring-1 ring-foreground/10">
              <div className="grid grid-cols-[1fr_auto] items-start gap-1 px-4">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                  <Skeleton className="h-5 w-28" />
                  <Skeleton className="hidden h-4 w-px sm:block" />
                  {/* Phones fold the streak cluster under the title — the
                      real items wrap across ~3 lines in a ~178px column. */}
                  <div className="flex w-full flex-col gap-1.5 sm:hidden">
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-2/3" />
                  </div>
                  <Skeleton className="hidden h-4 w-64 sm:block" />
                </div>
                <Skeleton className="h-7 w-36 shrink-0 rounded-lg" />
              </div>
              <div className="flex flex-col gap-2.5 px-4">
                {/* Mobile — ~24 weeks visible + left fade (scroll affordance). */}
                <div className="relative overflow-hidden md:hidden">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 left-0 z-10 w-8 bg-gradient-to-r from-card to-transparent"
                  />
                  <div className="mb-1.5 flex gap-[3px]">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <Skeleton key={i} className="h-3.5 flex-1 rounded-sm" />
                    ))}
                  </div>
                  <div className="grid h-[90px] auto-cols-[minmax(0,1fr)] grid-flow-col grid-rows-7 gap-[3px]">
                    {Array.from({ length: 7 * 24 }).map((_, i) => (
                      <Skeleton key={i} className="rounded-[3px]" />
                    ))}
                  </div>
                </div>
                {/* Desktop — full-width year block (≈53 weeks stretched). */}
                <div className="hidden md:block">
                  <div className="mb-1.5 flex gap-[3px]">
                    {Array.from({ length: 12 }).map((_, i) => (
                      <Skeleton key={i} className="h-3.5 flex-1 rounded-sm" />
                    ))}
                  </div>
                  <div className="grid h-[118px] auto-cols-[minmax(0,1fr)] grid-flow-col grid-rows-7 gap-[3px]">
                    {Array.from({ length: 7 * 53 }).map((_, i) => (
                      <Skeleton key={i} className="rounded-[3px]" />
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <Skeleton className="h-2.5 w-8" />
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="size-2.5 rounded-[3px]" />
                  ))}
                  <Skeleton className="h-2.5 w-8" />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Charts — section title + same 2-up grid, 240px plot area as
            the loaded view */}
        <section className="flex flex-col gap-4">
          <Skeleton className="h-7 w-28" />
          <div className="grid gap-4 lg:grid-cols-2">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="flex flex-col gap-4 rounded-xl bg-card py-4 ring-1 ring-foreground/10"
              >
                <div className="flex items-center justify-between px-4">
                  <Skeleton className="h-5 w-36" />
                  <Skeleton className="h-7 w-28 rounded-md" />
                </div>
                <div className="px-4">
                  <Skeleton className="h-[240px] w-full" />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Traffic — section chrome + shared panel skeletons */}
        <section className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <Skeleton className="h-7 w-24" />
            <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
              <Skeleton className="h-7 w-full rounded-lg sm:w-56" />
              <Skeleton className="h-8 w-full rounded-lg sm:w-56" />
            </div>
          </div>
          <TrafficSkeleton />
        </section>

        {/* Post traffic — standalone attribution card (self-hides without
            a configured analytics source; skeleton assumes the usual
            configured case) */}
        <PostTrafficSkeleton />

        {/* Recent posts — section header + list */}
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-4 w-16" />
          </div>
          <div className="flex flex-col gap-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="flex items-center justify-between rounded-xl bg-card px-4 py-4 ring-1 ring-foreground/10"
              >
                {/* Title + date are both text-sm lines with mt-1 between
                    them (20 + 4 + 20), so the loading card keeps the same
                    height as the live one. */}
                <div className="flex min-w-0 flex-col gap-1">
                  <Skeleton className="h-5 w-48" />
                  <Skeleton className="h-5 w-36" />
                </div>
                <Skeleton className="h-8 w-14 rounded-lg" />
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {/* 首次登录引导；关闭或完成后自行隐藏。 */}
      <OnboardingChecklist />

      {/* Statistics — stat cards + contribution calendar */}
      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold tracking-tight">
          {t("admin.statistics")}
        </h2>
        <div className="flex flex-col gap-6">
          {/* 2-up on phones — five stacked cards burned ~2.5 screens of
              scroll; the odd 5th card spans the row below lg. */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            {stats.map((stat) => {
              const Icon = stat.icon
              const inner = (
                <>
                  <CardHeader>
                    <CardTitle className="text-sm font-medium text-muted-foreground">
                      {stat.label}
                    </CardTitle>
                    <CardAction>
                      <span
                        className={cn(
                          "flex size-8 items-center justify-center rounded-lg",
                          stat.tile
                        )}
                      >
                        <Icon size={16} />
                      </span>
                    </CardAction>
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold tracking-tight tabular-nums">
                      {stat.value}
                    </p>
                  </CardContent>
                </>
              )
              return stat.href ? (
                <Link
                  key={stat.label}
                  href={stat.href}
                  className="block rounded-xl transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:last:col-span-2"
                >
                  <Card className="h-full transition-all hover:border-primary/20 hover:shadow-md hover:shadow-foreground/[0.04]">
                    {inner}
                  </Card>
                </Link>
              ) : (
                <Card
                  key={stat.label}
                  className="transition-all hover:border-primary/10 hover:shadow-md hover:shadow-foreground/[0.04] max-lg:last:col-span-2"
                >
                  {inner}
                </Card>
              )
            })}
          </div>

          {/* Contribution calendar — owns its Card so the year filter
              sits in CardAction beside the title (same row on mobile). */}
          <ContributionCalendar posts={posts} />
        </div>
      </section>

      {/* Charts */}
      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold tracking-tight">
          {t("admin.insights")}
        </h2>
        <PostStats posts={posts} />
      </section>

      <TrafficAnalytics />

      {/* Content attribution — which posts the traffic actually goes to */}
      <PostTrafficPanel />

      {/* Recent Posts */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl font-semibold tracking-tight">
            {t("admin.recentPosts")}
          </h2>
          <Link
            href="/admin/posts"
            className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline"
          >
            {t("admin.viewAll")}
            <span aria-hidden="true">→</span>
          </Link>
        </div>
        {posts.length === 0 ? (
          <div className="rounded-xl bg-card ring-1 ring-foreground/10">
            <AdminBlockEmpty className="min-h-48" />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {posts.slice(0, 3).map((post) => (
              <Card
                key={post.slug}
                className="transition-colors hover:border-primary/10"
              >
                <CardContent className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <Link
                      href={`/admin/posts/edit?slug=${encodeURIComponent(
                        post.slug
                      )}`}
                      className="block truncate font-medium transition-colors hover:text-primary"
                    >
                      {post.title}
                    </Link>
                    <p className="mt-1 text-sm text-muted-foreground">
                      <FormattedDate date={post.date} month="short" /> ·{" "}
                      {t("post.minRead")(post.readingTime)}
                      {post.draft && (
                        // Same amber pill as the posts table so drafts read
                        // identically on both admin surfaces.
                        <Badge className="ml-2 bg-amber-100 text-amber-700 hover:bg-amber-100 dark:bg-amber-900/30 dark:text-amber-400">
                          {t("admin.draft")}
                        </Badge>
                      )}
                      {!post.draft && isScheduled(post.publishAt) && (
                        <span className="ml-2 font-medium text-sky-600">
                          {t("admin.statusScheduled")}
                        </span>
                      )}
                    </p>
                  </div>
                  <Link
                    href={`/admin/posts/edit?slug=${encodeURIComponent(
                      post.slug
                    )}`}
                    className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-sm font-medium transition-all hover:bg-muted"
                  >
                    {t("admin.edit")}
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

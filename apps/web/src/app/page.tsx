import Link from "next/link"
import { ArrowRight, FileText } from "lucide-react"
import {
  getPublishedPosts,
  getPublishedCount,
  getHomepageLatestPosts,
} from "@zlog/database"
import { HeroSection } from "@/components/blog/hero-section"
import { FeaturedPostCard } from "@/components/blog/featured-post-card"
import { PostCard } from "@/components/blog/post-card"
import { Trans } from "@/components/layout/trans"
import { EmptyState } from "@/components/ui/empty-state"

/** 线上 ISR：内容变更最长 10 分钟生效——每次重渲染都要整页重跑，60s 窗口会吃满
 *  Vercel Hobby 的 Fluid Active CPU；后台写入会 revalidatePath 即时失效，
 *  只有直写 Turso 的桌面同步要等窗口。桌面 standalone 构建注入 force-dynamic，
 *  优先级更高、每请求实时，不受此影响。 */
export const revalidate = 600

/** How many cards the home page shows: 1 featured + this many in the grid. */
const LATEST_GRID_COUNT = 6

export default async function HomePage() {
  // Featured stays newest-by-date; Latest is pin-aware and excludes Featured
  // in SQL so the unpinned-slot reserve still fills after dedupe (a parallel
  // over-fetch + JS filter could leave six pins and zero unpinned when the
  // reserved slot was the featured post itself).
  const [featuredList, postCount] = await Promise.all([
    getPublishedPosts(1),
    getPublishedCount(),
  ])
  const featured = featuredList[0]
  const latest = featured
    ? await getHomepageLatestPosts(LATEST_GRID_COUNT, featured.slug)
    : []

  return (
    <div className="min-h-[calc(100vh-var(--header-h))]">
      <HeroSection postCount={postCount} />

      <section
        id="post-feed"
        className="container mx-auto max-w-5xl scroll-mt-[var(--header-h)] px-4 py-8 md:py-12 2xl:max-w-7xl"
      >
        {!featured ? (
          <EmptyState
            size="lg"
            titleAs="h2"
            className="animate-in fade-in duration-500"
            icon={<FileText size={32} className="text-muted-foreground" />}
            title={<Trans k="site.noPosts" />}
            description={<Trans k="site.noPostsDesc" />}
          />
        ) : (
          <>
            {/* Newest-by-date editorial spotlight (pins do not affect this) */}
            <FeaturedPostCard post={featured} />

            {latest.length > 0 && (
              <>
                <div className="mb-6 mt-10 flex items-end justify-between gap-4 md:mt-14">
                  <h2 className="text-xl font-bold tracking-tight md:text-2xl">
                    <Trans k="site.latestPosts" />
                  </h2>
                  <Link
                    href="/archive"
                    className="group inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-primary"
                  >
                    <Trans k="site.viewAll" />
                    <ArrowRight
                      size={15}
                      className="transition-transform duration-200 group-hover:translate-x-0.5"
                    />
                  </Link>
                </div>

                <div className="grid gap-5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3 [&>div]:h-full">
                  {latest.map((post, index) => (
                    <div
                      key={post.slug}
                      className="h-full animate-in fade-in slide-in-from-bottom-4"
                      style={{
                        animationDuration: "500ms",
                        animationDelay: `${index * 80}ms`,
                        animationFillMode: "both",
                      }}
                    >
                      <PostCard post={post} showPinBadge />
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </section>
    </div>
  )
}

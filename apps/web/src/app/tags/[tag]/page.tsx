import { notFound, permanentRedirect } from "next/navigation"
import { type Metadata } from "next"
import Link from "next/link"
import { getPostsByTag, getAllTags } from "@zlog/database"
import { PostCard } from "@/components/blog/post-card"
import { Trans } from "@/components/layout/trans"
import { PageHeader } from "@/components/layout/page-header"
import { PageHeaderDecor } from "@/components/layout/page-header-decor"
import { Container } from "@/components/ui/container"
import { defaultLocale, t } from "@/lib/i18n"
import { isSeriesTag, seriesName } from "@/lib/series"
import { EmptyState } from "@/components/ui/empty-state"
import { skipStaticParamsAtBuild } from "@/lib/build-mode"

/** 线上 ISR：内容变更最长 10 分钟生效——每次重渲染都要整页重跑，60s 窗口会吃满
 *  Vercel Hobby 的 Fluid Active CPU；后台写入会 revalidatePath 即时失效，
 *  只有直写 Turso 的桌面同步要等窗口。桌面 standalone 构建注入 force-dynamic，
 *  优先级更高、每请求实时，不受此影响。 */
export const revalidate = 600

interface TagPageProps {
  params: Promise<{ tag: string }>
}

export async function generateStaticParams() {
  // 构建期无可用数据库：不枚举静态路径，运行时按需渲染
  // （force-dynamic 不跳过 generateStaticParams，Task 12 CI 实测）
  if (skipStaticParamsAtBuild()) return []
  const tags = await getAllTags()
  // 系列 tag 同样生成静态路径：预渲染时页面里的 permanentRedirect 会被
  // 导出成跳转 HTML（与 category/[name] 同款兜底），否则导出构建里旧的
  // /tags/series-* 链接会落到 404.html。运行时构建由 next.config 的
  // redirects 先行处理，不经过页面。
  // 导出构建要求动态路由至少产出一个路径（空数组会被判 "missing
  // generateStaticParams()"，Next 16 实测判定条件是参数个数而非函数
  // 是否存在）；一个 tag 都没有时给占位——该路径预渲染为 notFound 的
  // 404 内容页。
  if (tags.length === 0) return [{ tag: "_" }]
  return tags.map((tag) => ({ tag }))
}

export async function generateMetadata({
  params,
}: TagPageProps): Promise<Metadata> {
  const { tag } = await params
  const decodedTag = decodeURIComponent(tag)
  const titleFn = t(defaultLocale, "site.postsTagged") as (tag: string) => string
  const descFn = t(defaultLocale, "site.postsTaggedDesc") as (tag: string) => string
  return {
    title: titleFn(decodedTag),
    description: descFn(decodedTag),
  }
}

export default async function TagPage({ params }: TagPageProps) {
  const { tag } = await params
  const decodedTag = decodeURIComponent(tag)

  // 系列 tag 有专门的连载视图——永久重定向（tag 名 → 系列页映射稳定）。
  if (isSeriesTag(decodedTag)) {
    permanentRedirect(
      `/series/${encodeURIComponent(seriesName(decodedTag).toLowerCase())}`
    )
  }

  const allTags = await getAllTags()

  if (!allTags.some((t) => t.toLowerCase() === decodedTag.toLowerCase())) {
    notFound()
  }

  // 标签云不含系列 tag（它是系列入口的元数据，不是可浏览标签）。
  const visibleTags = allTags.filter((t) => !isSeriesTag(t))

  const posts = await getPostsByTag(decodedTag)

  return (
    <div className="min-h-[calc(100vh-var(--header-h))]">
      <PageHeader
        breadcrumb={[
          { href: "/", label: <Trans k="site.home" /> },
          { href: "/", label: <Trans k="site.topics" /> },
          { href: `/tags/${encodeURIComponent(decodedTag.toLowerCase())}`, label: `#${decodedTag}` },
        ]}
        title={
          <>
            <span className="text-primary">#</span>
            {decodedTag}
          </>
        }
        description={<Trans k="site.postsCount" args={[posts.length]} />}
        decor={<PageHeaderDecor variant="tags" label={decodedTag} />}
      />

      {/* Tags bar */}
      <Container size="sm">
        <div className="flex flex-wrap items-center gap-2">
          {visibleTags.map((t) => {
            const isActive = t.toLowerCase() === decodedTag.toLowerCase()
            return (
              <Link
                key={t}
                href={`/tags/${encodeURIComponent(t.toLowerCase())}`}
                className={`inline-flex items-center px-3 py-1 rounded-full border text-xs font-medium capitalize transition-all ${
                  isActive
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card text-muted-foreground hover:text-foreground hover:border-primary/30 hover:bg-primary/5"
                }`}
              >
                {t}
              </Link>
            )
          })}
        </div>
      </Container>

      {/* Posts */}
      <Container className="pb-16">
        {posts.length === 0 ? (
          <EmptyState
            size="lg"
            titleAs="h2"
            title={<Trans k="site.noMatchPosts" />}
            description={<Trans k="site.noMatchPostsDesc" args={[decodedTag]} />}
          />
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {posts.map((post, index) => (
              <div
                key={post.slug}
                className="animate-in fade-in slide-in-from-bottom-4"
                style={{
                  animationDuration: "500ms",
                  animationDelay: `${index * 80}ms`,
                  animationFillMode: "both",
                }}
              >
                <PostCard post={post} />
              </div>
            ))}
          </div>
        )}
      </Container>
    </div>
  )
}

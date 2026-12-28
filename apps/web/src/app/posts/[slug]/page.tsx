import { notFound } from "next/navigation"
import { type Metadata } from "next"
import Link from "next/link"
import { getPostBySlug, getPublishedPosts } from "@zlog/database"
import { getSiteConfig } from "@/lib/get-site-config"
import { defaultLocale, t } from "@/lib/i18n"
import { MDXRenderer } from "@/components/blog/mdx-renderer"
import { TagBadge } from "@/components/blog/tag-badge"
import { ReadingProgress } from "@/components/blog/reading-progress"
import { ArticleToc } from "@/components/blog/article-toc"
import { extractTocHeadings } from "@/lib/toc"
import { FormattedDate } from "@/components/blog/formatted-date"
import { Container } from "@/components/ui/container"
import { ShareMenu } from "@/components/blog/share-menu"
import { CommentSection } from "@/components/blog/comment-section"
import { BandDissolve, BannerArt, pageBannerMinClass } from "@/components/layout/banner-art"
import { cn } from "@/lib/utils"
import { Trans } from "@/components/layout/trans"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Calendar, ChevronLeft, ChevronRight, Clock, Layers } from "lucide-react"
import { rankRelatedPosts } from "@/lib/related"
import { buildSeriesNav, publicTags, sameSeries } from "@/lib/series"
import { POST_PROSE_CLASSES } from "@/lib/prose"
import { skipStaticParamsAtBuild } from "@/lib/build-mode"
import { isDesktopBuild } from "@/lib/desktop"
import {
  ArticleSidebar,
  type ArticleSidebarSeries,
} from "@/components/desktop/article-sidebar"

/** 线上 ISR：内容变更最长 10 分钟生效——每次重渲染都要重跑 MDX 编译，60s 窗口
 *  会吃满 Vercel Hobby 的 Fluid Active CPU；后台写入会 revalidatePath 即时失效，
 *  只有直写 Turso 的桌面同步要等窗口。桌面 standalone 构建注入 force-dynamic，
 *  优先级更高、每请求实时，不受此影响。 */
export const revalidate = 600

interface PostPageProps {
  params: Promise<{ slug: string }>
}

export async function generateStaticParams() {
  // 构建期无可用数据库：不枚举静态路径，运行时按需渲染
  // （force-dynamic 不跳过 generateStaticParams，Task 12 CI 实测）
  if (skipStaticParamsAtBuild()) return []
  const posts = await getPublishedPosts()
  return posts.map((post) => ({ slug: post.slug }))
}

export async function generateMetadata({
  params,
}: PostPageProps): Promise<Metadata> {
  const { slug } = await params
  const [post, site] = await Promise.all([
    getPostBySlug(slug),
    getSiteConfig(),
  ])
  if (!post) return { title: t(defaultLocale, "site.notFound") as string }

  const ogImageUrl = (path: string) =>
    path.startsWith("http") ? path : `${site.siteUrl}${path}`

  // A real cover beats a generated card; posts without one get a
  // per-post card (title, date, reading time, tags) from /api/og — which
  // only exists on the server build. The static export (GitHub Pages
  // mirror) has no route handlers, so there it falls back to the
  // site-wide OG image instead of linking a 404.
  const postImage = post.cover
    ? ogImageUrl(post.cover)
    : process.env.NEXT_EXPORT === "true"
      ? `${site.siteUrl}${site.ogImage}`
      : `${site.siteUrl}/api/og/${post.slug}`

  return {
    title: post.title,
    description: post.description,
    openGraph: {
      title: post.title,
      description: post.description,
      type: "article",
      publishedTime: post.date,
      modifiedTime: post.updated,
      tags: post.tags,
      images: [
        {
          url: postImage,
          width: 1200,
          height: 630,
          alt: post.title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: post.title,
      description: post.description,
      images: [postImage],
    },
  }
}

export default async function PostPage({ params }: PostPageProps) {
  const { slug } = await params
  const [post, site] = await Promise.all([
    getPostBySlug(slug),
    getSiteConfig(),
  ])

  if (!post || post.draft || !post.visible) notFound()

  // 分享卡二维码用规范地址：桌面壳/本地预览下扫出来也指向线上文章
  const shareUrl = `${site.siteUrl}/posts/${encodeURIComponent(post.slug)}`

  // 相关推荐与系列导航共用同一份已发布列表；相关推荐排除同系列
  // （系列成员有自己的上下篇导航，不占推荐位）。
  const allPosts = await getPublishedPosts()
  const seriesNav = buildSeriesNav(allPosts, slug)
  const relatedPosts = rankRelatedPosts(
    post,
    allPosts.filter((candidate) => !sameSeries(candidate.tags, post.tags)),
    3
  )

  // 时间相邻文章（列表按日期倒序）：上一篇 = 更早发布，下一篇 = 更新发布
  const postIndex = allPosts.findIndex((candidate) => candidate.slug === slug)
  const olderPost = postIndex >= 0 ? (allPosts[postIndex + 1] ?? null) : null
  const newerPost = postIndex > 0 ? allPosts[postIndex - 1] : null

  // 桌面阅读壳：系列信息移入侧栏，正文头部不再重复一条横幅
  const desktop = isDesktopBuild()
  // 目录首帧用服务端提取的标题占位，水合后由 ArticleToc 换成 DOM 收集结果
  const tocHeadings = extractTocHeadings(post.content)
  const sidebarSeries: ArticleSidebarSeries | null = seriesNav
    ? {
        name: seriesNav.name,
        position: seriesNav.position,
        total: seriesNav.total,
        posts: seriesNav.posts.map((item) => ({
          slug: item.slug,
          title: item.title,
        })),
        prev: seriesNav.prev
          ? { slug: seriesNav.prev.slug, title: seriesNav.prev.title }
          : null,
        next: seriesNav.next
          ? { slug: seriesNav.next.slug, title: seriesNav.next.title }
          : null,
      }
    : null

  return (
    <>
      <ReadingProgress />
      {desktop && (
        <ArticleSidebar currentSlug={slug} series={sidebarSeries} />
      )}

      <article className="min-h-screen">
        {/* Hero Header */}
        <header
          className={cn(
            "relative flex flex-col overflow-hidden bg-band",
            pageBannerMinClass
          )}
        >
          {post.cover ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={post.cover}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-band via-band/55 to-band/25" />
              <BandDissolve />
            </>
          ) : (
            <BannerArt />
          )}

          <Container className="relative flex flex-1 flex-col justify-center py-12 md:py-16">
            {/* Breadcrumb */}
            <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-8 animate-in fade-in slide-in-from-top-2 duration-500">
              <Link
                href="/"
                className="hover:text-foreground transition-colors"
              >
                <Trans k="site.home" />
              </Link>
              <span className="opacity-40">/</span>
              <span className="text-foreground/70 truncate max-w-[200px]">
                {post.title}
              </span>
            </nav>

            {/* Title */}
            <h1 className="text-3xl md:text-4xl lg:text-5xl font-bold tracking-tight mb-6 leading-[1.15] animate-in fade-in slide-in-from-bottom-4 duration-500">
              {post.title}
            </h1>

            {/* Description */}
            {post.description && (
              <p className="text-lg md:text-xl text-muted-foreground leading-relaxed mb-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
                {post.description}
              </p>
            )}

            {/* Author & Meta */}
            <div className="flex flex-wrap items-center gap-4 md:gap-6 text-sm text-muted-foreground animate-in fade-in duration-700">
              <div className="flex items-center gap-3">
                <Avatar className="size-10 ring-2 ring-border">
                  {/* Same gradient tile as the admin sidebar's avatar. */}
                  <AvatarFallback className="bg-gradient-to-br from-primary/30 via-primary/20 to-primary/5 text-primary font-semibold text-sm">
                    {(site.author.name || "?").charAt(0).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <p className="font-medium text-foreground">
                    {site.author.name}
                  </p>
                  <div className="flex items-center gap-1.5 text-xs">
                    <Calendar size={12} />
                    <FormattedDate date={post.date} />
                    <span className="opacity-40">·</span>
                    <Clock size={12} />
                    <span>
                      <Trans k="post.minRead" args={[post.readingTime]} />
                    </span>
                  </div>
                </div>
              </div>

              {/* Tags（系列 tag 是元数据，单独走系列入口，不混在标签行） */}
              {publicTags(post.tags).length > 0 && (
                <>
                  <span className="hidden md:block opacity-20">|</span>
                  <div className="flex flex-wrap gap-1.5">
                    {publicTags(post.tags).map((tag) => (
                      <TagBadge
                        key={tag}
                        tag={tag}
                        href={`/tags/${encodeURIComponent(tag.toLowerCase())}`}
                      />
                    ))}
                  </div>
                </>
              )}

              {/* Share */}
              <div className="ml-auto flex items-center gap-1">
                <ShareMenu
                  url={shareUrl}
                  path={`/posts/${encodeURIComponent(post.slug)}`}
                  slug={post.slug}
                  title={post.title}
                  date={post.date}
                />
              </div>
            </div>
          </Container>
        </header>

        {/* Content — 桌面端头图已经很高，正文容器收窄上留白。
            文章尾部模块间距统一 48：底距交给下一个模块（评论 / 上下篇）的间距接管 */}
        <Container
          size="md"
          className={cn(
            "article-body",
            desktop ? "pt-6 pb-12 md:pt-8 md:pb-12" : "pt-12 pb-0 md:pt-16 md:pb-0"
          )}
        >
          <div className="article-body-grid">
            <ArticleToc key={post.slug} slug={post.slug} initialHeadings={tocHeadings} />
            <div className="article-body-content">
              {seriesNav && !desktop && (
                <div className="mb-8 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border bg-card/60 px-4 py-3">
                  <Link
                    href={`/series/${encodeURIComponent(seriesNav.name.toLowerCase())}`}
                    className="inline-flex min-w-0 items-center gap-1.5 text-sm font-medium text-primary hover:underline"
                  >
                    <Layers size={14} className="shrink-0" />
                    <span className="shrink-0">
                      <Trans k="post.seriesLabel" />
                    </span>
                    <span className="truncate font-semibold text-foreground">
                      {seriesNav.name}
                    </span>
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    <Trans
                      k="post.seriesPosition"
                      args={[seriesNav.position, seriesNav.total]}
                    />
                  </span>
                  <div className="ml-auto flex items-center gap-2">
                    {seriesNav.prev && (
                      <Link
                        href={`/posts/${encodeURIComponent(seriesNav.prev.slug)}`}
                        title={seriesNav.prev.title}
                        className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-foreground"
                      >
                        <ChevronLeft size={12} />
                        <Trans k="post.seriesPrev" />
                      </Link>
                    )}
                    {seriesNav.next && (
                      <Link
                        href={`/posts/${encodeURIComponent(seriesNav.next.slug)}`}
                        title={seriesNav.next.title}
                        className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-foreground"
                      >
                        <Trans k="post.seriesNext" />
                        <ChevronRight size={12} />
                      </Link>
                    )}
                  </div>
                </div>
              )}

              <div className={POST_PROSE_CLASSES} data-post-content>
                <MDXRenderer post={post} />
              </div>

              {/* Post Footer */}
              <div className="my-12 rounded-2xl border bg-card p-5 md:p-6">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex flex-col gap-3">
                    {publicTags(post.tags).length > 0 && (
                      <>
                        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground/80">
                          <Trans k="post.tagsLabel" />
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {publicTags(post.tags).map((tag) => (
                            <TagBadge
                              key={tag}
                              tag={tag}
                              href={`/tags/${encodeURIComponent(tag.toLowerCase())}`}
                              className="bg-muted/50 text-foreground hover:bg-muted"
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2 sm:pt-6">
                    <ShareMenu
                      url={shareUrl}
                      path={`/posts/${encodeURIComponent(post.slug)}`}
                      slug={post.slug}
                      title={post.title}
                      date={post.date}
                    />
                  </div>
                </div>
              </div>

              {/* 桌面端没有评论模块，底部用时间相邻文章承接阅读动线 */}
              {desktop && (olderPost || newerPost) && (
                <nav
                  aria-label={t(defaultLocale, "post.postNav") as string}
                  className="grid gap-3 sm:grid-cols-2"
                >
                  {olderPost && (
                    <Link
                      href={`/posts/${encodeURIComponent(olderPost.slug)}`}
                      className="group flex min-w-0 flex-col gap-1.5 rounded-2xl border bg-card p-5 transition-all hover:border-primary/20 hover:shadow-md hover:shadow-foreground/[0.04]"
                    >
                      <span className="inline-flex items-center gap-1 text-xs font-medium uppercase tracking-wider text-muted-foreground/80">
                        <ChevronLeft size={12} />
                        {t(defaultLocale, "post.prevPost")}
                      </span>
                      <span className="max-w-full truncate font-medium transition-colors group-hover:text-primary">
                        {olderPost.title}
                      </span>
                    </Link>
                  )}
                  {newerPost && (
                    <Link
                      href={`/posts/${encodeURIComponent(newerPost.slug)}`}
                      className={cn(
                        "group flex min-w-0 flex-col gap-1.5 rounded-2xl border bg-card p-5 transition-all hover:border-primary/20 hover:shadow-md hover:shadow-foreground/[0.04] sm:items-end",
                        !olderPost && "sm:col-start-2"
                      )}
                    >
                      <span className="inline-flex items-center gap-1 text-xs font-medium uppercase tracking-wider text-muted-foreground/80">
                        {t(defaultLocale, "post.nextPost")}
                        <ChevronRight size={12} />
                      </span>
                      <span className="max-w-full truncate font-medium transition-colors group-hover:text-primary">
                        {newerPost.title}
                      </span>
                    </Link>
                  )}
                </nav>
              )}
            </div>
          </div>
        </Container>

        {/* 评论是 web 页面的互动模块：桌面阅读壳不渲染，也不再发评论请求 */}
        {!desktop && <CommentSection slug={post.slug} />}

        {/* Related Posts */}
        {relatedPosts.length > 0 && (
          <section className="border-t bg-gradient-to-b from-muted/20 to-background">
            <Container className="py-12">
              <h2 className="text-2xl font-bold mb-8">
                <Trans k="post.relatedPosts" />
              </h2>
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {relatedPosts.map((rp) => (
                  <Link
                    key={rp.slug}
                    href={`/posts/${encodeURIComponent(rp.slug)}`}
                    className="group flex flex-col rounded-2xl border bg-card p-5 hover:border-primary/20 hover:shadow-md hover:shadow-foreground/[0.04] transition-all"
                  >
                    <h3 className="font-semibold mb-2 group-hover:text-primary transition-colors line-clamp-2">
                      {rp.title}
                    </h3>
                    <p className="text-sm text-muted-foreground line-clamp-2 mb-4">
                      {rp.description}
                    </p>
                    <p className="mt-auto text-xs text-muted-foreground/80 flex items-center gap-1.5">
                      <Calendar size={10} />
                      <FormattedDate date={rp.date} month="short" />
                      <span>·</span>
                      <Clock size={10} />
                      <Trans k="post.minRead" args={[rp.readingTime]} />
                    </p>
                  </Link>
                ))}
              </div>
            </Container>
          </section>
        )}

        {/* Back to the full article index — 上间距由上一模块的底部 48 提供 */}
        <div className="pb-12 text-center">
          <Link
            href="/archive"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <Trans k="site.backToPosts" />
          </Link>
        </div>
      </article>
    </>
  )
}

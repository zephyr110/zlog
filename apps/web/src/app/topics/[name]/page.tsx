import { notFound } from "next/navigation"
import { type Metadata } from "next"
import Link from "next/link"
import { getPostsByCategory, getAllTags } from "@zlog/database"
import { PostCard } from "@/components/blog/post-card"
import { Container } from "@/components/ui/container"
import { PageHeader } from "@/components/layout/page-header"
import { PageHeaderDecor } from "@/components/layout/page-header-decor"
import { Trans } from "@/components/layout/trans"
import { LocalizedText } from "@/components/layout/localized-text"
import { defaultLocale, t } from "@/lib/i18n"
import {
  findCategoryDef,
  localizedCategoryDesc,
  localizedCategoryLabel,
} from "@/lib/categories"
import { CategoryIcon } from "@/lib/category-icons"
import { getSiteConfig } from "@/lib/get-site-config"
import { EmptyState } from "@/components/ui/empty-state"

/** 线上 ISR：内容变更最长 60s 后自动重新生成（桌面 standalone 构建注入
 *  force-dynamic，优先级更高、每请求实时，不受此影响）。 */
export const revalidate = 60

interface CategoryPageProps {
  params: Promise<{ name: string }>
}

export async function generateStaticParams() {
  // 静态导出只在构建时生成当前配置里的分类；新增分类需下次构建才可直达。
  const site = await getSiteConfig()
  return site.navCategories.map((def) => ({ name: def.key }))
}

export async function generateMetadata({
  params,
}: CategoryPageProps): Promise<Metadata> {
  const { name } = await params
  const site = await getSiteConfig()
  const def = findCategoryDef(name, site.navCategories)
  if (!def) return { title: t(defaultLocale, "site.notFound") as string }
  return {
    title: localizedCategoryLabel(def, defaultLocale),
    description: localizedCategoryDesc(def, defaultLocale),
  }
}

export default async function CategoryPage({ params }: CategoryPageProps) {
  const { name } = await params
  const site = await getSiteConfig()
  const def = findCategoryDef(name, site.navCategories)
  if (!def) notFound()

  const [posts, allTags] = await Promise.all([
    getPostsByCategory(name),
    getAllTags(),
  ])

  const subTags = allTags
    .filter((t) => t.startsWith(name + "-"))
    .sort()

  return (
    <div className="min-h-[calc(100vh-var(--header-h))]">
      <PageHeader
        breadcrumb={[
          { href: "/", label: <Trans k="site.home" /> },
          {
            href: `/topics/${encodeURIComponent(name)}`,
            label: <LocalizedText zh={def.labelZh} en={def.labelEn} />,
          },
        ]}
        icon={<CategoryIcon name={def.icon} size={24} />}
        title={<LocalizedText zh={def.labelZh} en={def.labelEn} />}
        description={
          <LocalizedText zh={def.descZh} en={def.descEn} />
        }
        decor={
          <PageHeaderDecor
            variant="topics"
            icon={<CategoryIcon name={def.icon} size={24} />}
          />
        }
      >
        <div className="mt-4 flex items-center gap-4 text-sm text-muted-foreground">
          <span>
            <Trans k="site.postsCount" args={[posts.length]} />
          </span>
          {subTags.length > 0 && (
            <span>
              <Trans k="category.tagsCount" args={[subTags.length]} />
            </span>
          )}
        </div>
      </PageHeader>

      <Container size="sm" className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {site.navCategories.map((item) => {
            const isActive = item.key === name
            return (
              <Link
                key={item.key}
                href={`/topics/${encodeURIComponent(item.key)}`}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-all ${
                  isActive
                    ? "bg-primary text-primary-foreground border-primary shadow-sm shadow-primary/10"
                    : "bg-card text-muted-foreground hover:text-foreground hover:border-primary/25 hover:bg-primary/[0.04]"
                }`}
              >
                <LocalizedText zh={item.labelZh} en={item.labelEn} />
              </Link>
            )
          })}
        </div>

        {subTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground/60 mr-1">
              <Trans k="category.tagsLabel" />
            </span>
            {subTags.map((st) => {
              const short = st.slice(name.length + 1)
              return (
                <Link
                  key={st}
                  href={`/tags/${encodeURIComponent(st)}`}
                  className="inline-flex items-center px-2 py-0.5 rounded-md bg-muted/50 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors font-mono capitalize"
                >
                  {short}
                </Link>
              )
            })}
          </div>
        )}
      </Container>

      <Container className="pb-16">
        {posts.length === 0 ? (
          <EmptyState
            size="lg"
            titleAs="h2"
            icon={
              <CategoryIcon
                name={def.icon}
                size={28}
                className="text-muted-foreground/50"
              />
            }
            iconClassName="size-16 mb-4"
            titleClassName="text-xl"
            title={<Trans k="category.empty" />}
            description={
              <span className="text-sm max-w-sm inline-block">
                <Trans k="category.emptyDesc" />
              </span>
            }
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

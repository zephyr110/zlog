import { type Metadata } from "next"
import { notFound } from "next/navigation"
import { Radar } from "lucide-react"
import { listAiRadarDigests } from "@zlog/database"
import { getSiteConfig } from "@/lib/get-site-config"
import { shanghaiDateString } from "@/lib/ai-radar/dates"
import {
  AI_DIGEST_PAGE_SIZE,
  paginatePublicDigests,
} from "@/lib/ai-radar/public-digest"
import { AiDigestFeed } from "./ai-digest-feed"
import { PageHeader } from "@/components/layout/page-header"
import { PageHeaderDecor } from "@/components/layout/page-header-decor"
import { EmptyState } from "@/components/ui/empty-state"
import { Trans } from "@/components/layout/trans"
import { defaultLocale, t } from "@/lib/i18n"

/** 线上 ISR：摘要生成后最长 10 分钟生效（60s 窗口会吃满 Vercel Hobby 的 Fluid
 *  Active CPU；AI 写入会 revalidatePath("/ai") 即时失效）。桌面 standalone 构建注入
 *  force-dynamic，每请求实时，不受此影响。 */
export const revalidate = 600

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
  // 初始只加载最近 7 天；多取 1 行判断是否还有更早的，交给客户端滚动分页
  const rows = await listAiRadarDigests(AI_DIGEST_PAGE_SIZE + 1)
  const { digests, nextBefore } = paginatePublicDigests(rows)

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
          <AiDigestFeed
            initialDigests={digests}
            initialNextBefore={nextBefore}
            today={shanghaiDateString(new Date())}
          />
        )}
      </div>
    </div>
  )
}

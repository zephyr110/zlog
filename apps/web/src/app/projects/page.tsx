import { type Metadata } from "next"
import { notFound } from "next/navigation"
import { FolderGit2 } from "lucide-react"
import { listVisibleProjects } from "@zlog/database"
import { getSiteConfig } from "@/lib/get-site-config"
import { PageHeader } from "@/components/layout/page-header"
import { PageHeaderDecor } from "@/components/layout/page-header-decor"
import { ProjectCard } from "@/components/blog/project-card"
import { EmptyState } from "@/components/ui/empty-state"
import { Trans } from "@/components/layout/trans"
import { defaultLocale, t } from "@/lib/i18n"

/** 线上 ISR：内容变更最长 10 分钟生效——每次重渲染都要整页重跑，60s 窗口会吃满
 *  Vercel Hobby 的 Fluid Active CPU；后台写入会 revalidatePath 即时失效，
 *  只有直写 Turso 的桌面同步要等窗口。桌面 standalone 构建注入 force-dynamic，
 *  优先级更高、每请求实时，不受此影响。 */
export const revalidate = 600

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSiteConfig()
  if (!site.projectsEnabled) {
    return { title: t(defaultLocale, "site.notFound") as string }
  }
  return {
    title: t(defaultLocale, "projects.title"),
    description: t(defaultLocale, "projects.description"),
  }
}

export default async function ProjectsPage() {
  const site = await getSiteConfig()
  // 总开关关闭：页面不产出（静态导出时该路径输出 404 内容），
  // 导航也无入口。
  if (!site.projectsEnabled) notFound()
  const projects = await listVisibleProjects()

  return (
    <div className="min-h-[calc(100vh-var(--header-h))]">
      <PageHeader
        breadcrumb={[
          { href: "/", label: <Trans k="site.home" /> },
          { href: "/projects", label: <Trans k="projects.title" /> },
        ]}
        icon={<FolderGit2 size={22} />}
        title={<Trans k="projects.title" />}
        description={<Trans k="projects.description" />}
        decor={<PageHeaderDecor variant="projects" />}
      />

      <div className="container mx-auto max-w-5xl px-4 py-12 md:py-16 2xl:max-w-7xl">
        {projects.length === 0 ? (
          <EmptyState
            size="lg"
            titleAs="h2"
            icon={<FolderGit2 className="size-8" />}
            title={<Trans k="projects.empty" />}
            description={<Trans k="projects.emptyHint" />}
          />
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
              <ProjectCard key={project.id} project={project} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

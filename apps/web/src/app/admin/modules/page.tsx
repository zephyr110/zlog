"use client"

import { Suspense, useEffect, useState } from "react"
import { useSearchParams } from "next/navigation"
import { FolderGit2, FolderTree, Radar, Sparkles, UserRound } from "lucide-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { NavigationSettings } from "@/components/admin/navigation-settings"
import { ProjectsSettings } from "@/components/admin/projects-settings"
import { AboutSettings } from "@/components/admin/about-settings"
import { GitWrappedSettings } from "@/components/admin/git-wrapped-settings"
import { AiRadarSettings } from "@/components/admin/ai-radar-settings"
import { useT } from "@/components/layout/trans"

const MODULE_TABS = ["navigation", "projects", "about", "wrapped", "ai"] as const
type ModuleTab = (typeof MODULE_TABS)[number]

function isModuleTab(value: string | null): value is ModuleTab {
  return value !== null && (MODULE_TABS as readonly string[]).includes(value)
}

function AdminModulesContent() {
  const { t } = useT()
  const searchParams = useSearchParams()
  const requestedTab = searchParams.get("tab")
  const [tab, setTab] = useState<ModuleTab>("navigation")

  // URL 是页签的唯一来源：旧 /admin/projects 跳转、命令面板深链、浏览器
  // 前进/后退都靠它；切页签时写回（replace，不让每次切换都堆历史记录）。
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 同步外部 URL，用户切页签不触发
    setTab(isModuleTab(requestedTab) ? requestedTab : "navigation")
  }, [requestedTab])

  function handleTabChange(value: string) {
    const next = value as ModuleTab
    setTab(next)
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}?tab=${next}`
    )
  }

  const tabs = [
    {
      value: "navigation" as const,
      label: t("admin.navigation"),
      icon: FolderTree,
    },
    {
      value: "projects" as const,
      label: t("admin.projectsPage"),
      icon: FolderGit2,
    },
    {
      value: "about" as const,
      label: t("admin.aboutPage"),
      icon: UserRound,
    },
    {
      value: "wrapped" as const,
      label: t("admin.gitWrappedTitle"),
      icon: Sparkles,
    },
    {
      value: "ai" as const,
      label: t("admin.aiRadarPage"),
      icon: Radar,
    },
  ]

  return (
    <div className="flex flex-1 flex-col gap-6">
      <Tabs value={tab} onValueChange={handleTabChange} className="gap-6">
        {/* 窄屏放不下全部页签：条内横向滚动，避免把页面撑出横向滚动条。 */}
        <TabsList
          aria-label={t("admin.moduleSettings") as string}
          className="max-w-full justify-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {tabs.map(({ value, label, icon: Icon }) => (
            <TabsTrigger key={value} value={value} className="px-3">
              <Icon size={16} />
              {label as string}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="navigation" keepMounted>
          <NavigationSettings active={tab === "navigation"} />
        </TabsContent>
        <TabsContent value="projects" keepMounted>
          <ProjectsSettings active={tab === "projects"} />
        </TabsContent>
        <TabsContent value="about" keepMounted>
          <AboutSettings active={tab === "about"} />
        </TabsContent>
        <TabsContent value="wrapped" keepMounted>
          <GitWrappedSettings active={tab === "wrapped"} />
        </TabsContent>
        <TabsContent value="ai" keepMounted>
          <AiRadarSettings active={tab === "ai"} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

export default function AdminModulesPage() {
  // useSearchParams 在静态页需要 Suspense 边界。
  return (
    <Suspense fallback={null}>
      <AdminModulesContent />
    </Suspense>
  )
}

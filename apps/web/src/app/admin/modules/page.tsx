"use client"

import { useState } from "react"
import { FolderTree, Sparkles, UserRound } from "lucide-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { NavigationSettings } from "@/components/admin/navigation-settings"
import { AboutSettings } from "@/components/admin/about-settings"
import { GitWrappedSettings } from "@/components/admin/git-wrapped-settings"
import { useT } from "@/components/layout/trans"

type ModuleTab = "navigation" | "about" | "wrapped"

/** 模块配置：收纳各页面独立的模块级配置（全局配置仍在设置弹窗）。 */
export default function AdminModulesPage() {
  const { t } = useT()
  const [tab, setTab] = useState<ModuleTab>("navigation")

  const tabs = [
    {
      value: "navigation" as const,
      label: t("admin.navigation"),
      icon: FolderTree,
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
  ]

  return (
    <div className="flex flex-1 flex-col gap-6">
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as ModuleTab)}
        className="gap-6"
      >
        <TabsList aria-label={t("admin.moduleSettings") as string}>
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
        <TabsContent value="about" keepMounted>
          <AboutSettings active={tab === "about"} />
        </TabsContent>
        <TabsContent value="wrapped" keepMounted>
          <GitWrappedSettings />
        </TabsContent>
      </Tabs>
    </div>
  )
}

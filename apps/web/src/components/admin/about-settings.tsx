"use client"

import { ExternalLink } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { AboutContentForm } from "@/components/admin/about-content-form"
import { HeaderActions } from "@/components/admin/header-actions"
import { useT } from "@/components/layout/trans"

/** /about 正文配置：模块配置面板的「关于页面」页签。 */
export function AboutSettings({ active }: { active: boolean }) {
  const { t } = useT()

  return (
    <div className="flex flex-col gap-6">
      {/* 页签 keepMounted：非激活页签不能把动作按钮投进顶栏。 */}
      {active && (
        <HeaderActions>
          <a
            href="/about"
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "outline" })}
          >
            <ExternalLink size={16} />
            {t("admin.viewAboutPage") as string}
          </a>
        </HeaderActions>
      )}

      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle>{t("admin.aboutPage") as string}</CardTitle>
          <CardDescription>{t("admin.aboutPageDesc") as string}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <AboutContentForm idPrefix="page-about" />
          <p className="text-xs text-muted-foreground">
            {t("admin.aboutPageGlobalHint") as string}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

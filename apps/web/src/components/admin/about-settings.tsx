"use client"

import { ExternalLink } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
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

/** /about 正文配置：模块面板的「关于页面」页签。 */
export function AboutSettings({ active }: { active: boolean }) {
  const { t } = useT()

  return (
    <div className="flex flex-col gap-6">
      {/* 页签 keepMounted：非激活页签不能把动作按钮投进顶栏。 */}
      {active && (
        <HeaderActions>
          <Tooltip>
            <TooltipTrigger
              render={
                <a
                  href="/about"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t("admin.viewAboutPage") as string}
                  className={buttonVariants({ variant: "outline", size: "icon" })}
                >
                  <ExternalLink size={16} />
                </a>
              }
            />
            <TooltipContent>{t("admin.viewAboutPage") as string}</TooltipContent>
          </Tooltip>
        </HeaderActions>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("admin.aboutPage") as string}</CardTitle>
          <CardDescription>{t("admin.aboutPageDesc") as string}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <AboutContentForm idPrefix="page-about" active={active} />
          <p className="text-xs text-muted-foreground">
            {t("admin.aboutPageGlobalHint") as string}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

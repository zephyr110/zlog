"use client"

import { useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"
import { BookOpen, PenLine } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { isDesktopBuild } from "@/lib/desktop"
import { confirmDesktopNavigation } from "@/lib/desktop-commands"
import { useT } from "@/components/layout/trans"

const LAST_WRITING_KEY = "zlog.desktop.lastWritingPath"
const DEFAULT_WRITING_PATH = "/admin/dashboard"

function lastWritingPath(): string {
  try {
    const stored = localStorage.getItem(LAST_WRITING_KEY)
    if (stored) {
      // 编辑页靠 ?slug= 定位；只存路径会把用户打回 /admin/posts
      const url = new URL(stored, "http://localhost")
      const isAdmin =
        url.pathname === "/admin" || url.pathname.startsWith("/admin/")
      if (isAdmin && url.pathname !== "/admin/login") {
        return url.pathname + url.search
      }
    }
  } catch {}
  return DEFAULT_WRITING_PATH
}

/** 主窗口的阅读/写作切换。只在桌面构建渲染；Web 端不出现任何入口。 */
export function DesktopModeSwitch({
  className,
  fullWidth = false,
  compact = false,
}: {
  className?: string
  /** 侧栏/抽屉内使用：两个分段撑满容器 */
  fullWidth?: boolean
  /** 折叠侧栏：竖排、仅图标，标签走 tooltip */
  compact?: boolean
}) {
  const { t } = useT()
  const pathname = usePathname()
  const router = useRouter()

  const writing =
    pathname?.startsWith("/admin") === true && pathname !== "/admin/login"

  // 记住最近停留的后台页面，切回写作模式时回到这里
  useEffect(() => {
    if (!isDesktopBuild() || !writing || !pathname) return
    try {
      localStorage.setItem(LAST_WRITING_KEY, pathname + window.location.search)
    } catch {}
  }, [pathname, writing])

  if (!isDesktopBuild()) return null

  const enterReading = () => {
    if (!writing) return
    if (!confirmDesktopNavigation(t("site.desktopLeaveUnsaved"))) return
    router.push("/")
  }
  const enterWriting = () => {
    if (writing) return
    router.push(lastWritingPath())
  }

  return (
    <div
      role="group"
      aria-label={t("site.desktopMode")}
      className={cn(
        // h-8 matches the admin header's other trailing controls; the
        // segments fill the inner height (32px − border − p-0.5 ≈ 26px).
        "flex items-center gap-0.5 rounded-lg border border-border bg-muted/40 p-0.5",
        compact ? "flex-col" : "h-8",
        fullWidth && "w-full [&>button]:flex-1",
        className
      )}
    >
      <ModeButton
        compact={compact}
        active={!writing}
        icon={<BookOpen size={16} />}
        label={t("site.desktopReading")}
        onClick={enterReading}
      />
      <ModeButton
        compact={compact}
        active={writing}
        icon={<PenLine size={16} />}
        label={t("site.desktopWriting")}
        onClick={enterWriting}
      />
    </div>
  )
}

function ModeButton({
  active,
  icon,
  label,
  onClick,
  compact = false,
}: {
  active: boolean
  icon: React.ReactNode
  label: string
  onClick: () => void
  compact?: boolean
}) {
  const button = (
    <button
      type="button"
      aria-pressed={active}
      aria-label={compact ? label : undefined}
      onClick={onClick}
      className={cn(
        "flex cursor-pointer items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-colors",
        compact ? "size-8 px-0" : "h-full px-2.5",
        active
          ? "bg-background text-foreground shadow-sm"
          : "text-muted-foreground hover:text-foreground"
      )}
    >
      {icon}
      {!compact && label}
    </button>
  )

  return compact ? (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  ) : (
    button
  )
}

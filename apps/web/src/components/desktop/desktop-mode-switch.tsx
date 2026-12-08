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
const LAST_READING_KEY = "zlog.desktop.lastReadingPath"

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

/** 与写作侧对称：切回阅读时回到离开时那一页，而不是总是首页 */
function lastReadingPath(): string {
  try {
    const stored = localStorage.getItem(LAST_READING_KEY)
    if (stored) {
      const url = new URL(stored, "http://localhost")
      const isAdmin =
        url.pathname === "/admin" || url.pathname.startsWith("/admin/")
      if (!isAdmin) return url.pathname + url.search
    }
  } catch {}
  return "/"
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

  // 对称地记住阅读位置；登录页等后台路径不算阅读
  useEffect(() => {
    if (!isDesktopBuild() || writing || !pathname) return
    if (pathname.startsWith("/admin")) return
    try {
      localStorage.setItem(LAST_READING_KEY, pathname + window.location.search)
    } catch {}
  }, [pathname, writing])

  if (!isDesktopBuild()) return null

  const enterReading = () => {
    if (!writing) return
    if (!confirmDesktopNavigation(t("site.desktopLeaveUnsaved"))) return
    router.push(lastReadingPath())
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
        // 展开态 h-8 对齐后台顶栏控件，分段填满内高；收起态与图标栏同为
        // 一列 36px 方块，不再套边框胶囊
        "flex items-center gap-0.5 rounded-lg",
        compact
          ? "flex-col"
          : "h-8 border border-border bg-muted/40 p-0.5",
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
        "flex cursor-pointer items-center justify-center gap-1.5 text-sm font-medium transition-colors",
        compact ? "size-9 rounded-lg px-0" : "h-full rounded-md px-2.5",
        compact
          ? active
            ? "bg-sidebar-accent text-sidebar-foreground"
            : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
          : active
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

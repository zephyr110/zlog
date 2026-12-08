"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Archive,
  FolderGit2,
  House,
  LayoutDashboard,
  Menu,
  PanelLeft,
  Rss,
  Search,
  UserRound,
  UserRoundKey,
  X,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useT } from "@/components/layout/trans"
import { useSiteConfig } from "@/components/layout/site-config-provider"
import { SiteLogo } from "@/components/layout/site-logo"
import { siteLogoSrc, defaultSiteConfig } from "@/lib/site-config"
import { GithubIcon, XIcon } from "@/components/ui/brand-icons"
import { IconButton } from "@/components/ui/icon-button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DesktopModeSwitch } from "@/components/desktop/desktop-mode-switch"
import { SearchInput } from "@/components/layout/search-input"
import { ThemeCycleButton } from "@/components/layout/theme-toggle"
import { LanguageSwitcher } from "@/components/layout/language-switcher"
import { hasAdminSession } from "@/lib/api-client"
import { categoryMeta } from "@/lib/categories"
import type { NavCategory } from "@/lib/nav-links"

type NavItem = {
  href: string
  label: string
  icon: LucideIcon
  active: boolean
}

const SIDEBAR_COLLAPSED_KEY = "zlog.desktop.readingSidebarCollapsed"

/**
 * 桌面客户端阅读模式的专用壳：左侧固定导航/搜索/文章上下文，右侧内容区，
 * 不再渲染 Web 的悬浮 header 与 footer；窄窗口侧栏收起为抽屉。
 * 后台路由保持原样（写作模式自带侧栏）。
 */
export function DesktopReadingShell({
  categories,
  children,
}: {
  categories: NavCategory[]
  children: React.ReactNode
}) {
  const { t } = useT()
  const pathname = usePathname()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [prevPathname, setPrevPathname] = useState(pathname)
  const [collapsed, setCollapsed] = useState(false)

  // 折叠只是桌面布局偏好；挂载后再读，避免 SSR 水合不一致
  useEffect(() => {
    try {
      if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1") {
        setCollapsed(true) // eslint-disable-line react-hooks/set-state-in-effect -- localStorage is client-only
      }
    } catch {}
  }, [])

  function toggleSidebar() {
    const next = !collapsed
    setCollapsed(next)
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0")
    } catch {}
  }

  // 与后台侧栏一致的 ⌘/Ctrl+B；后台路由有自己的侧栏，不抢键
  useEffect(() => {
    if (pathname?.startsWith("/admin")) return
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "b") return
      if (e.defaultPrevented || !window.matchMedia("(min-width: 768px)").matches)
        return
      e.preventDefault()
      const next = !collapsed
      setCollapsed(next)
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0")
      } catch {}
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [collapsed, pathname])

  // 导航后收起抽屉；渲染期调整状态，避免 effect 里同步 setState
  if (pathname !== prevPathname) {
    setPrevPathname(pathname)
    setMobileOpen(false)
  }

  useEffect(() => {
    if (!mobileOpen) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false)
    }
    window.addEventListener("keydown", onKeyDown)
    document.body.style.overflow = "hidden"
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      document.body.style.overflow = ""
    }
  }, [mobileOpen])

  // 窗口拉宽回到双栏时抽屉已无意义，直接收起
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)")
    function onChange() {
      if (mq.matches) setMobileOpen(false)
    }
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])

  if (pathname?.startsWith("/admin")) {
    return <main className="flex-1">{children}</main>
  }

  return (
    <div
      className="desktop-reading-shell flex min-h-screen"
      data-sidebar-collapsed={collapsed ? "true" : undefined}
    >
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 overflow-hidden border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-out md:flex",
          collapsed ? "md:w-14" : "md:w-64"
        )}
      >
        <ReadingSidebar
          categories={categories}
          withContext
          collapsed={collapsed}
          onToggle={toggleSidebar}
        />
      </aside>

      <div inert={mobileOpen} className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-12 shrink-0 items-center gap-2 border-b border-border/60 bg-background/90 px-3 backdrop-blur md:hidden">
          <IconButton
            size="sm"
            onClick={() => setMobileOpen(true)}
            aria-label={t("site.openMenu")}
          >
            <Menu size={18} />
          </IconButton>
          <MobileBrand />
          <DesktopModeSwitch className="ml-auto shrink-0" />
        </header>
        <main className="flex-1">{children}</main>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            aria-hidden
            onClick={() => setMobileOpen(false)}
            className="absolute inset-0 animate-in fade-in-0 bg-background/60 backdrop-blur-sm duration-200"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("site.navigate")}
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-sidebar-border bg-sidebar shadow-xl animate-in slide-in-from-left-4 duration-200"
          >
            <button
              type="button"
              autoFocus
              onClick={() => setMobileOpen(false)}
              aria-label={t("site.closeMenu")}
              className="absolute right-2 top-2 z-10 inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X size={16} />
            </button>
            <ReadingSidebar
              categories={categories}
              onNavigate={() => setMobileOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  )
}

function MobileBrand() {
  const site = useSiteConfig()
  return (
    <Link
      href="/"
      className="flex min-w-0 items-center gap-2 rounded-md transition-opacity hover:opacity-80"
    >
      <SiteLogo
        src={siteLogoSrc(site)}
        invertInDark={site.logoInvertInDark ?? false}
        className="size-6 rounded-md"
        chip
      />
      <span className="truncate text-sm font-semibold">{site.name}</span>
    </Link>
  )
}

function ReadingSidebar({
  categories,
  onNavigate,
  withContext = false,
  collapsed = false,
  onToggle,
}: {
  categories: NavCategory[]
  onNavigate?: () => void
  /** 桌面双栏里的文章目录槽位；抽屉不放，避免重复 id */
  withContext?: boolean
  /** 桌面端图标栏；抽屉永远展开 */
  collapsed?: boolean
  onToggle?: () => void
}) {
  const { t } = useT()
  const site = useSiteConfig()
  const pathname = usePathname() ?? ""
  const [loggedIn, setLoggedIn] = useState(false)
  const rail = collapsed && !!onToggle

  // 折叠时搜索框未挂载：先展开，等它渲染后再聚焦
  function expandForSearch() {
    onToggle?.()
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLInputElement>('[data-search-input="header"]')
          ?.focus()
      })
    })
  }

  // 会话标记存在 localStorage（JWT 在 HttpOnly cookie），只能挂载后读
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is client-only; avoids hydration mismatch
    setLoggedIn(hasAdminSession())
  }, [pathname])

  const navItems: NavItem[] = [
    {
      href: "/",
      label: t("site.home"),
      icon: House,
      active: pathname === "/",
    },
    {
      href: "/archive",
      label: t("site.archive"),
      icon: Archive,
      active: pathname === "/archive",
    },
    ...(site.projectsEnabled
      ? [
          {
            href: "/projects",
            label: t("site.projects"),
            icon: FolderGit2,
            active: pathname === "/projects",
          },
        ]
      : []),
    {
      href: "/about",
      label: t("site.about"),
      icon: UserRound,
      active: pathname === "/about",
    },
  ]

  return (
    <div className="flex h-full w-full flex-col">
      {rail ? (
        // 与后台收起态一致：图标簇与导航之间用内缩细线分隔，而不是裸留空档
        <div className="relative flex flex-col items-center gap-3 px-2 pt-3 pb-3 after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-border/70">
          <Tooltip>
            <TooltipTrigger
              render={
                <IconButton
                  size="md"
                  onClick={onToggle}
                  aria-label={t("site.expandSidebar")}
                >
                  <PanelLeft size={16} />
                </IconButton>
              }
            />
            <TooltipContent side="right" sideOffset={8}>
              {t("site.expandSidebar")}
            </TooltipContent>
          </Tooltip>
          <DesktopModeSwitch compact />
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={expandForSearch}
                  aria-label={t("site.searchPosts")}
                  className="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Search size={16} />
                </button>
              }
            />
            <TooltipContent side="right" sideOffset={8}>
              {t("site.searchPosts")}
            </TooltipContent>
          </Tooltip>
        </div>
      ) : (
        <div className="flex flex-col gap-4 px-4 pt-5">
          <div className="flex items-center gap-2">
            <Link
              href="/"
              onClick={onNavigate}
              className={cn(
                "flex min-w-0 flex-1 items-center gap-2.5 rounded-lg transition-opacity hover:opacity-80",
                !onToggle && "pr-8"
              )}
            >
              <SiteLogo
                src={siteLogoSrc(site)}
                invertInDark={site.logoInvertInDark ?? false}
                className="size-8 rounded-lg"
                chip
              />
              <span className="truncate font-heading text-base font-bold tracking-tight">
                {site.name}
              </span>
            </Link>
            {onToggle && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <IconButton
                      size="sm"
                      onClick={onToggle}
                      aria-label={t("site.collapseSidebar")}
                    >
                      <PanelLeft size={16} />
                    </IconButton>
                  }
                />
                <TooltipContent side="bottom" sideOffset={6}>
                  {t("site.collapseSidebar")}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
          <DesktopModeSwitch fullWidth />
          <SearchInput variant="sidebar" />
        </div>
      )}

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto",
          rail ? "mt-3 gap-3 px-2 pb-4" : "mt-6 gap-5 px-3 pb-6"
        )}
      >
        <nav
          aria-label={t("site.navigate")}
          className={cn("flex flex-col", rail ? "gap-1" : "gap-0.5")}
        >
          {navItems.map((item) => (
            <SidebarRow
              key={item.href}
              href={item.href}
              label={item.label}
              icon={item.icon}
              active={item.active}
              collapsed={rail}
              onClick={onNavigate}
            />
          ))}
        </nav>

        {categories.length > 0 && !rail && (
          <>
            <div aria-hidden className="mx-3 h-px shrink-0 bg-border/70" />
            <nav aria-label={t("site.topics")} className="flex flex-col gap-0.5">
              <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
                {t("site.topics")}
              </p>
              {categories.map((cat) => {
                const meta =
                  categoryMeta[cat.key as keyof typeof categoryMeta]
                if (!meta) return null
                return (
                  <SidebarRow
                    key={cat.key}
                    href={`/topics/${encodeURIComponent(cat.key)}`}
                    label={t(meta.i18nKey) as string}
                    icon={meta.icon}
                    active={
                      pathname === `/topics/${encodeURIComponent(cat.key)}`
                    }
                    count={cat.count}
                    onClick={onNavigate}
                  />
                )
              })}
            </nav>
          </>
        )}

        {withContext && (
          <div
            id="desktop-article-context"
            className={cn("empty:hidden", rail && "hidden")}
          />
        )}
      </div>

      <SidebarFooter
        loggedIn={loggedIn}
        onNavigate={onNavigate}
        collapsed={rail}
      />
    </div>
  )
}

function SidebarRow({
  href,
  label,
  icon: Icon,
  active,
  count,
  onClick,
  collapsed = false,
}: NavItem & { count?: number; onClick?: () => void; collapsed?: boolean }) {
  const link = (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? label : undefined}
      className={cn(
        "group relative flex h-9 items-center rounded-lg text-sm transition-colors",
        collapsed ? "justify-center px-0" : "gap-3 px-2.5",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
      )}
    >
      {active && (
        <span
          aria-hidden
          className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-primary"
        />
      )}
      <Icon
        size={16}
        className={cn("shrink-0", active && "text-primary")}
      />
      {!collapsed && <span className="truncate">{label}</span>}
      {!collapsed && count !== undefined && (
        <span className="ml-auto font-mono text-[11px] tabular-nums text-muted-foreground/60">
          {count}
        </span>
      )}
    </Link>
  )

  return collapsed ? (
    <Tooltip>
      <TooltipTrigger render={link} />
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  ) : (
    link
  )
}

function SidebarFooter({
  loggedIn,
  onNavigate,
  collapsed = false,
}: {
  loggedIn: boolean
  onNavigate?: () => void
  collapsed?: boolean
}) {
  const { t } = useT()
  const site = useSiteConfig()
  const githubUrl = site.social.github || defaultSiteConfig.social.github
  const adminHref = loggedIn ? "/admin/dashboard" : "/admin/login"
  const adminLabel = loggedIn ? t("admin.dashboard") : t("admin.signIn")

  return (
    <div className="shrink-0">
      <div aria-hidden className="mx-3 h-px bg-border/70" />
      <div className={collapsed ? "px-2 py-3" : "px-4 py-3"}>
        <div
          className={cn(
            "flex items-center gap-1",
            collapsed ? "flex-col" : "flex-wrap"
          )}
        >
          <ThemeCycleButton />
          <LanguageSwitcher variant="footer" />
          <SidebarIconLink
            href={githubUrl}
            label="GitHub"
            icon={<GithubIcon size={16} />}
            collapsed={collapsed}
          />
          {site.social.twitter && (
            <SidebarIconLink
              href={site.social.twitter}
              label="Twitter"
              icon={<XIcon size={16} />}
              collapsed={collapsed}
            />
          )}
          <SidebarIconLink
            href="/feed.xml"
            label="RSS"
            icon={<Rss size={16} />}
            collapsed={collapsed}
          />
          <SidebarIconLink
            href={adminHref}
            label={adminLabel}
            icon={
              loggedIn ? (
                <LayoutDashboard size={16} />
              ) : (
                <UserRoundKey size={16} />
              )
            }
            internal
            onClick={onNavigate}
            collapsed={collapsed}
          />
        </div>
      </div>
    </div>
  )
}

function SidebarIconLink({
  href,
  label,
  icon,
  internal = false,
  onClick,
  collapsed = false,
}: {
  href: string
  label: string
  icon: React.ReactNode
  internal?: boolean
  onClick?: () => void
  collapsed?: boolean
}) {
  // 收起态与图标栏统一 36px；展开态 32px 才能让 6 枚图标单行放下
  const className = cn(
    "inline-flex shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    collapsed ? "size-9" : "size-8"
  )

  const link = internal ? (
    <Link
      href={href}
      onClick={onClick}
      aria-label={label}
      title={collapsed ? undefined : label}
      className={className}
    >
      {icon}
    </Link>
  ) : (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      title={collapsed ? undefined : label}
      className={className}
    >
      {icon}
    </a>
  )

  return collapsed ? (
    <Tooltip>
      <TooltipTrigger render={link} />
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  ) : (
    link
  )
}

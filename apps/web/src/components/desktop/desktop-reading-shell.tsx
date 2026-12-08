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
  Rss,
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
    <div className="desktop-reading-shell flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 border-r border-sidebar-border bg-sidebar md:flex">
        <ReadingSidebar categories={categories} withContext />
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
}: {
  categories: NavCategory[]
  onNavigate?: () => void
  /** 桌面双栏里的文章目录槽位；抽屉不放，避免重复 id */
  withContext?: boolean
}) {
  const { t } = useT()
  const site = useSiteConfig()
  const pathname = usePathname() ?? ""
  const [loggedIn, setLoggedIn] = useState(false)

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
      <div className="flex flex-col gap-4 px-4 pt-5">
        <Link
          href="/"
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-lg pr-8 transition-opacity hover:opacity-80"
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
        <DesktopModeSwitch fullWidth />
        <SearchInput variant="sidebar" />
      </div>

      <div className="mt-6 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-6">
        <nav aria-label={t("site.navigate")} className="flex flex-col gap-0.5">
          {navItems.map((item) => (
            <SidebarRow
              key={item.href}
              href={item.href}
              label={item.label}
              icon={item.icon}
              active={item.active}
              onClick={onNavigate}
            />
          ))}
        </nav>

        {categories.length > 0 && (
          <>
            <div aria-hidden className="mx-1 h-px shrink-0 bg-border/70" />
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
          <div id="desktop-article-context" className="empty:hidden" />
        )}
      </div>

      <SidebarFooter loggedIn={loggedIn} onNavigate={onNavigate} />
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
}: NavItem & { count?: number; onClick?: () => void }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors",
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
      <span className="truncate">{label}</span>
      {count !== undefined && (
        <span className="ml-auto font-mono text-[11px] tabular-nums text-muted-foreground/60">
          {count}
        </span>
      )}
    </Link>
  )
}

function SidebarFooter({
  loggedIn,
  onNavigate,
}: {
  loggedIn: boolean
  onNavigate?: () => void
}) {
  const { t } = useT()
  const site = useSiteConfig()
  const githubUrl = site.social.github || defaultSiteConfig.social.github
  const adminHref = loggedIn ? "/admin/dashboard" : "/admin/login"
  const adminLabel = loggedIn ? t("admin.dashboard") : t("admin.signIn")

  return (
    <div className="border-t border-sidebar-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-1">
        <ThemeCycleButton />
        <LanguageSwitcher variant="footer" />
        <SidebarIconLink
          href={githubUrl}
          label="GitHub"
          icon={<GithubIcon size={16} />}
        />
        {site.social.twitter && (
          <SidebarIconLink
            href={site.social.twitter}
            label="Twitter"
            icon={<XIcon size={16} />}
          />
        )}
        <SidebarIconLink href="/feed.xml" label="RSS" icon={<Rss size={16} />} />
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
        />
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
}: {
  href: string
  label: string
  icon: React.ReactNode
  internal?: boolean
  onClick?: () => void
}) {
  const className =
    "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

  return internal ? (
    <Link
      href={href}
      onClick={onClick}
      aria-label={label}
      title={label}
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
      title={label}
      className={className}
    >
      {icon}
    </a>
  )
}

"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import {
  Archive,
  ChevronDown,
  Ellipsis,
  FolderGit2,
  FolderTree,
  House,
  Menu,
  PanelLeft,
  Radar,
  Rss,
  Search,
  UserRound,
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { DesktopModeSwitch } from "@/components/desktop/desktop-mode-switch"
import { SearchInput } from "@/components/layout/search-input"
import {
  ThemeCycleButton,
  ThemeSliderRow,
} from "@/components/layout/theme-toggle"
import {
  LanguageSliderRow,
  LanguageSwitcher,
} from "@/components/layout/language-switcher"
import {
  findCategoryDef,
  localizedCategoryLabel,
} from "@/lib/categories"
import { getCategoryIcon } from "@/lib/category-icons"
import type { NavCategory } from "@/lib/nav-links"
import {
  LAST_READING_COOKIE,
  SIDEBAR_COLLAPSED_COOKIE,
  readDesktopPref,
  writeDesktopPref,
} from "@/lib/desktop-prefs"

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
  initialCollapsed = false,
}: {
  categories: NavCategory[]
  children: React.ReactNode
  /** 服务端从 cookie 读出的折叠态，首帧即生效 */
  initialCollapsed?: boolean
}) {
  const { t } = useT()
  const pathname = usePathname()
  const router = useRouter()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [prevPathname, setPrevPathname] = useState(pathname)
  const [collapsed, setCollapsed] = useState(initialCollapsed)

  // 冷启动落在首页时回到上次阅读的文章。模式切换组件的记账 effect 挂载即把
  // 当前页写回 cookie，所以要在渲染期先抄一份（仅客户端读到值）。
  const coldStartReading = useRef<string | null | undefined>(undefined)
  if (coldStartReading.current === undefined) {
    coldStartReading.current =
      pathname === "/" ? readDesktopPref(LAST_READING_COOKIE) : null
  }
  const resumedReading = useRef(false)
  useEffect(() => {
    if (resumedReading.current) return
    resumedReading.current = true
    const saved = coldStartReading.current
    if (pathname !== "/" || !saved?.startsWith("/posts/")) return
    router.replace(saved)
  }, [pathname, router])

  function toggleSidebar() {
    const next = !collapsed
    setCollapsed(next)
    writeDesktopPref(SIDEBAR_COLLAPSED_COOKIE, next ? "1" : "0")
  }

  // 与后台侧栏一致的 ⌘/Ctrl+B；后台路由有自己的侧栏，不抢键
  useEffect(() => {
    if (pathname?.startsWith("/admin")) return
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "b") return
      if (e.repeat) return // 长按只切换一次
      if (e.defaultPrevented || !window.matchMedia("(min-width: 768px)").matches)
        return
      e.preventDefault()
      const next = !collapsed
      setCollapsed(next)
      writeDesktopPref(SIDEBAR_COLLAPSED_COOKIE, next ? "1" : "0")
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
  const { locale, t } = useT()
  const site = useSiteConfig()
  const pathname = usePathname() ?? ""
  const rail = collapsed && !!onToggle

  // 分类子菜单默认收起；当前就在分类页（或从站内跳到分类页）时自动展开，
  // 保证当前分类始终可见
  const [categoriesOpen, setCategoriesOpen] = useState(() =>
    pathname.startsWith("/topics/")
  )
  const [prevPath, setPrevPath] = useState(pathname)
  if (pathname !== prevPath) {
    setPrevPath(pathname)
    if (pathname.startsWith("/topics/")) setCategoriesOpen(true)
  }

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
    ...(site.aiEnabled
      ? [
          {
            href: "/ai",
            label: t("site.ai"),
            icon: Radar,
            active: pathname === "/ai",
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
  const [homeItem, ...restNavItems] = navItems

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
        <div className="flex flex-col gap-4 px-3 pt-5">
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
        <nav aria-label={t("site.navigate")} className="flex flex-col gap-1">
          <SidebarRow
            href={homeItem.href}
            label={homeItem.label}
            icon={homeItem.icon}
            active={homeItem.active}
            collapsed={rail}
            onClick={onNavigate}
          />

          {/* 图标栏放不下缩进子菜单，改为一枚分组图标：点击展开侧栏并打开分类 */}
          {rail && categories.length > 0 && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => {
                      setCategoriesOpen(true)
                      onToggle?.()
                    }}
                    aria-label={t("site.topics")}
                    className={cn(
                      "group relative flex h-9 cursor-pointer items-center justify-center rounded-lg text-sm transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      pathname.startsWith("/topics/")
                        ? "bg-primary/15 font-medium text-sidebar-foreground hover:bg-primary/20"
                        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                    )}
                  >
                    {pathname.startsWith("/topics/") && (
                      <span
                        aria-hidden
                        className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary"
                      />
                    )}
                    <FolderTree
                      size={16}
                      className={cn(
                        "shrink-0",
                        pathname.startsWith("/topics/") && "text-primary"
                      )}
                    />
                  </button>
                }
              />
              <TooltipContent side="right" sideOffset={8}>
                {t("site.topics")}
              </TooltipContent>
            </Tooltip>
          )}

          {/* 分类与首页同级：按钮展开带缩进的子菜单（图标栏见上一分支） */}
          {!rail && categories.length > 0 && (
            <div>
              <button
                type="button"
                aria-expanded={categoriesOpen}
                onClick={() => setCategoriesOpen((open) => !open)}
                className={cn(
                  "group relative flex h-9 w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 text-sm transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  categoriesOpen
                    ? "text-sidebar-foreground hover:bg-sidebar-accent/60"
                    : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                )}
              >
                <FolderTree size={16} className="shrink-0" />
                <span className="truncate">{t("site.topics")}</span>
                <ChevronDown
                  size={14}
                  className={cn(
                    "ml-auto shrink-0 text-muted-foreground/70 transition-transform duration-200",
                    categoriesOpen && "rotate-180"
                  )}
                />
              </button>
              {/* 0fr↔1fr 行高过渡给出展开/收起的动画过程；关闭时 inert 阻止焦点进入 */}
              <div
                className="grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none"
                style={{ gridTemplateRows: categoriesOpen ? "1fr" : "0fr" }}
              >
                <div className="min-h-0 overflow-hidden" inert={!categoriesOpen}>
                  {/* 缩进对齐父级文字，左侧细线标示层级 */}
                  <div className="ml-4.5 flex flex-col gap-1 border-l border-border/60 pl-2 pt-1">
                    {categories.map((cat) => {
                      const def = findCategoryDef(cat.key, site.navCategories)
                      if (!def) return null
                      return (
                        <SidebarRow
                          key={cat.key}
                          href={`/topics/${encodeURIComponent(cat.key)}`}
                          label={localizedCategoryLabel(def, locale)}
                          icon={getCategoryIcon(def.icon)}
                          active={
                            pathname === `/topics/${encodeURIComponent(cat.key)}`
                          }
                          count={cat.count}
                          onClick={onNavigate}
                        />
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {restNavItems.map((item) => (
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

        {/* 系列的当前篇上下文紧跟导航之后，常见首屏内不用滚动就能看到 */}
        {withContext && (
          <div
            id="desktop-article-context"
            className={cn("empty:hidden", rail && "hidden")}
          />
        )}
      </div>

      <SidebarFooter collapsed={rail} />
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
          ? "bg-primary/15 font-medium text-sidebar-foreground hover:bg-primary/20"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
      )}
    >
      {active && (
        <span
          aria-hidden
          className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary"
        />
      )}
      <Icon
        size={16}
        className={cn("shrink-0", active && "text-primary")}
      />
      {!collapsed && <span className="truncate">{label}</span>}
      {!collapsed && count !== undefined && (
        <span
          className={cn(
            "ml-auto font-mono text-[11px] tabular-nums",
            active ? "text-sidebar-foreground/60" : "text-muted-foreground/60"
          )}
        >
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

/**
 * 阅读侧栏的底部只放工具与站外链接；后台入口由顶部「写作」切换独占，
 * 未登录时由它自然落到登录页，这里不再重复放登录/仪表盘。
 */
function SidebarFooter({ collapsed = false }: { collapsed?: boolean }) {
  const site = useSiteConfig()
  const githubUrl = site.social.github || defaultSiteConfig.social.github

  return (
    <div className="shrink-0">
      {/* 收起态只剩「更多」一枚，留白已足够分隔，不再画线 */}
      {!collapsed && <div aria-hidden className="mx-3 h-px bg-border/70" />}
      {/* key 切换重放入场动画；nowrap 防止宽度动画期间折行重排（曾表现为展开时按钮闪跳） */}
      <div
        key={collapsed ? "rail" : "full"}
        className={
          collapsed
            ? "animate-in fade-in px-2 py-3 duration-200 motion-reduce:animate-none"
            : "animate-in fade-in px-3 py-3 duration-200 motion-reduce:animate-none"
        }
      >
        {collapsed ? (
          <FooterMenu githubUrl={githubUrl} twitterUrl={site.social.twitter} />
        ) : (
          <div className="flex items-center gap-1">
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
            <SidebarIconLink
              href="/feed.xml"
              label="RSS"
              icon={<Rss size={16} />}
            />
          </div>
        )}
      </div>
    </div>
  )
}

/** 收起态只留一枚「更多」：外观开关与站外链接收进菜单，导航区多出一截高度。 */
function FooterMenu({
  githubUrl,
  twitterUrl,
}: {
  githubUrl: string
  twitterUrl?: string
}) {
  const { t } = useT()

  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              aria-label={t("site.more")}
              className="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-sidebar-accent aria-expanded:text-sidebar-foreground"
            >
              <Ellipsis size={16} />
            </DropdownMenuTrigger>
          }
        />
        <TooltipContent side="right" sideOffset={8}>
          {t("site.more")}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="right"
        align="end"
        sideOffset={8}
        className="w-52"
      >
        <ThemeSliderRow />
        <LanguageSliderRow />
        <DropdownMenuSeparator className="mx-1.5" />
        <FooterLinkItem href={githubUrl} label="GitHub" icon={<GithubIcon size={16} />} />
        {twitterUrl && (
          <FooterLinkItem href={twitterUrl} label="Twitter" icon={<XIcon size={16} />} />
        )}
        <FooterLinkItem href="/feed.xml" label="RSS" icon={<Rss size={16} />} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function FooterLinkItem({
  href,
  label,
  icon,
}: {
  href: string
  label: string
  icon: React.ReactNode
}) {
  return (
    <DropdownMenuItem
      render={<a href={href} target="_blank" rel="noopener noreferrer" />}
      className="gap-2.5 py-1.5 transition-colors"
    >
      {icon}
      <span>{label}</span>
    </DropdownMenuItem>
  )
}

function SidebarIconLink({
  href,
  label,
  icon,
}: {
  href: string
  label: string
  icon: React.ReactNode
}) {
  // 与主题/语言按钮统一 36px；展开态五枚单行仍放得下
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      title={label}
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {icon}
    </a>
  )
}

"use client"

import { useEffect, useId } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"
import { ThemeToggle } from "@/components/layout/theme-toggle"
import { LanguageSwitcher } from "@/components/layout/language-switcher"
import { ChevronDown, LayoutDashboard, UserRoundKey } from "lucide-react"
import { useT } from "@/components/layout/trans"
import { useSiteConfig } from "@/components/layout/site-config-provider"
import { useAdminSession } from "@/hooks/use-admin-session"
import {
  findCategoryDef,
  localizedCategoryLabel,
} from "@/lib/categories"
import type { NavCategory } from "@/lib/nav-links"
import type { TranslationPath } from "@/lib/i18n"

const navLinks: {
  href: string
  i18nKey: TranslationPath
  requiresProjects?: boolean
  requiresAi?: boolean
}[] = [
  { href: "/", i18nKey: "site.home" },
  { href: "/archive", i18nKey: "site.archive" },
  { href: "/projects", i18nKey: "site.projects", requiresProjects: true },
  { href: "/ai", i18nKey: "site.ai", requiresAi: true },
  { href: "/about", i18nKey: "site.about" },
]

/**
 * Mobile slide-in menu. The topics row is collapsible — its options slide
 * open under the header (grid-rows 0fr→1fr animates height smoothly),
 * indented left of the header row. The collapse state lives in the header
 * (a prop here) so it survives closing and reopening the menu; the
 * backdrop click, Escape, and every link call `onClose` to dismiss it.
 */
export function MobileNav({
  categories,
  topicsOpen,
  onTopicsToggle,
  onClose,
}: {
  categories: NavCategory[]
  topicsOpen: boolean
  onTopicsToggle: () => void
  onClose: () => void
}) {
  const { locale, t } = useT()
  const site = useSiteConfig()
  const pathname = usePathname()
  const loggedIn = useAdminSession()
  const topicsId = useId()

  // Escape closes the menu (the backdrop is mouse-only; keyboard users
  // need a way out without tabbing through the whole panel).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose])

  return (
    <>
      <div
        aria-hidden
        className="fixed inset-0 z-40 bg-black/15 backdrop-blur-[2px] md:hidden"
        onClick={onClose}
      />
      <div className="fixed inset-x-0 top-[var(--header-h)] z-50 md:hidden border-b bg-background/95 backdrop-blur-xl animate-in slide-in-from-top-1 duration-200 shadow-lg shadow-black/5">
        <nav className="container mx-auto px-4 py-3 space-y-1">
          {navLinks
            .filter(
              (link) =>
                (!link.requiresProjects || site.projectsEnabled) &&
                (!link.requiresAi || site.aiEnabled)
            )
            .map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={onClose}
              className={cn(
                "flex items-center px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-150",
                pathname === link.href
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              )}
            >
              {t(link.i18nKey) as string}
            </Link>
          ))}
          {categories.length > 0 && (
            <>
              <div className="my-2 mx-3 border-t" />
              <button
                type="button"
                onClick={onTopicsToggle}
                aria-expanded={topicsOpen}
                aria-controls={topicsId}
                className="flex w-full items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium text-foreground hover:bg-muted transition-all duration-150"
              >
                {t("site.topics")}
                <ChevronDown
                  aria-hidden
                  className={cn(
                    "size-3 opacity-50 transition-transform duration-200",
                    topicsOpen && "rotate-180"
                  )}
                />
              </button>
              <div
                id={topicsId}
                inert={!topicsOpen}
                className={cn(
                  "grid transition-[grid-template-rows] duration-300 ease-out",
                  topicsOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                )}
              >
                <div
                  className={cn(
                    "overflow-hidden transition-opacity duration-300",
                    topicsOpen ? "opacity-100" : "opacity-0"
                  )}
                >
                  <div className="flex flex-col gap-0.5 pt-1 pb-1 pl-4">
                    {categories.map((cat) => {
                      const def = findCategoryDef(cat.key, site.navCategories)
                      if (!def) return null
                      return (
                        <Link
                          key={cat.key}
                          href={`/topics/${encodeURIComponent(cat.key)}`}
                          onClick={onClose}
                          className={cn(
                            "flex items-center px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-150",
                            pathname === `/topics/${encodeURIComponent(cat.key)}`
                              ? "bg-primary/10 text-primary"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          )}
                        >
                          {localizedCategoryLabel(def, locale)}
                        </Link>
                      )
                    })}
                  </div>
                </div>
              </div>
            </>
          )}
          <div className="my-2 mx-3 border-t" />
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-sm text-muted-foreground">
              {t("admin.theme")}
            </span>
            <ThemeToggle />
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-sm text-muted-foreground">
              {t("admin.language")}
            </span>
            <LanguageSwitcher />
          </div>
          <div className="my-2 mx-3 border-t" />
          <Link
            href={loggedIn ? "/admin/dashboard" : "/admin/login"}
            onClick={onClose}
            className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-muted-foreground transition-all duration-150 hover:text-foreground hover:bg-muted"
          >
            {loggedIn ? (
              <LayoutDashboard size={16} aria-hidden />
            ) : (
              <UserRoundKey size={16} aria-hidden />
            )}
            {loggedIn ? t("admin.dashboard") : t("site.adminEntry")}
          </Link>
        </nav>
      </div>
    </>
  )
}

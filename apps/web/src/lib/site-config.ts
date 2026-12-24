import type { NavCategoryRecord } from "@zlog/database"
import {
  DEFAULT_BASE_COLOR,
  DEFAULT_THEME_COLOR,
  type BaseColorName,
  type ThemeColorName,
} from "@/lib/theme-catalog"
import { DEFAULT_NAV_CATEGORIES } from "@/lib/categories"

export type SiteConfig = {
  name: string
  title: string
  description: string
  author: {
    name: string
    avatar: string
  }
  /** Canonical public URL — from NEXT_PUBLIC_SITE_URL only (not editable in settings). */
  siteUrl: string
  ogImage: string
  /** Uploaded site logo URL; empty means use the built-in mark. */
  logoUrl: string
  /** Invert logo colors in dark mode (for monochrome marks). */
  logoInvertInDark: boolean
  social: {
    github: string
    twitter: string
  }
  /** GitHub Wrapped 用户名（后台可配置）。空串 = 隐藏首页横幅与 /about 的年度卡片。 */
  gitWrappedUsername: string
  /** Guest comments master switch (settings, DB-backed). */
  commentEnabled: boolean
  /** Projects showcase master switch (settings, DB-backed). */
  projectsEnabled: boolean
  /** AI 情报栏目总开关（后台设置，DB-backed）。 */
  aiEnabled: boolean
  /** 主题配色 — shadcn 基准色（外观面板设置）。 */
  baseColor: BaseColorName
  /** 主题配色 — accent 主题（外观面板设置）。 */
  themeColor: ThemeColorName
  /** /about「关于我」正文（中文，后台可编辑）。空串 = 使用 i18n 默认文案。 */
  aboutContent: string
  /** /about「关于我」正文（英文，后台可编辑）。空串 = 使用 i18n 默认文案。 */
  aboutContentEn: string
  /** 导航分类。未自定义时是内置默认列表（与旧行为一致）。 */
  navCategories: NavCategoryRecord[]
  /** true = 后台保存过分类列表；false = 仍用内置默认。 */
  navCategoriesCustomized: boolean
}

/**
 * Resolve the canonical public URL, most-explicit wins.
 *
 * - NEXT_PUBLIC_SITE_URL — the real override. A value left at the
 *   localhost placeholder (the .env.local.example default, which also
 *   got copied into the Vercel project env and made the feed/meta
 *   render 399 localhost URLs) is treated as unset.
 * - VERCEL_URL — injected by every Vercel build (production →
 *   zephyr110.vercel.app, previews a random hash).
 * - Production final fallback — the site's real domain, so a production
 *   build NEVER renders localhost URLs, no matter what the env holds.
 * - Local dev — localhost.
 *
 * GitHub Actions (deploy.yml) sets NEXT_PUBLIC_SITE_URL explicitly, so
 * the Pages mirror resolves via the first branch.
 */
function resolveSiteUrl(): string {
  const envUrl = process.env.NEXT_PUBLIC_SITE_URL
  const explicit = envUrl && envUrl !== "http://localhost:3000" ? envUrl : ""
  const vercel = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : ""
  // Trailing slash stripped so URL concatenation (ogImageUrl, feeds)
  // never produces double slashes regardless of the env value.
  return (
    explicit ||
    vercel ||
    (process.env.NODE_ENV === "production"
      ? "https://zephyr110.vercel.app"
      : "http://localhost:3000")
  ).replace(/\/+$/, "")
}

/** Compile-time / fallback defaults when DB has no row yet. */
export const defaultSiteConfig: SiteConfig = {
  name: "Zlog",
  title: "Zlog",
  description: "A personal blog about technology, programming, and more.",
  author: {
    name: "Admin",
    avatar: "/images/avatar.jpg",
  },
  siteUrl: resolveSiteUrl(),
  ogImage: process.env.NEXT_PUBLIC_OG_IMAGE || "/images/og-default.jpg",
  logoUrl: "",
  logoInvertInDark: false,
  social: {
    github: "https://github.com/zephyr110/zlog",
    twitter: "https://twitter.com",
  },
  gitWrappedUsername: "zephyr110",
  commentEnabled: true,
  projectsEnabled: false,
  aiEnabled: false,
  baseColor: DEFAULT_BASE_COLOR,
  themeColor: DEFAULT_THEME_COLOR,
  aboutContent: "",
  aboutContentEn: "",
  navCategories: DEFAULT_NAV_CATEGORIES,
  navCategoriesCustomized: false,
}

/** 浅色底色标。浅色主题下的站点 Logo。 */
export const LOGO_LIGHT = "/zlog-mark-light.png"
/** 深色底色标（原 logo）。深色主题下的站点 Logo。 */
export const LOGO_DARK = "/zlog-logo.png"
/** 圆角深色标。系统为浅色时的 favicon。 */
export const FAVICON_LIGHT = "/zlog-favicon.png"
/** 圆角浅色标。系统为深色时的 favicon，圆角与浅色 favicon 一致。 */
export const FAVICON_DARK = "/zlog-favicon-dark.png"

/** 未上传自定义 Logo 时的默认图（浅色标；深色由 SiteLogo 切换）。 */
export const DEFAULT_SITE_LOGO = LOGO_LIGHT

export function isBuiltinLogo(src: string): boolean {
  return src === LOGO_LIGHT || src === LOGO_DARK
}

export function siteLogoSrc(config: Pick<SiteConfig, "logoUrl">): string {
  return config.logoUrl || LOGO_LIGHT
}

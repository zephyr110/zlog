import { cache } from "react"
import { unstable_cache } from "next/cache"
import {
  getSiteSettings,
  type NavCategoryRecord,
  type SiteSettingsRecord,
} from "@zlog/database"
import { defaultSiteConfig, type SiteConfig } from "@/lib/site-config"
import { DEFAULT_NAV_CATEGORIES } from "@/lib/categories"
import {
  DEFAULT_BASE_COLOR,
  DEFAULT_THEME_COLOR,
  isBaseColorName,
  isThemeColorName,
  type BaseColorName,
  type ThemeColorName,
} from "@/lib/theme-catalog"

export const SITE_CONFIG_TAG = "site-config"

type SiteSettingsDto = {
  name: string
  title: string
  description: string
  authorName: string
  logoUrl: string
  logoInvertInDark: boolean
  githubUrl: string
  twitterUrl: string
  gitWrappedUsername: string
  commentEnabled: boolean
  projectsEnabled: boolean
  aiEnabled: boolean
  baseColor: BaseColorName
  themeColor: ThemeColorName
  aboutContent: string
  aboutContentEn: string
  /** null = 未自定义（前台使用内置分类）。 */
  navCategories: NavCategoryRecord[] | null
}

/**
 * Merge a DB row with compile-time defaults.
 * Once a row exists, stored empty strings are intentional (cleared fields)
 * and must not fall back to defaults — except author.name, which the Atom
 * feed spec requires non-empty, so it keeps the default fallback like
 * name/title.
 */
export function siteConfigFromRow(
  row: SiteSettingsRecord | null
): SiteConfig {
  if (!row) {
    return { ...defaultSiteConfig }
  }

  return {
    name: row.name.trim() ? row.name : defaultSiteConfig.name,
    title: row.title.trim() ? row.title : defaultSiteConfig.title,
    description: row.description,
    author: {
      name: row.authorName.trim()
        ? row.authorName
        : defaultSiteConfig.author.name,
      avatar: defaultSiteConfig.author.avatar,
    },
    logoUrl: row.logoUrl,
    logoInvertInDark: row.logoInvertDark ?? defaultSiteConfig.logoInvertInDark,
    social: {
      github: row.githubUrl,
      twitter: row.twitterUrl,
    },
    gitWrappedUsername: row.gitWrappedUsername,
    commentEnabled: row.commentEnabled,
    projectsEnabled: row.projectsEnabled,
    aiEnabled: row.aiEnabled,
    // 成员校验兜底：手改 DB 的脏值不能把 data-* 属性带崩。
    baseColor: isBaseColorName(row.baseColor)
      ? row.baseColor
      : DEFAULT_BASE_COLOR,
    themeColor: isThemeColorName(row.themeColor)
      ? row.themeColor
      : DEFAULT_THEME_COLOR,
    aboutContent: row.aboutContent ?? "",
    aboutContentEn: row.aboutContentEn ?? "",
    navCategories: row.navCategories ?? DEFAULT_NAV_CATEGORIES,
    navCategoriesCustomized: row.navCategories !== null,
    siteUrl: defaultSiteConfig.siteUrl,
    ogImage: defaultSiteConfig.ogImage,
  }
}

export function toSettingsDto(config: SiteConfig): SiteSettingsDto {
  return {
    name: config.name,
    title: config.title,
    description: config.description,
    authorName: config.author.name,
    logoUrl: config.logoUrl,
    logoInvertInDark: config.logoInvertInDark,
    githubUrl: config.social.github,
    twitterUrl: config.social.twitter,
    gitWrappedUsername: config.gitWrappedUsername,
    commentEnabled: config.commentEnabled,
    projectsEnabled: config.projectsEnabled,
    aiEnabled: config.aiEnabled,
    baseColor: config.baseColor,
    themeColor: config.themeColor,
    aboutContent: config.aboutContent,
    aboutContentEn: config.aboutContentEn,
    navCategories: config.navCategoriesCustomized
      ? config.navCategories
      : null,
  }
}

// DB failure propagates here — the fallback below must NOT be cached, or
// a transient outage at first fetch would freeze the site identity on
// defaults for the whole revalidate window.
async function loadCachedConfig(): Promise<
  Omit<SiteConfig, "siteUrl" | "ogImage">
> {
  const row = await getSiteSettings()
  const config = siteConfigFromRow(row)
  // Cache only the DB-backed fields — siteUrl/ogImage are env-derived and
  // must not cross the Data Cache (see getSiteConfig below).
  return {
    name: config.name,
    title: config.title,
    description: config.description,
    author: config.author,
    logoUrl: config.logoUrl,
    logoInvertInDark: config.logoInvertInDark,
    social: config.social,
    gitWrappedUsername: config.gitWrappedUsername,
    commentEnabled: config.commentEnabled,
    projectsEnabled: config.projectsEnabled,
    aiEnabled: config.aiEnabled,
    baseColor: config.baseColor,
    themeColor: config.themeColor,
    aboutContent: config.aboutContent,
    aboutContentEn: config.aboutContentEn,
    navCategories: config.navCategories,
    navCategoriesCustomized: config.navCategoriesCustomized,
  }
}

const cachedLoad = unstable_cache(loadCachedConfig, [SITE_CONFIG_TAG], {
  tags: [SITE_CONFIG_TAG],
  revalidate: 3600,
})

/** Request-deduped + cross-request cached site config; a DB failure falls
 *  back to (uncached) compile-time defaults.
 *  siteUrl / ogImage are env-derived and bypass the cache: Vercel Data Cache
 *  persists across deployments, so a stale URL would otherwise stick for the
 *  whole revalidate window. */
export const getSiteConfig = cache(async (): Promise<SiteConfig> => {
  try {
    const cached = await cachedLoad()
    // 跨部署旧缓存条目可能缺新字段——undefined 会被读成关闭/坏值（如
    // "username=undefined"），统一用默认值兜底；about 用 "" 触发 i18n 默认文案。
    return {
      ...cached,
      commentEnabled: cached.commentEnabled ?? defaultSiteConfig.commentEnabled,
      projectsEnabled: cached.projectsEnabled ?? defaultSiteConfig.projectsEnabled,
      aiEnabled: cached.aiEnabled ?? defaultSiteConfig.aiEnabled,
      baseColor: cached.baseColor ?? defaultSiteConfig.baseColor,
      themeColor: cached.themeColor ?? defaultSiteConfig.themeColor,
      aboutContent: cached.aboutContent ?? "",
      aboutContentEn: cached.aboutContentEn ?? "",
      navCategories: cached.navCategories ?? DEFAULT_NAV_CATEGORIES,
      navCategoriesCustomized: cached.navCategoriesCustomized ?? false,
      gitWrappedUsername:
        cached.gitWrappedUsername ?? defaultSiteConfig.gitWrappedUsername,
      siteUrl: defaultSiteConfig.siteUrl,
      ogImage: defaultSiteConfig.ogImage,
    }
  } catch {
    console.warn("[site-config] DB read failed — using compile-time defaults")
    return { ...defaultSiteConfig }
  }
})

import type { NavCategoryRecord } from "@zlog/database"
import type { Locale } from "@/lib/i18n"
import { cat } from "@/lib/i18n/cat"

/** 分类 key 同时是标签前缀：`frontend` 匹配 `frontend-react`。 */
export const CATEGORY_KEY_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const CATEGORY_KEY_MAX = 32
export const CATEGORY_LABEL_MAX = 24
export const CATEGORY_DESC_MAX = 120
export const CATEGORY_MAX_COUNT = 20

export type NavCategoryDef = NavCategoryRecord

/** 内置分类。site_settings.nav_categories 为 NULL 时前台整体使用这份。 */
export const DEFAULT_NAV_CATEGORIES: NavCategoryDef[] = [
  {
    key: "frontend",
    labelZh: cat.zh.frontend,
    labelEn: cat.en.frontend,
    descZh: "JavaScript · CSS · React · Vue · TypeScript",
    descEn: "JavaScript · CSS · React · Vue · TypeScript",
    icon: "monitor",
  },
  {
    key: "backend",
    labelZh: cat.zh.backend,
    labelEn: cat.en.backend,
    descZh: "Python · MySQL · Nginx · Linux",
    descEn: "Python · MySQL · Nginx · Linux",
    icon: "server",
  },
  {
    key: "automator",
    labelZh: cat.zh.automator,
    labelEn: cat.en.automator,
    descZh: "Appium · Jest · 自动化测试",
    descEn: "Appium · Jest · Testing",
    icon: "bot",
  },
  {
    key: "components",
    labelZh: cat.zh.components,
    labelEn: cat.en.components,
    descZh: "NPM · UI 组件",
    descEn: "NPM · UI Components",
    icon: "package",
  },
  {
    key: "gear",
    labelZh: cat.zh.gear,
    labelEn: cat.en.gear,
    descZh: "Git · Webpack · VSCode · 终端",
    descEn: "Git · Webpack · VSCode · Terminal",
    icon: "wrench",
  },
  {
    key: "miniprogram",
    labelZh: cat.zh.miniprogram,
    labelEn: cat.en.miniprogram,
    descZh: "微信小程序",
    descEn: "WeChat Mini Program",
    icon: "smartphone",
  },
  {
    key: "summary",
    labelZh: cat.zh.summary,
    labelEn: cat.en.summary,
    descZh: "笔记 · 技巧 · 随想",
    descEn: "Notes · Tips · Reflections",
    icon: "file-text",
  },
]

/** 内置 key 列表（顺序敏感：旧的无自定义配置行为依赖它）。 */
export const categoryKeys: string[] = DEFAULT_NAV_CATEGORIES.map(
  (item) => item.key
)

/** 英文名 → 建议 key。只保留小写字母/数字，其余折叠成连字符。 */
export function slugifyCategoryKey(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  // 截断后可能出现新的尾部连字符，再收一次。
  return slug.slice(0, CATEGORY_KEY_MAX).replace(/-+$/, "")
}

/**
 * 标签 → 分类 key。取最长前缀命中：自定义分类可能出现 `dev` / `devops`
 * 这类前缀重叠，先让更具体的 key 命中。单次遍历，避免热路径（归档、
 * 搜索筛选）为每个标签重建数组并排序。
 */
export function resolveCategory(
  tag: string,
  defs: readonly NavCategoryDef[] = DEFAULT_NAV_CATEGORIES
): string {
  const lower = tag.toLowerCase()
  let best: string | null = null
  for (const { key } of defs) {
    if (lower === key) return key
    if (
      key.length > (best?.length ?? 0) &&
      lower.length > key.length &&
      lower.charCodeAt(key.length) === 45 /* "-" */ &&
      lower.startsWith(key)
    ) {
      best = key
    }
  }
  return best ?? lower
}

export function findCategoryDef(
  key: string,
  defs: readonly NavCategoryDef[]
): NavCategoryDef | undefined {
  return defs.find((def) => def.key === key)
}

export function localizedCategoryLabel(
  def: NavCategoryDef,
  locale: Locale
): string {
  const primary = locale === "en" ? def.labelEn : def.labelZh
  const fallback = locale === "en" ? def.labelZh : def.labelEn
  return primary || fallback || def.key
}

export function localizedCategoryDesc(
  def: NavCategoryDef,
  locale: Locale
): string {
  return locale === "en" ? def.descEn || def.descZh : def.descZh || def.descEn
}

/** 分类展示名。自定义配置优先；内置 key 兜底；未知 key 原样返回。 */
export function getCategoryLabel(
  key: string,
  locale: Locale,
  defs: readonly NavCategoryDef[] = DEFAULT_NAV_CATEGORIES
): string {
  const def =
    findCategoryDef(key, defs) ?? findCategoryDef(key, DEFAULT_NAV_CATEGORIES)
  return def ? localizedCategoryLabel(def, locale) : key
}

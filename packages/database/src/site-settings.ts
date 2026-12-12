import { type Client } from "@libsql/client"
import { requireDb } from "./db"
import { scheduleSync } from "./sync"

// ── Schema ──────────────────────────────────────────────────────────────
// Singleton row (id = 1) for editable site identity + social links.
// siteUrl stays in env (NEXT_PUBLIC_SITE_URL) — not stored here.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS site_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  author_name TEXT NOT NULL DEFAULT '',
  logo_url TEXT NOT NULL DEFAULT '',
  logo_invert_dark INTEGER NOT NULL DEFAULT 0,
  github_url TEXT NOT NULL DEFAULT '',
  twitter_url TEXT NOT NULL DEFAULT '',
  git_wrapped_username TEXT NOT NULL DEFAULT 'zephyr110',
  comment_enabled INTEGER NOT NULL DEFAULT 1,
  projects_enabled INTEGER NOT NULL DEFAULT 0,
  base_color TEXT NOT NULL DEFAULT 'neutral',
  theme_color TEXT NOT NULL DEFAULT 'default',
  about_content TEXT NOT NULL DEFAULT '',
  about_content_en TEXT NOT NULL DEFAULT '',
  nav_categories TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`

/** 后台可编辑的导航分类；key 同时是文章标签前缀（key-*）。 */
export interface NavCategoryRecord {
  key: string
  labelZh: string
  labelEn: string
  descZh: string
  descEn: string
  icon: string
}

export interface SiteSettingsRecord {
  name: string
  title: string
  description: string
  authorName: string
  logoUrl: string
  /** Invert monochrome logo in dark mode (1/0 in SQLite). */
  logoInvertDark: boolean
  githubUrl: string
  twitterUrl: string
  /** GitHub Wrapped 用户名（首页横幅与 /about 年度卡片）。空串 = 隐藏卡片。 */
  gitWrappedUsername: string
  /** Guest comments master switch — off = the comment API rejects all
   *  new comments (spam kill-switch). */
  commentEnabled: boolean
  /** Projects showcase master switch — off = the public /projects page
   *  is not generated and has no nav entry. */
  projectsEnabled: boolean
  /** 主题配色 — shadcn 基准色 id（如 "neutral"/"slate"）。值域由 web 层
   *  zod 与 siteConfigFromRow 成员校验兜底；DB 层只存 string。 */
  baseColor: string
  /** 主题配色 — accent 主题 id（如 "default"/"blue"）。 */
  themeColor: string
  /** /about「关于我」正文（中文）。空串 = 前台回退内置默认文案。 */
  aboutContent: string
  /** /about「关于我」正文（英文）。空串 = 前台回退内置默认文案。 */
  aboutContentEn: string
  /** 导航分类（JSON 列）。null = 未自定义，前台用内置分类；
   *  空数组 = 显式隐藏全部分类。 */
  navCategories: NavCategoryRecord[] | null
}

export type SiteSettingsUpdate = Partial<SiteSettingsRecord>

let tableReady: Promise<void> | null = null

async function ensureTable(db: Client): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await db.executeMultiple(SCHEMA)
      // Migrate existing DBs that predate logo_invert_dark.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN logo_invert_dark INTEGER NOT NULL DEFAULT 1"
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/duplicate column/i.test(msg)) throw err
      }
      // Migrate existing DBs that predate comment_enabled.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN comment_enabled INTEGER NOT NULL DEFAULT 1"
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/duplicate column/i.test(msg)) throw err
      }
      // Migrate existing DBs that predate projects_enabled.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN projects_enabled INTEGER NOT NULL DEFAULT 0"
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/duplicate column/i.test(msg)) throw err
      }
      // Migrate existing DBs that predate base_color.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN base_color TEXT NOT NULL DEFAULT 'neutral'"
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/duplicate column/i.test(msg)) throw err
      }
      // Migrate existing DBs that predate theme_color.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN theme_color TEXT NOT NULL DEFAULT 'default'"
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/duplicate column/i.test(msg)) throw err
      }
      // Migrate existing DBs that predate the GitHub Wrapped username.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN git_wrapped_username TEXT NOT NULL DEFAULT 'zephyr110'"
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/duplicate column/i.test(msg)) throw err
      }
      // Migrate existing DBs that predate the editable About content.
      for (const column of ["about_content", "about_content_en"]) {
        try {
          await db.execute(
            `ALTER TABLE site_settings ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`
          )
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (!/duplicate column/i.test(msg)) throw err
        }
      }
      // Migrate existing DBs that predate editable nav categories.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN nav_categories TEXT NOT NULL DEFAULT ''"
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/duplicate column/i.test(msg)) throw err
      }
    })().catch((err) => {
      tableReady = null
      throw err
    })
  }
  await tableReady
}

/** JSON 列 → 数组。空串/坏数据回 null（走内置分类）；
 *  只有真正的 "[]" 才表示“显式没有分类”。 */
function parseNavCategories(raw: unknown): NavCategoryRecord[] | null {
  if (typeof raw !== "string" || raw.trim() === "") return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const rows = parsed
      .filter(
        (item): item is Record<string, unknown> =>
          !!item && typeof item === "object"
      )
      .map((item) => ({
        key: String(item.key ?? ""),
        labelZh: String(item.labelZh ?? ""),
        labelEn: String(item.labelEn ?? ""),
        descZh: String(item.descZh ?? ""),
        descEn: String(item.descEn ?? ""),
        icon: String(item.icon ?? ""),
      }))
      .filter((item) => item.key !== "")
    // 有内容但全被过滤掉 → 视为坏数据，回落内置分类。
    return rows.length === 0 && parsed.length > 0 ? null : rows
  } catch {
    return null
  }
}

function rowToRecord(row: Record<string, unknown>): SiteSettingsRecord {
  // Missing column (pre-migration read) or NULL → default on.
  const invertRaw = row.logo_invert_dark
  const logoInvertDark =
    invertRaw === undefined || invertRaw === null
      ? true
      : Number(invertRaw) !== 0

  return {
    name: String(row.name ?? ""),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    authorName: String(row.author_name ?? ""),
    logoUrl: String(row.logo_url ?? ""),
    logoInvertDark,
    githubUrl: String(row.github_url ?? ""),
    twitterUrl: String(row.twitter_url ?? ""),
    // Missing column (pre-migration read) or NULL → keep the historical card.
    gitWrappedUsername: String(row.git_wrapped_username ?? "zephyr110"),
    // Missing column (pre-migration read) or NULL → comments on.
    commentEnabled: row.comment_enabled === undefined || row.comment_enabled === null
      ? true
      : Number(row.comment_enabled) !== 0,
    // Missing column (pre-migration read) or NULL → projects off.
    projectsEnabled:
      row.projects_enabled === undefined || row.projects_enabled === null
        ? false
        : Number(row.projects_enabled) !== 0,
    // Missing column (pre-migration read) or NULL → neutral.
    baseColor: String(row.base_color ?? "neutral"),
    // Missing column (pre-migration read) or NULL → default (no accent).
    themeColor: String(row.theme_color ?? "default"),
    aboutContent: String(row.about_content ?? ""),
    aboutContentEn: String(row.about_content_en ?? ""),
    navCategories: parseNavCategories(row.nav_categories),
  }
}

/** Returns the singleton settings row, or null if not yet created. */
export async function getSiteSettings(): Promise<SiteSettingsRecord | null> {
  const db = requireDb()
  await ensureTable(db)
  const result = await db.execute("SELECT * FROM site_settings WHERE id = 1")
  const row = result.rows[0]
  if (!row) return null
  return rowToRecord(row as unknown as Record<string, unknown>)
}

/**
 * Upserts the singleton settings row. Only provided fields are written;
 * omitted fields keep their previous value (or '' on first insert).
 */
export async function upsertSiteSettings(
  patch: SiteSettingsUpdate
): Promise<SiteSettingsRecord> {
  const db = requireDb()
  await ensureTable(db)

  const existing = await getSiteSettings()
  const next: SiteSettingsRecord = {
    name: patch.name ?? existing?.name ?? "",
    title: patch.title ?? existing?.title ?? "",
    description: patch.description ?? existing?.description ?? "",
    authorName: patch.authorName ?? existing?.authorName ?? "",
    logoUrl: patch.logoUrl ?? existing?.logoUrl ?? "",
    logoInvertDark: patch.logoInvertDark ?? existing?.logoInvertDark ?? false,
    githubUrl: patch.githubUrl ?? existing?.githubUrl ?? "",
    twitterUrl: patch.twitterUrl ?? existing?.twitterUrl ?? "",
    gitWrappedUsername:
      patch.gitWrappedUsername ?? existing?.gitWrappedUsername ?? "zephyr110",
    commentEnabled: patch.commentEnabled ?? existing?.commentEnabled ?? true,
    projectsEnabled: patch.projectsEnabled ?? existing?.projectsEnabled ?? false,
    baseColor: patch.baseColor ?? existing?.baseColor ?? "neutral",
    themeColor: patch.themeColor ?? existing?.themeColor ?? "default",
    aboutContent: patch.aboutContent ?? existing?.aboutContent ?? "",
    aboutContentEn: patch.aboutContentEn ?? existing?.aboutContentEn ?? "",
    // 显式 null = 恢复内置分类，不能和“未提供”（undefined）混为一谈。
    navCategories:
      patch.navCategories !== undefined
        ? patch.navCategories
        : (existing?.navCategories ?? null),
  }

  await db.execute({
    sql: `INSERT INTO site_settings
            (id, name, title, description, author_name, logo_url, logo_invert_dark, github_url, twitter_url, git_wrapped_username, comment_enabled, projects_enabled, base_color, theme_color, about_content, about_content_en, nav_categories, updated_at)
          VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            title = excluded.title,
            description = excluded.description,
            author_name = excluded.author_name,
            logo_url = excluded.logo_url,
            logo_invert_dark = excluded.logo_invert_dark,
            github_url = excluded.github_url,
            twitter_url = excluded.twitter_url,
            git_wrapped_username = excluded.git_wrapped_username,
            comment_enabled = excluded.comment_enabled,
            projects_enabled = excluded.projects_enabled,
            base_color = excluded.base_color,
            theme_color = excluded.theme_color,
            about_content = excluded.about_content,
            about_content_en = excluded.about_content_en,
            nav_categories = excluded.nav_categories,
            updated_at = excluded.updated_at`,
    args: [
      next.name,
      next.title,
      next.description,
      next.authorName,
      next.logoUrl,
      next.logoInvertDark ? 1 : 0,
      next.githubUrl,
      next.twitterUrl,
      next.gitWrappedUsername,
      next.commentEnabled ? 1 : 0,
      next.projectsEnabled ? 1 : 0,
      next.baseColor,
      next.themeColor,
      next.aboutContent,
      next.aboutContentEn,
      next.navCategories ? JSON.stringify(next.navCategories) : "",
    ],
  })

  scheduleSync()
  return next
}

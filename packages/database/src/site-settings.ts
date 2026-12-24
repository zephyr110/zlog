import {
  type Db,
  requireDb,
  nowIsoSql,
  isDuplicateColumnError,
} from "./db"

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
  ai_enabled INTEGER NOT NULL DEFAULT 0,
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
  /** AI Radar master switch — off = /ai not generated, no nav entry, cron skips. */
  aiEnabled: boolean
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

async function ensureTable(db: Db): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await db.executeMultiple(SCHEMA)
      // Migrate existing DBs that predate logo_invert_dark.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN logo_invert_dark INTEGER NOT NULL DEFAULT 1"
        )
      } catch (err) {
        if (!isDuplicateColumnError(err)) throw err
      }
      // Migrate existing DBs that predate comment_enabled.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN comment_enabled INTEGER NOT NULL DEFAULT 1"
        )
      } catch (err) {
        if (!isDuplicateColumnError(err)) throw err
      }
      // Migrate existing DBs that predate projects_enabled.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN projects_enabled INTEGER NOT NULL DEFAULT 0"
        )
      } catch (err) {
        if (!isDuplicateColumnError(err)) throw err
      }
      // Migrate existing DBs that predate ai_enabled.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN ai_enabled INTEGER NOT NULL DEFAULT 0"
        )
      } catch (err) {
        if (!isDuplicateColumnError(err)) throw err
      }
      // Migrate existing DBs that predate base_color.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN base_color TEXT NOT NULL DEFAULT 'neutral'"
        )
      } catch (err) {
        if (!isDuplicateColumnError(err)) throw err
      }
      // Migrate existing DBs that predate theme_color.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN theme_color TEXT NOT NULL DEFAULT 'default'"
        )
      } catch (err) {
        if (!isDuplicateColumnError(err)) throw err
      }
      // Migrate existing DBs that predate the GitHub Wrapped username.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN git_wrapped_username TEXT NOT NULL DEFAULT 'zephyr110'"
        )
      } catch (err) {
        if (!isDuplicateColumnError(err)) throw err
      }
      // Migrate existing DBs that predate the editable About content.
      for (const column of ["about_content", "about_content_en"]) {
        try {
          await db.execute(
            `ALTER TABLE site_settings ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`
          )
        } catch (err) {
          if (!isDuplicateColumnError(err)) throw err
        }
      }
      // Migrate existing DBs that predate editable nav categories.
      try {
        await db.execute(
          "ALTER TABLE site_settings ADD COLUMN nav_categories TEXT NOT NULL DEFAULT ''"
        )
      } catch (err) {
        if (!isDuplicateColumnError(err)) throw err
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
    // Missing column (pre-migration read) or NULL → AI Radar off.
    aiEnabled:
      row.ai_enabled === undefined || row.ai_enabled === null
        ? false
        : Number(row.ai_enabled) !== 0,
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
 * Upserts the singleton settings row, writing only the columns present in
 * `patch`：读-改-写整行会让两个并发保存的面板（如导航分类与 About）互相
 * 回滚对方刚写的列。未提供的列保持原值（首次插入取 DDL 默认值）；
 * `navCategories: null` 是显式恢复内置分类，与 undefined（未提供）不同。
 */
export async function upsertSiteSettings(
  patch: SiteSettingsUpdate
): Promise<SiteSettingsRecord> {
  const db = requireDb()
  await ensureTable(db)

  const columns: string[] = []
  const values: Array<string | number> = []
  const add = (column: string, value: string | number) => {
    columns.push(column)
    values.push(value)
  }

  if (patch.name !== undefined) add("name", patch.name)
  if (patch.title !== undefined) add("title", patch.title)
  if (patch.description !== undefined) add("description", patch.description)
  if (patch.authorName !== undefined) add("author_name", patch.authorName)
  if (patch.logoUrl !== undefined) add("logo_url", patch.logoUrl)
  if (patch.logoInvertDark !== undefined)
    add("logo_invert_dark", patch.logoInvertDark ? 1 : 0)
  if (patch.githubUrl !== undefined) add("github_url", patch.githubUrl)
  if (patch.twitterUrl !== undefined) add("twitter_url", patch.twitterUrl)
  if (patch.gitWrappedUsername !== undefined)
    add("git_wrapped_username", patch.gitWrappedUsername)
  if (patch.commentEnabled !== undefined)
    add("comment_enabled", patch.commentEnabled ? 1 : 0)
  if (patch.projectsEnabled !== undefined)
    add("projects_enabled", patch.projectsEnabled ? 1 : 0)
  if (patch.aiEnabled !== undefined) add("ai_enabled", patch.aiEnabled ? 1 : 0)
  if (patch.baseColor !== undefined) add("base_color", patch.baseColor)
  if (patch.themeColor !== undefined) add("theme_color", patch.themeColor)
  if (patch.aboutContent !== undefined)
    add("about_content", patch.aboutContent)
  if (patch.aboutContentEn !== undefined)
    add("about_content_en", patch.aboutContentEn)
  if (patch.navCategories !== undefined)
    add(
      "nav_categories",
      patch.navCategories ? JSON.stringify(patch.navCategories) : ""
    )

  const insertColumns = ["id", ...columns, "updated_at"].join(", ")
  const placeholders = [
    "1",
    ...columns.map(() => "?"),
    nowIsoSql(db),
  ].join(", ")
  const conflictUpdates = [
    ...columns.map((column) => `${column} = excluded.${column}`),
    "updated_at = excluded.updated_at",
  ].join(",\n            ")

  await db.execute({
    sql: `INSERT INTO site_settings (${insertColumns})
          VALUES (${placeholders})
          ON CONFLICT(id) DO UPDATE SET
            ${conflictUpdates}`,
    args: values,
  })

  // 回读落库结果：并发的另一面板可能刚写了别的列，返回内存补丁会回显过期值。
  const saved = await getSiteSettings()
  if (!saved) throw new Error("site_settings row missing after upsert")
  return saved
}

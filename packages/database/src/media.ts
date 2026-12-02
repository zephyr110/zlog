import { type Client } from "@libsql/client"
import { requireDb } from "./db"
import { scheduleSync } from "./sync"
import { normalizeTags, parseTags } from "./projects"

// ── Schema ──────────────────────────────────────────────────────────────

const SCHEMA = `
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT UNIQUE NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  github_sha TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_media_created ON media(created_at DESC);
`

// ── Helpers ─────────────────────────────────────────────────────────────

let tableReady: Promise<void> | null = null

async function ensureTable(db: Client): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await db.executeMultiple(SCHEMA)
      // Additive migration: CREATE TABLE IF NOT EXISTS never adds a column
      // to a table that predates tags.
      try {
        await db.execute(
          "ALTER TABLE media ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'"
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/duplicate column/i.test(msg)) throw err
      }
    })().catch((err) => {
      tableReady = null // reset on failure so next call retries
      throw err
    })
  }
  await tableReady
}

// Strip quote/backslash/control chars before lowercasing: the JSON column
// is matched with LIKE '%"tag"%', so these would break the delimiter or
// introduce LIKE escapes.
const TAG_UNSAFE = /["\\\u0000-\u001f]/g

function normalizeMediaTags(tags: string[]): string[] {
  return normalizeTags(
    tags.map((tag) => tag.replace(TAG_UNSAFE, "").toLowerCase())
  )
}

// ── Records ─────────────────────────────────────────────────────────────

export interface MediaRecord {
  filename: string
  contentType: string
  size: number
  data: Uint8Array
  githubSha: string | null
  tags: string[]
  createdAt: string
}

/** List row — explicitly excludes `data` (BLOB) to keep listings cheap.
 *  githubSha 区分投递层：非 null = 已推送 GitHub（jsdelivr CDN 主路径），
 *  null = 仅存 Turso（/api/media/[name] 兜底出图）。 */
export interface MediaMeta {
  name: string
  contentType: string
  size: number
  createdAt: string
  githubSha: string | null
  tags: string[]
}

// ── Queries ─────────────────────────────────────────────────────────────

export async function insertMedia(record: {
  filename: string
  contentType: string
  size: number
  data: Uint8Array
  githubSha?: string | null
  tags?: string[]
}): Promise<void> {
  const db = requireDb()
  await ensureTable(db)
  await db.execute({
    sql: "INSERT INTO media (filename, content_type, size, data, github_sha, tags) VALUES (?, ?, ?, ?, ?, ?)",
    args: [
      record.filename,
      record.contentType,
      record.size,
      record.data,
      record.githubSha ?? null,
      JSON.stringify(normalizeMediaTags(record.tags ?? [])),
    ],
  })

  scheduleSync()
}

/** Backfill the GitHub sha after the Contents API push succeeds. */
export async function setMediaSha(
  filename: string,
  githubSha: string
): Promise<void> {
  const db = requireDb()
  await ensureTable(db)
  await db.execute({
    sql: "UPDATE media SET github_sha = ? WHERE filename = ?",
    args: [githubSha, filename],
  })
}

/**
 * Optional list filter. from/to are UTC "YYYY-MM-DD HH:MM:SS" strings
 * (created_at is stored as UTC datetime); the API layer expands bare
 * "YYYY-MM-DD" to day boundaries. Passed through verbatim so the client
 * can express its local-day window exactly. q is a case-insensitive
 * substring match against the filename or tags.
 */
export interface MediaFilter {
  from?: string
  to?: string
  q?: string
  /** Exact tag match (stored lowercase; matched case-insensitively). */
  tag?: string
}

/** Escape LIKE wildcards so a user query matches literally (% and _ in a
 *  filename no longer act as pattern metacharacters). */
function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, "\\$&")
}

/** WHERE clause + args shared by listMedia and countMedia. */
function filterSql(filter?: MediaFilter): { sql: string; args: string[] } {
  const clauses: string[] = []
  const args: string[] = []
  if (filter?.from) {
    clauses.push("created_at >= ?")
    args.push(filter.from)
  }
  if (filter?.to) {
    clauses.push("created_at <= ?")
    args.push(filter.to)
  }
  if (filter?.q) {
    const pattern = `%${escapeLike(filter.q)}%`
    clauses.push(
      "(filename LIKE ? ESCAPE '\\' COLLATE NOCASE OR tags LIKE ? ESCAPE '\\' COLLATE NOCASE)"
    )
    args.push(pattern, pattern)
  }
  if (filter?.tag) {
    // Quoted match keeps "cat" from hitting "catalog".
    clauses.push("tags LIKE ? ESCAPE '\\' COLLATE NOCASE")
    args.push(`%"${escapeLike(filter.tag)}"%`)
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", args }
}

/** List media, newest first. Optional limit/offset pages the result; a
 *  date filter narrows it to an inclusive created_at range and q to a
 *  substring of the filename or tags. */
export async function listMedia(
  limit?: number,
  offset = 0,
  filter?: MediaFilter
): Promise<MediaMeta[]> {
  const db = requireDb()
  await ensureTable(db)
  const { sql: where, args } = filterSql(filter)
  const result = limit
    ? await db.execute({
        sql: `SELECT filename, content_type, size, created_at, github_sha, tags FROM media ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        args: [...args, limit, offset],
      })
    : await db.execute(
        `SELECT filename, content_type, size, created_at, github_sha, tags FROM media ${where} ORDER BY created_at DESC`,
        args
      )
  return result.rows.map((row) => ({
    name: row.filename as string,
    contentType: row.content_type as string,
    size: row.size as number,
    createdAt: row.created_at as string,
    githubSha: (row.github_sha as string | null) ?? null,
    tags: parseTags(row.tags),
  }))
}

export async function countMedia(filter?: MediaFilter): Promise<number> {
  const db = requireDb()
  await ensureTable(db)
  const { sql: where, args } = filterSql(filter)
  const result = await db.execute(
    `SELECT COUNT(*) AS n FROM media ${where}`,
    args
  )
  return Number(result.rows[0]?.n ?? 0)
}

export async function getMediaData(
  filename: string
): Promise<MediaRecord | null> {
  const db = requireDb()
  await ensureTable(db)
  const result = await db.execute({
    sql: "SELECT filename, content_type, size, data, github_sha, tags, created_at FROM media WHERE filename = ?",
    args: [filename],
  })
  const row = result.rows[0]
  if (!row) return null
  return {
    filename: row.filename as string,
    contentType: row.content_type as string,
    size: row.size as number,
    // libsql returns BLOBs as Uint8Array at runtime; the client's Value
    // union types it more loosely, so cast through unknown.
    data: row.data as unknown as Uint8Array,
    githubSha: (row.github_sha as string | null) ?? null,
    tags: parseTags(row.tags),
    createdAt: row.created_at as string,
  }
}

/** Deletes the row and returns it (with BLOB) so callers can roll back. */
export async function deleteMedia(
  filename: string
): Promise<MediaRecord | null> {
  const existing = await getMediaData(filename)
  if (!existing) return null
  const db = requireDb()
  await db.execute({
    sql: "DELETE FROM media WHERE filename = ?",
    args: [filename],
  })
  scheduleSync()
  return existing
}

/** Replace an image's tags. Returns the normalized tags, or null when the
 *  filename is unknown. scheduleSync fires only on a real write. */
export async function setMediaTags(
  filename: string,
  tags: string[]
): Promise<string[] | null> {
  const db = requireDb()
  await ensureTable(db)
  const normalized = normalizeMediaTags(tags)
  const result = await db.execute({
    sql: "UPDATE media SET tags = ? WHERE filename = ?",
    args: [JSON.stringify(normalized), filename],
  })
  if (result.rowsAffected === 0) return null
  scheduleSync()
  return normalized
}

/** Tag frequency across the whole library, independent of list filters:
 *  count desc, then tag asc. Aggregated in JS — a few thousand rows is
 *  cheaper here than a JSON1 GROUP BY, and parseTags already tolerates
 *  malformed rows. */
export async function countMediaTags(): Promise<
  { tag: string; count: number }[]
> {
  const db = requireDb()
  await ensureTable(db)
  const result = await db.execute("SELECT tags FROM media")
  const counts = new Map<string, number>()
  for (const row of result.rows) {
    for (const tag of parseTags(row.tags)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) =>
      b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0)
    )
}

import { type Db, type DbStatement, requireDb, nowIsoSql } from "./db"

// ── Schema ──────────────────────────────────────────────────────────────
// AI Radar（咨讯）：抓取的原始条目、每日精选摘要快照、后台 LLM 配置（单例）。

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ai_radar_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL,
  track TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  digest_date TEXT,
  UNIQUE (source_key, external_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_radar_items_published ON ai_radar_items(published_at);
CREATE INDEX IF NOT EXISTS idx_ai_radar_items_digest_date ON ai_radar_items(digest_date);

CREATE TABLE IF NOT EXISTS ai_radar_digests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  digest_date TEXT NOT NULL UNIQUE,
  content TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  input_count INTEGER NOT NULL DEFAULT 0,
  generated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS ai_radar_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  llm_provider TEXT NOT NULL DEFAULT 'anthropic',
  llm_api_key TEXT NOT NULL DEFAULT '',
  llm_model TEXT NOT NULL DEFAULT '',
  llm_base_url TEXT NOT NULL DEFAULT '',
  last_run_at TEXT NOT NULL DEFAULT '',
  last_run_status TEXT NOT NULL DEFAULT '',
  last_run_message TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`

let tableReady: Promise<void> | null = null

async function ensureTable(db: Db): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await db.executeMultiple(SCHEMA)
    })().catch((err) => {
      tableReady = null // reset on failure so next call retries
      throw err
    })
  }
  await tableReady
}

// ── Types ───────────────────────────────────────────────────────────────

export type AiRadarTrack = "engineering" | "research" | "investment"
export type AiLlmProvider = "anthropic" | "openai-compatible"
export type AiRadarRunStatus = "ok" | "skipped" | "failed"

export interface NewAiRadarItem {
  sourceKey: string
  track: AiRadarTrack
  externalId: string
  title: string
  url: string
  summary: string
  /** ISO-8601 UTC，统一 toISOString() 格式以便字符串比较。 */
  publishedAt: string
}

export interface AiRadarItem extends NewAiRadarItem {
  id: number
  fetchedAt: string
  digestDate: string | null
}

export interface AiRadarDigest {
  id: number
  digestDate: string
  content: string
  model: string
  inputCount: number
  generatedAt: string
}

export interface AiRadarConfig {
  llmProvider: AiLlmProvider
  llmApiKey: string
  llmModel: string
  llmBaseUrl: string
  lastRunAt: string
  lastRunStatus: AiRadarRunStatus | ""
  lastRunMessage: string
  updatedAt: string
}

export interface AiRadarConfigUpdate {
  llmProvider?: AiLlmProvider
  llmApiKey?: string
  llmModel?: string
  llmBaseUrl?: string
}

// ── Row mappers ─────────────────────────────────────────────────────────

const ITEM_COLS =
  "id, source_key, track, external_id, title, url, summary, published_at, fetched_at, digest_date"

function parseTrack(raw: unknown): AiRadarTrack {
  return raw === "research" || raw === "investment" ? raw : "engineering"
}

function rowToItem(row: Record<string, unknown>): AiRadarItem {
  return {
    id: Number(row.id),
    sourceKey: String(row.source_key ?? ""),
    track: parseTrack(row.track),
    externalId: String(row.external_id ?? ""),
    title: String(row.title ?? ""),
    url: String(row.url ?? ""),
    summary: String(row.summary ?? ""),
    publishedAt: String(row.published_at ?? ""),
    fetchedAt: String(row.fetched_at ?? ""),
    digestDate: row.digest_date == null ? null : String(row.digest_date),
  }
}

function rowToDigest(row: Record<string, unknown>): AiRadarDigest {
  return {
    id: Number(row.id),
    digestDate: String(row.digest_date ?? ""),
    content: String(row.content ?? ""),
    model: String(row.model ?? ""),
    inputCount: Number(row.input_count ?? 0),
    generatedAt: String(row.generated_at ?? ""),
  }
}

function parseProvider(raw: unknown): AiLlmProvider {
  return raw === "openai-compatible" ? "openai-compatible" : "anthropic"
}

function parseRunStatus(raw: unknown): AiRadarRunStatus | "" {
  return raw === "ok" || raw === "skipped" || raw === "failed" ? raw : ""
}

function rowToConfig(row: Record<string, unknown>): AiRadarConfig {
  return {
    llmProvider: parseProvider(row.llm_provider),
    llmApiKey: String(row.llm_api_key ?? ""),
    llmModel: String(row.llm_model ?? ""),
    llmBaseUrl: String(row.llm_base_url ?? ""),
    lastRunAt: String(row.last_run_at ?? ""),
    lastRunStatus: parseRunStatus(row.last_run_status),
    lastRunMessage: String(row.last_run_message ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  }
}

// ── Items ───────────────────────────────────────────────────────────────

/** 批量写入新抓取条目；(source_key, external_id) 已存在的静默跳过。返回新增条数。 */
export async function insertAiRadarItems(
  items: NewAiRadarItem[]
): Promise<number> {
  if (items.length === 0) return 0
  const db = requireDb()
  await ensureTable(db)
  // 多行 VALUES 分块：几百条逐条 batch 在远端 PG 上就是几百次往返
  const CHUNK = 80
  const statements: Array<{ sql: string; args: string[] }> = []
  for (let i = 0; i < items.length; i += CHUNK) {
    const chunk = items.slice(i, i + CHUNK)
    const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?)").join(", ")
    statements.push({
      sql: `INSERT INTO ai_radar_items
              (source_key, track, external_id, title, url, summary, published_at)
            VALUES ${placeholders}
            ON CONFLICT (source_key, external_id) DO NOTHING`,
      args: chunk.flatMap((item) => [
        item.sourceKey,
        item.track,
        item.externalId,
        item.title,
        item.url,
        item.summary,
        item.publishedAt,
      ]),
    })
  }
  const results = await db.batch(statements)
  return results.reduce((sum, r) => sum + r.rowsAffected, 0)
}

/**
 * 摘要候选：未进过任何摘要（或仅进过 includeDigestDate 指定的当天摘要：
 * 重生成当天摘要时旧入选条目仍可参与）、且发布于 sinceIso 之后的条目（新→旧）。
 */
export async function listAiRadarCandidateItems(opts: {
  sinceIso: string
  limit?: number
  includeDigestDate?: string
}): Promise<AiRadarItem[]> {
  const db = requireDb()
  await ensureTable(db)
  const limit = Math.max(1, Math.min(opts.limit ?? 400, 1000))
  const includeDate = opts.includeDigestDate?.trim()
  const res = includeDate
    ? await db.execute({
        sql: `SELECT ${ITEM_COLS} FROM ai_radar_items
              WHERE (digest_date IS NULL OR digest_date = ?) AND published_at >= ?
              ORDER BY published_at DESC
              LIMIT ?`,
        args: [includeDate, opts.sinceIso, limit],
      })
    : await db.execute({
        sql: `SELECT ${ITEM_COLS} FROM ai_radar_items
              WHERE digest_date IS NULL AND published_at >= ?
              ORDER BY published_at DESC
              LIMIT ?`,
        args: [opts.sinceIso, limit],
      })
  return res.rows.map((row) => rowToItem(row as unknown as Record<string, unknown>))
}

/** 把条目标记为已入某日摘要，后续抓取不会再重复送审。 */
export async function markAiRadarItemsDigested(
  ids: number[],
  digestDate: string
): Promise<void> {
  if (ids.length === 0) return
  const db = requireDb()
  await ensureTable(db)
  const placeholders = ids.map(() => "?").join(", ")
  await db.execute({
    sql: `UPDATE ai_radar_items SET digest_date = ?
          WHERE id IN (${placeholders})`,
    args: [digestDate, ...ids],
  })
}

/** 清理过期原始条目；摘要快照自带所需标题/链接，删掉不影响历史展示。 */
export async function deleteAiRadarItemsOlderThan(
  cutoffIso: string
): Promise<number> {
  const db = requireDb()
  await ensureTable(db)
  const res = await db.execute({
    sql: "DELETE FROM ai_radar_items WHERE published_at < ?",
    args: [cutoffIso],
  })
  return res.rowsAffected
}

// ── Digests ─────────────────────────────────────────────────────────────

/** 按日期写入摘要快照；同一天重跑会覆盖旧快照。 */
export async function upsertAiRadarDigest(input: {
  digestDate: string
  content: string
  model: string
  inputCount: number
}): Promise<AiRadarDigest> {
  const db = requireDb()
  await ensureTable(db)
  await db.execute({
    sql: `INSERT INTO ai_radar_digests
            (digest_date, content, model, input_count, generated_at)
          VALUES (?, ?, ?, ?, ${nowIsoSql(db)})
          ON CONFLICT (digest_date) DO UPDATE SET
            content = excluded.content,
            model = excluded.model,
            input_count = excluded.input_count,
            generated_at = excluded.generated_at`,
    args: [input.digestDate, input.content, input.model, input.inputCount],
  })
  const saved = await getAiRadarDigestByDate(input.digestDate)
  if (!saved) throw new Error("ai_radar_digests row missing after upsert")
  return saved
}

/**
 * 原子替换某日摘要：写快照 + 解除该日旧条目标记 + 标记本次入选条目。
 * 三句在同一个 batch 事务里，避免并发/中断留下「摘要是新版、条目标记是旧版」。
 */
export async function replaceAiRadarDigest(input: {
  digestDate: string
  content: string
  model: string
  inputCount: number
  pickIds: number[]
}): Promise<AiRadarDigest> {
  const db = requireDb()
  await ensureTable(db)
  const statements: DbStatement[] = [
    {
      sql: `INSERT INTO ai_radar_digests
              (digest_date, content, model, input_count, generated_at)
            VALUES (?, ?, ?, ?, ${nowIsoSql(db)})
            ON CONFLICT (digest_date) DO UPDATE SET
              content = excluded.content,
              model = excluded.model,
              input_count = excluded.input_count,
              generated_at = excluded.generated_at`,
      args: [input.digestDate, input.content, input.model, input.inputCount],
    },
    {
      sql: "UPDATE ai_radar_items SET digest_date = NULL WHERE digest_date = ?",
      args: [input.digestDate],
    },
  ]
  if (input.pickIds.length > 0) {
    const placeholders = input.pickIds.map(() => "?").join(", ")
    statements.push({
      sql: `UPDATE ai_radar_items SET digest_date = ? WHERE id IN (${placeholders})`,
      args: [input.digestDate, ...input.pickIds],
    })
  }
  await db.batch(statements)
  const saved = await getAiRadarDigestByDate(input.digestDate)
  if (!saved) throw new Error("ai_radar_digests row missing after replace")
  return saved
}

export async function getAiRadarDigestByDate(
  digestDate: string
): Promise<AiRadarDigest | null> {
  const db = requireDb()
  await ensureTable(db)
  const res = await db.execute({
    sql: `SELECT id, digest_date, content, model, input_count, generated_at
          FROM ai_radar_digests WHERE digest_date = ?`,
    args: [digestDate],
  })
  const row = res.rows[0]
  return row ? rowToDigest(row as unknown as Record<string, unknown>) : null
}

/** 公开页/后台用：按日期倒序返回摘要快照；before 为排他游标（YYYY-MM-DD，只返回更早的）。 */
export async function listAiRadarDigests(
  limit = 30,
  before?: string
): Promise<AiRadarDigest[]> {
  const db = requireDb()
  await ensureTable(db)
  const capped = Math.max(1, Math.min(limit, 200))
  const res = before
    ? await db.execute({
        sql: `SELECT id, digest_date, content, model, input_count, generated_at
              FROM ai_radar_digests
              WHERE digest_date < ?
              ORDER BY digest_date DESC
              LIMIT ?`,
        args: [before, capped],
      })
    : await db.execute({
        sql: `SELECT id, digest_date, content, model, input_count, generated_at
              FROM ai_radar_digests
              ORDER BY digest_date DESC
              LIMIT ?`,
        args: [capped],
      })
  return res.rows.map((row) =>
    rowToDigest(row as unknown as Record<string, unknown>)
  )
}

// ── Config (singleton) ──────────────────────────────────────────────────

const CONFIG_COLS =
  "llm_provider, llm_api_key, llm_model, llm_base_url, last_run_at, last_run_status, last_run_message, updated_at"

/** 仅服务端使用：返回值含明文 API Key，禁止直接透传给客户端。 */
export async function getAiRadarConfig(): Promise<AiRadarConfig> {
  const db = requireDb()
  await ensureTable(db)
  const res = await db.execute(
    `SELECT ${CONFIG_COLS} FROM ai_radar_config WHERE id = 1`
  )
  const row = res.rows[0]
  if (row) return rowToConfig(row as unknown as Record<string, unknown>)
  return {
    llmProvider: "anthropic",
    llmApiKey: "",
    llmModel: "",
    llmBaseUrl: "",
    lastRunAt: "",
    lastRunStatus: "",
    lastRunMessage: "",
    updatedAt: "",
  }
}

/** 只写传入的字段（undefined 保留原值）；llmApiKey: "" 即清除 Key。 */
export async function updateAiRadarConfig(
  patch: AiRadarConfigUpdate
): Promise<AiRadarConfig> {
  const db = requireDb()
  await ensureTable(db)
  const columns: string[] = []
  const values: string[] = []
  const add = (column: string, value: string) => {
    columns.push(column)
    values.push(value)
  }
  if (patch.llmProvider !== undefined) add("llm_provider", patch.llmProvider)
  if (patch.llmApiKey !== undefined) add("llm_api_key", patch.llmApiKey)
  if (patch.llmModel !== undefined) add("llm_model", patch.llmModel)
  if (patch.llmBaseUrl !== undefined) add("llm_base_url", patch.llmBaseUrl)

  const insertColumns = ["id", ...columns, "updated_at"].join(", ")
  const placeholders = ["1", ...columns.map(() => "?"), nowIsoSql(db)].join(", ")
  const conflictUpdates = [
    ...columns.map((column) => `${column} = excluded.${column}`),
    "updated_at = excluded.updated_at",
  ].join(",\n            ")

  await db.execute({
    sql: `INSERT INTO ai_radar_config (${insertColumns})
          VALUES (${placeholders})
          ON CONFLICT(id) DO UPDATE SET
            ${conflictUpdates}`,
    args: values,
  })
  return getAiRadarConfig()
}

/** 记录最近一次抓取/摘要运行结果（配置行尚未建时自动创建）。 */
export async function recordAiRadarRun(
  status: AiRadarRunStatus,
  message: string,
  atIso: string
): Promise<void> {
  const db = requireDb()
  await ensureTable(db)
  await db.execute({
    sql: `INSERT INTO ai_radar_config
            (id, last_run_at, last_run_status, last_run_message, updated_at)
          VALUES (1, ?, ?, ?, ${nowIsoSql(db)})
          ON CONFLICT(id) DO UPDATE SET
            last_run_at = excluded.last_run_at,
            last_run_status = excluded.last_run_status,
            last_run_message = excluded.last_run_message,
            updated_at = excluded.updated_at`,
    args: [atIso, status, message.slice(0, 500)],
  })
}

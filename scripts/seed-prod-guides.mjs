/** 把中英双语部署指南系列插入正式库。
 *  用法：DATABASE_URL=postgresql://... node scripts/seed-prod-guides.mjs
 *  （也可来自 apps/web/.env.local；SQLITE_DATABASE_URL 用于本地 SQLite）
 *  幂等：已存在的 slug 先删除再插入（重复运行安全）。
 *  日期默认当天，可用 ZLOG_SEED_DATE=YYYY-MM-DD 覆盖。 */
import { loadEnvLocal, openScriptDb, resolveDbTarget, localDate } from "./lib/db.mjs"
import { seedGuides } from "./lib/seed-guides.mjs"

loadEnvLocal()

const target = resolveDbTarget()
if (!target) {
  console.error(
    "No database configured: set DATABASE_URL (Postgres) or SQLITE_DATABASE_URL (local SQLite file)."
  )
  process.exit(1)
}

const db = await openScriptDb(target)
try {
  await seedGuides(db, process.env.ZLOG_SEED_DATE ?? localDate())
} finally {
  await db.close()
}

/** 把中英双语部署指南系列插入演示库（zlog_demo）。
 *  用法：ZLOG_DEMO_DATABASE_URL=postgresql://.../zlog_demo node scripts/seed-demo-guides.mjs
 *  未设 ZLOG_DEMO_DATABASE_URL 时取常规 PG 连接串并把库名换成 zlog_demo
 *  （演示库与正式库在同一个 Neon 项目里）。
 *  幂等：已存在的 slug 先删除再插入（重复运行安全）。
 *  日期默认当天，可用 ZLOG_SEED_DATE=YYYY-MM-DD 覆盖。 */
import { loadEnvLocal, openScriptDb, resolveDbTarget, localDate } from "./lib/db.mjs"
import { seedGuides } from "./lib/seed-guides.mjs"

loadEnvLocal()

function demoDatabaseUrl() {
  const explicit = process.env.ZLOG_DEMO_DATABASE_URL?.trim()
  if (explicit) return explicit
  const base = resolveDbTarget()
  if (!base || base.dialect !== "pg") return null
  const url = new URL(base.url)
  url.pathname = "/zlog_demo"
  return url.toString()
}

const url = demoDatabaseUrl()
if (!url) {
  console.error(
    "No demo database configured: set ZLOG_DEMO_DATABASE_URL or a Postgres DATABASE_URL."
  )
  process.exit(1)
}

const db = await openScriptDb({ dialect: "pg", url })
try {
  await seedGuides(db, process.env.ZLOG_SEED_DATE ?? localDate())
} finally {
  await db.close()
}

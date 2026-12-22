import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import net from "node:net"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { isDatabaseUnavailable } from "./db-availability.mjs"
import {
  shouldBuildFromSnapshot,
  snapshotBuildEnv,
  withSnapshotCopy,
} from "./build-snapshot.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const webDir = join(here, "..")
const repoRoot = join(webDir, "..", "..")
const snapshotDb = join(webDir, "fallback", "public-snapshot.sqlite")
const localNext = join(
  webDir,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "next.cmd" : "next"
)
const nextBin = existsSync(localNext) ? localNext : "next"

const PROBE_TIMEOUT_MS = 10_000
const PROBE_ATTEMPTS = 3
// pg / @libsql/client 是 @zlog/database 的依赖，pnpm 严格布局下只能从那里解析
const databaseRequire = createRequire(
  join(repoRoot, "packages", "database", "package.json")
)

function withProbeTimeout(promise) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(
        Object.assign(new Error(`probe timed out after ${PROBE_TIMEOUT_MS}ms`), {
          code: "PROBE_TIMEOUT",
        })
      )
    }, PROBE_TIMEOUT_MS)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** 按 Next 的优先级补全 .env；loadEnvFile 不覆盖已有值，故从高到低加载。 */
function loadEnvFiles() {
  if (typeof process.loadEnvFile !== "function") return
  for (const name of [".env.production.local", ".env.local", ".env.production", ".env"]) {
    try {
      process.loadEnvFile(join(webDir, name))
    } catch {}
  }
}

async function probeDatabase() {
  const pgUrl = ["ZLOG_DATABASE_URL", "DATABASE_URL", "POSTGRES_URL"]
    .map((name) => process.env[name]?.trim())
    .find((value) => value && /^postgres(ql)?:\/\//i.test(value))
  if (pgUrl) return probePostgres(pgUrl)

  const sqliteUrl = process.env.SQLITE_DATABASE_URL?.trim()
  if (!sqliteUrl) return { status: "missing" }
  return probeSqlite(sqliteUrl)
}

async function probePostgres(url) {
  let Pool
  try {
    ;({ Pool } = databaseRequire("pg"))
  } catch {
    return { status: "missing" }
  }
  // Node 默认 autoSelectFamily 每地址只等 250ms，跨洋 TLS 握手容易超时
  if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === "function") {
    net.setDefaultAutoSelectFamilyAttemptTimeout(2_000)
  }

  let pool
  try {
    pool = new Pool({
      connectionString: url,
      max: 1,
      connectionTimeoutMillis: PROBE_TIMEOUT_MS,
      // 卡住的查询到点自行失败并释放 client，否则 max:1 池里唯一的
      // client 永不归还，finally 的 pool.end() 会把构建永久挂住
      query_timeout: PROBE_TIMEOUT_MS,
      idleTimeoutMillis: 1_000,
      allowExitOnIdle: true,
    })
    pool.on("error", () => {})
  } catch (error) {
    return { status: "config-error", error }
  }

  let lastError
  try {
    for (let attempt = 1; attempt <= PROBE_ATTEMPTS; attempt++) {
      try {
        await withProbeTimeout(pool.query("SELECT 1"))
        return { status: "ok" }
      } catch (error) {
        lastError = error
        if (!isDatabaseUnavailable(error)) return { status: "config-error", error }
        if (attempt < PROBE_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 1_000))
        }
      }
    }
    return { status: "unavailable", error: lastError }
  } finally {
    // 给 end() 兜底上限：任何情况下都不能让构建卡在等待归还 client 上
    await Promise.race([
      pool.end().catch(() => {}),
      new Promise((resolve) => {
        setTimeout(resolve, 2_000).unref?.()
      }),
    ])
  }
}

async function probeSqlite(url) {
  let createClient
  try {
    ;({ createClient } = databaseRequire("@libsql/client"))
  } catch {
    return { status: "missing" }
  }

  let client
  try {
    client = createClient({ url })
  } catch (error) {
    return { status: "config-error", error }
  }

  let lastError
  try {
    for (let attempt = 1; attempt <= PROBE_ATTEMPTS; attempt++) {
      try {
        await withProbeTimeout(client.execute("SELECT 1"))
        return { status: "ok" }
      } catch (error) {
        lastError = error
        if (!isDatabaseUnavailable(error)) return { status: "config-error", error }
        if (attempt < PROBE_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 1_000))
        }
      }
    }
    return { status: "unavailable", error: lastError }
  } finally {
    try {
      client.close()
    } catch {}
  }
}

function runNextBuild(env) {
  const result = spawnSync(nextBin, ["build"], {
    cwd: webDir,
    env,
    stdio: "inherit",
    // Windows 上 .cmd shim 必须经 shell 启动（与 desktop 的 standalone 脚本一致）
    shell: process.platform === "win32",
  })
  return result.status ?? 1
}

/**
 * 远端不可用时用仓库内置快照预渲染公开页（ISR）。运行时仍连远端：
 * 配额恢复后首次 revalidate 就会换回线上数据；被挡期间继续发旧页面。
 */
function runSnapshotBuild(reason) {
  return withSnapshotCopy(snapshotDb, (dbPath) => {
    console.warn(
      `[build] database not usable (${reason}); ` +
        "prerendering public pages from the bundled snapshot\n" +
        "[build] pages refresh through ISR once the database accepts reads again"
    )
    return runNextBuild(snapshotBuildEnv(process.env, dbPath))
  })
}

/**
 * 远端不可用时本次构建不预热任何读库页面：注入 force-dynamic，并用
 * ZLOG_BUILD_NO_DB 让动态路由的 generateStaticParams 返回空（force-dynamic
 * 本身不跳过该阶段）。构建后无条件还原源码，失败也不能污染工作树。
 */
function runDegradedBuild() {
  const toggle = join(webDir, "scripts", "toggle-force-dynamic.mjs")
  const toggleRun = (action) =>
    spawnSync(process.execPath, [toggle, action], { cwd: webDir, stdio: "inherit" }).status ?? 1

  let code = 0
  try {
    if (toggleRun("add") !== 0) code = 1
    else code = runNextBuild({ ...process.env, ZLOG_BUILD_NO_DB: "1" })
  } finally {
    if (toggleRun("remove") !== 0) code = code || 1
  }
  return code
}

loadEnvFiles()

// 桌面 standalone 构建没有数据库，prepare-standalone 已自行注入 force-dynamic
if (process.env.NEXT_DESKTOP !== "true") {
  const probe = await probeDatabase()

  if (probe.status === "config-error") {
    console.error(
      `[build] database preflight failed (configuration error): ${probe.error?.message ?? probe.error}`
    )
    process.exit(1)
  }

  if (
    shouldBuildFromSnapshot({
      status: probe.status,
      snapshotExists: existsSync(snapshotDb),
      env: process.env,
    })
  ) {
    const reason =
      probe.status === "missing"
        ? "no database configured for this deployment"
        : probe.error?.message ?? "unknown error"
    process.exit(runSnapshotBuild(reason))
  }

  if (probe.status === "unavailable") {
    console.warn(
      `[build] database unavailable: ${probe.error?.message ?? "unknown error"}\n` +
        "[build] degrading this build: no prerender, every page renders at request time"
    )
    process.exit(runDegradedBuild())
  }
}

process.exit(runNextBuild(process.env))

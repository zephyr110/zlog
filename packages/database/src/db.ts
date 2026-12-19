import { createClient, type Client } from "@libsql/client"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { ensureSyncWorker } from "./sync"

let client: Client | null = null

function replicaReady(url: string): boolean {
  let dbPath: string
  if (url.startsWith("file://")) dbPath = fileURLToPath(url)
  else if (url.startsWith("file:")) dbPath = url.slice("file:".length)
  else return true
  // 与 libsql 的 sync_db_if_needed 一致：db 与 -info 必须成对存在，缺一个
  // 说明还没 bootstrap（或已损坏），都交给 worker 去处理。
  return existsSync(dbPath) && existsSync(`${dbPath}-info`)
}

function createLocalClient(url: string): Client {
  // 主线程只开纯本地连接：带 syncUrl 的客户端唯一持有者是 sync.ts 里后台
  // worker 线程（sync() 是同步 napi 调用，放主线程会卡死整个 HTTP 服务）。
  // Web/Vercel 不设 TURSO_SYNC_URL → 与改动前完全一致。
  return createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN })
}

// 首次启动/重建副本时本地文件还不存在：真客户端必须等 worker bootstrap
// 把 export 快照落盘后再建，此前的查询先经代理排队等到 ready。
function createDeferredClient(url: string): Client {
  let real: Promise<Client> | null = null
  const resolveReal = (): Promise<Client> => {
    if (!real) {
      real = ensureSyncWorker()
        .then(() => createLocalClient(url))
        .catch((err) => {
          real = null
          throw err
        })
    }
    return real
  }
  return new Proxy({} as Client, {
    get(_target, prop) {
      if (typeof prop === "symbol" || prop === "then") return undefined
      return (...args: unknown[]) =>
        resolveReal().then((c) => {
          const fn = (c as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>)[prop]
          return fn.apply(c, args)
        })
    },
  })
}

export function getDb(): Client | null {
  if (client) return client
  const url = process.env.TURSO_DATABASE_URL
  if (!url) return null
  // Desktop (embedded replica): TURSO_SYNC_URL 存在时同步交给后台 worker，
  // 主线程用纯本地连接读本地副本；副本尚未 bootstrap 时延迟建连。
  client = process.env.TURSO_SYNC_URL && !replicaReady(url) ? createDeferredClient(url) : createLocalClient(url)
  return client
}

/**
 * Shared "database must exist" gate for all modules. Throws with the same
 * env-var hint so a missing TURSO_DATABASE_URL surfaces identically
 * everywhere.
 */
export function requireDb(): Client {
  const db = getDb()
  if (!db) {
    throw new Error(
      "TURSO_DATABASE_URL environment variable is required. " +
        "Set it to a libsql:// or file: URL (and TURSO_AUTH_TOKEN for remote databases)."
    )
  }
  return db
}

/**
 * Module-level init-once guard with retry-on-failure, shared by every
 * table module (users, lockout, ...). Returns an async function that
 * runs `init` once and caches the promise; a failed init resets so the
 * next call retries.
 */
export function createTableGuard(init: () => Promise<void>): () => Promise<void> {
  let ready: Promise<void> | null = null
  return () => {
    if (!ready) {
      ready = init().catch((err) => {
        ready = null // reset on failure so next call retries
        throw err
      })
    }
    return ready
  }
}

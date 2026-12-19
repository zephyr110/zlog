import { startSyncWorker, type SyncWorker } from "./sync-worker"

let lastSyncAt: string | null = null
let lastSyncError: string | null = null
let syncInFlight: Promise<void> | null = null
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let workerPromise: Promise<SyncWorker> | null = null

export function isSyncConfigured(): boolean {
  return !!process.env.TURSO_SYNC_URL
}

function syncClientConfig(): Record<string, unknown> {
  return {
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
    // offline 让读写都走本地副本，远端故障（断网/配额封禁）时照常可用，
    // 由 sync() 稍后推送/拉取；关闭 readYourWrites，否则每次读都会先向
    // 云端拉帧，云端拒绝读取时每个查询都抛 Sync(...)、整站 500。
    syncUrl: process.env.TURSO_SYNC_URL,
    syncInterval: Number(process.env.TURSO_SYNC_INTERVAL ?? 300),
    offline: true,
    readYourWrites: false,
  }
}

/** 取（必要时创建）后台同步 worker；worker 退出或初始化失败后下次调用会重建。 */
export function ensureSyncWorker(): Promise<SyncWorker> {
  if (!workerPromise) {
    const p = (async () => {
      const worker = startSyncWorker(syncClientConfig())
      try {
        await worker.ready
      } catch (err) {
        worker.terminate()
        throw err
      }
      // worker 崩溃/被终止后清掉缓存，下次 runSync 重建
      void worker.exited.then(() => {
        if (workerPromise === p) workerPromise = null
      })
      return worker
    })()
    workerPromise = p
    p.catch(() => {
      if (workerPromise === p) workerPromise = null
    })
  }
  return workerPromise
}

/** 立即同步一次；并发调用共享同一个进行中的 promise。 */
export async function runSync(): Promise<void> {
  if (!isSyncConfigured()) return
  if (syncInFlight) return syncInFlight
  syncInFlight = (async () => {
    try {
      const worker = await ensureSyncWorker()
      await worker.sync()
      lastSyncAt = new Date().toISOString()
      lastSyncError = null
    } catch (err) {
      lastSyncError = err instanceof Error ? err.message : String(err)
      throw err
    } finally {
      syncInFlight = null
    }
  })()
  return syncInFlight
}

/** 写操作后的防抖同步触发器；未配置时为空操作（Vercel 上零影响）。 */
export function scheduleSync(): void {
  if (!isSyncConfigured()) return
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    void runSync().catch(() => {})
  }, 3000)
}

/**
 * 周期重试同步，兜底手动触发失败（如启动时 bootstrap 失败）后的恢复；
 * worker 内 libsql 自己也会按 syncInterval 自动同步。失败静默，下个周期再试。
 */
export function startSyncRetry(intervalMs = 5 * 60_000): () => void {
  if (!isSyncConfigured()) return () => {}
  const timer = setInterval(() => {
    void runSync().catch(() => {})
  }, intervalMs)
  return () => clearInterval(timer)
}

export function getSyncStatus() {
  return {
    configured: isSyncConfigured(),
    syncing: syncInFlight !== null,
    lastSyncAt,
    lastSyncError,
  }
}

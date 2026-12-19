import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// Shared call log so the debounce test can assert "no sync before the 3s
// window" without depending on module-level state carried over from earlier
// tests in this file (lastSyncAt persists in sync.ts across tests).
const { mockSyncLog, mockState } = vi.hoisted(() => ({
  mockSyncLog: [] as string[],
  mockState: {
    failSyncWith: null as Error | null,
    failReadyWith: null as Error | null,
    started: 0,
  },
}))

vi.mock("../src/sync-worker", () => ({
  startSyncWorker: vi.fn(() => {
    mockState.started++
    const readyFail = mockState.failReadyWith
    return {
      ready: readyFail ? Promise.reject(readyFail) : Promise.resolve(),
      sync: vi.fn(async () => {
        mockSyncLog.push("sync")
        if (mockState.failSyncWith) throw mockState.failSyncWith
      }),
      terminate: vi.fn(),
      exited: new Promise<void>(() => {}),
    }
  }),
}))

import { runSync, scheduleSync, getSyncStatus, isSyncConfigured, startSyncRetry } from "../src/sync"

describe("sync", () => {
  beforeEach(() => {
    delete process.env.TURSO_SYNC_URL
    mockState.failSyncWith = null
    mockState.failReadyWith = null
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it("isSyncConfigured 受环境变量控制", () => {
    expect(isSyncConfigured()).toBe(false)
    process.env.TURSO_SYNC_URL = "libsql://example.turso.io"
    expect(isSyncConfigured()).toBe(true)
  })

  it("未配置时 runSync 是空操作且不报错", async () => {
    await expect(runSync()).resolves.toBeUndefined()
    expect(getSyncStatus().configured).toBe(false)
    expect(mockState.started).toBe(0)
  })

  it("配置后 runSync 记录 lastSyncAt 且并发互斥", async () => {
    process.env.TURSO_SYNC_URL = "libsql://example.turso.io"
    const syncsBefore = mockSyncLog.length
    await Promise.all([runSync(), runSync()])
    // 并发互斥：两次并发调用只触发一次 worker.sync()。
    expect(mockSyncLog.length).toBe(syncsBefore + 1)
    const status = getSyncStatus()
    expect(status.configured).toBe(true)
    expect(status.lastSyncAt).toBeTruthy()
    expect(status.lastSyncError).toBeNull()
  })

  it("runSync 失败记录 lastSyncError", async () => {
    process.env.TURSO_SYNC_URL = "libsql://example.turso.io"
    mockState.failSyncWith = new Error("boom")
    await expect(runSync()).rejects.toThrow("boom")
    expect(getSyncStatus().lastSyncError).toBe("boom")
    mockState.failSyncWith = null
  })

  it("startSyncRetry 按周期触发同步，stop 后不再触发", async () => {
    process.env.TURSO_SYNC_URL = "libsql://example.turso.io"
    const syncsBefore = mockSyncLog.length

    const stop = startSyncRetry(1000)
    await vi.advanceTimersByTimeAsync(999)
    expect(mockSyncLog.length).toBe(syncsBefore)
    await vi.advanceTimersByTimeAsync(1)
    expect(mockSyncLog.length).toBe(syncsBefore + 1)

    stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(mockSyncLog.length).toBe(syncsBefore + 1)
  })

  it("未配置同步时 startSyncRetry 是空操作", async () => {
    const syncsBefore = mockSyncLog.length
    const stop = startSyncRetry(1000)
    await vi.advanceTimersByTimeAsync(5000)
    expect(mockSyncLog.length).toBe(syncsBefore)
    stop()
  })

  it("scheduleSync 3 秒防抖后触发一次同步", async () => {
    process.env.TURSO_SYNC_URL = "libsql://example.turso.io"
    const syncsBefore = mockSyncLog.length
    scheduleSync()
    scheduleSync()
    // 防抖窗口（<3 秒）内不触发同步。
    await vi.advanceTimersByTimeAsync(2900)
    expect(mockSyncLog.length).toBe(syncsBefore)
    // 3 秒后合并两次调度，只触发一次同步。
    await vi.advanceTimersByTimeAsync(200)
    expect(mockSyncLog.length).toBe(syncsBefore + 1)
    expect(getSyncStatus().lastSyncAt).toBeTruthy()
  })

  it("worker 初始化失败记录 lastSyncError，且下次 runSync 重建 worker", async () => {
    vi.resetModules()
    process.env.TURSO_SYNC_URL = "libsql://example.turso.io"
    mockState.started = 0
    mockState.failReadyWith = new Error("bootstrap failed")
    const fresh = await import("../src/sync")

    await expect(fresh.runSync()).rejects.toThrow("bootstrap failed")
    expect(fresh.getSyncStatus().lastSyncError).toBe("bootstrap failed")
    expect(mockState.started).toBe(1)

    mockState.failReadyWith = null
    const syncsBefore = mockSyncLog.length
    await fresh.runSync()
    expect(mockState.started).toBe(2)
    expect(mockSyncLog.length).toBe(syncsBefore + 1)
    expect(fresh.getSyncStatus().lastSyncError).toBeNull()
  })
})

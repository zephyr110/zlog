import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const { createClientCalls, workerControl } = vi.hoisted(() => ({
  createClientCalls: [] as unknown[],
  workerControl: {
    started: 0,
    makeReady: (): Promise<void> => Promise.resolve(),
  },
}))

vi.mock("@libsql/client", () => ({
  createClient: vi.fn((opts: unknown) => {
    createClientCalls.push(opts)
    return {
      execute: vi.fn(async () => ({ rows: ["from-client"] })),
    }
  }),
}))

vi.mock("../src/sync-worker", () => ({
  startSyncWorker: vi.fn(() => {
    workerControl.started++
    return {
      ready: workerControl.makeReady(),
      sync: vi.fn(async () => {}),
      terminate: vi.fn(),
      exited: new Promise<void>(() => {}),
    }
  }),
}))

describe("getDb 的嵌入式副本配置", () => {
  const dirs: string[] = []
  let dbPath = ""

  beforeEach(() => {
    vi.resetModules()
    createClientCalls.length = 0
    workerControl.started = 0
    workerControl.makeReady = () => Promise.resolve()
    delete process.env.TURSO_DATABASE_URL
    delete process.env.TURSO_AUTH_TOKEN
    delete process.env.TURSO_SYNC_URL
    const dir = mkdtempSync(join(tmpdir(), "zlog-db-test-"))
    dirs.push(dir)
    dbPath = join(dir, "zlog.db")
  })

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it("副本文件齐全时主线程只开纯本地连接，同步交给后台 worker", async () => {
    writeFileSync(dbPath, "")
    writeFileSync(`${dbPath}-info`, "{}")
    process.env.TURSO_DATABASE_URL = `file:${dbPath}`
    process.env.TURSO_SYNC_URL = "libsql://example.turso.io"
    process.env.TURSO_AUTH_TOKEN = "test-token"

    const { getDb } = await import("../src/db")
    getDb()

    expect(createClientCalls).toHaveLength(1)
    const opts = createClientCalls[0] as Record<string, unknown>
    expect(opts).toMatchObject({ url: `file:${dbPath}`, authToken: "test-token" })
    expect(opts.syncUrl).toBeUndefined()
    expect(opts.syncInterval).toBeUndefined()
    expect(opts.offline).toBeUndefined()
    expect(opts.readYourWrites).toBeUndefined()
    expect(workerControl.started).toBe(0)
  })

  it("副本缺失时先等 worker bootstrap 完成再建本地连接", async () => {
    process.env.TURSO_DATABASE_URL = `file:${dbPath}`
    process.env.TURSO_SYNC_URL = "libsql://example.turso.io"
    process.env.TURSO_AUTH_TOKEN = "test-token"
    let releaseReady!: () => void
    workerControl.makeReady = () =>
      new Promise<void>((resolve) => {
        releaseReady = resolve
      })

    const { getDb } = await import("../src/db")
    const db = getDb()!
    const pending = db.execute("SELECT 1")
    await Promise.resolve()

    // ready 未完成：worker 已启动，但不该自己开本地连接
    expect(workerControl.started).toBe(1)
    expect(createClientCalls).toHaveLength(0)

    releaseReady()
    await expect(pending).resolves.toEqual({ rows: ["from-client"] })
    expect(createClientCalls).toHaveLength(1)
    expect((createClientCalls[0] as Record<string, unknown>).syncUrl).toBeUndefined()
  })

  it("bootstrap 失败时查询报错，下次调用重建 worker 并成功", async () => {
    process.env.TURSO_DATABASE_URL = `file:${dbPath}`
    process.env.TURSO_SYNC_URL = "libsql://example.turso.io"
    workerControl.makeReady = () => Promise.reject(new Error("bootstrap failed"))

    const { getDb } = await import("../src/db")
    const db = getDb()!
    await expect(db.execute("SELECT 1")).rejects.toThrow("bootstrap failed")
    expect(workerControl.started).toBe(1)

    workerControl.makeReady = () => Promise.resolve()
    await expect(db.execute("SELECT 1")).resolves.toEqual({ rows: ["from-client"] })
    expect(workerControl.started).toBe(2)
  })

  it("未配置同步时不带副本选项", async () => {
    process.env.TURSO_DATABASE_URL = "file:/tmp/zlog-db-test-absent.db"

    const { getDb } = await import("../src/db")
    getDb()

    expect(createClientCalls).toHaveLength(1)
    const opts = createClientCalls[0] as Record<string, unknown>
    expect(opts.syncUrl).toBeUndefined()
    expect(opts.offline).toBeUndefined()
    expect(opts.readYourWrites).toBeUndefined()
  })
})

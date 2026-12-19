import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { startSyncWorker } from "../src/sync-worker"

// 假客户端：按 config 控制 createClient 抛错 / sync 抛错 / sync 阻塞线程
const FAKE_CLIENT = `
exports.createClient = (config) => {
  if (config.failInit) throw new Error("init boom")
  return {
    sync: async () => {
      if (config.syncError) throw new Error(config.syncError)
      if (config.blockMs) {
        const sab = new SharedArrayBuffer(4)
        Atomics.wait(new Int32Array(sab), 0, 0, config.blockMs)
      }
      return { frames_synced: 1 }
    },
  }
}
`

describe("sync-worker 消息协议", () => {
  const dirs: string[] = []
  let clientPath = ""

  beforeEach(() => {
    const dir = mkdtempSync(join(tmpdir(), "zlog-sync-worker-test-"))
    dirs.push(dir)
    clientPath = join(dir, "fake-client.cjs")
    writeFileSync(clientPath, FAKE_CLIENT)
  })

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it("ready 后 sync 成功 resolve", async () => {
    const worker = startSyncWorker({}, clientPath)
    await worker.ready
    await expect(worker.sync()).resolves.toBeUndefined()
    worker.terminate()
    await worker.exited
  })

  it("worker 侧 sync 错误信息原样回传", async () => {
    const worker = startSyncWorker({ syncError: "WalConflict: boom" }, clientPath)
    await worker.ready
    await expect(worker.sync()).rejects.toThrow("WalConflict: boom")
    worker.terminate()
    await worker.exited
  })

  it("worker 初始化失败时 ready 与 sync 都 reject", async () => {
    const worker = startSyncWorker({ failInit: true }, clientPath)
    await expect(worker.ready).rejects.toThrow("init boom")
    await expect(worker.sync()).rejects.toThrow()
    await worker.exited
  })

  it("worker 里同步阻塞时主线程照常跑", async () => {
    const worker = startSyncWorker({ blockMs: 400 }, clientPath)
    await worker.ready
    let ticks = 0
    const timer = setInterval(() => ticks++, 20)
    await worker.sync()
    clearInterval(timer)
    // 400ms 阻塞期间主线程定时器应触发多次（若同步在主线程会几乎为 0）
    expect(ticks).toBeGreaterThanOrEqual(5)
    worker.terminate()
    await worker.exited
  })

  it("terminate 后 sync 直接 reject", async () => {
    const worker = startSyncWorker({}, clientPath)
    await worker.ready
    worker.terminate()
    await worker.exited
    await expect(worker.sync()).rejects.toThrow("同步 worker 已退出")
  })
})

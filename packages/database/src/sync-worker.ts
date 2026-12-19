import { Worker } from "node:worker_threads"
import { createRequire } from "node:module"
import path from "node:path"

export interface SyncWorker {
  /** worker 初始化（含首次 bootstrap 拉快照）完成；失败时 reject。 */
  ready: Promise<void>
  /** 触发一次同步；失败时 reject 原始错误信息。 */
  sync(): Promise<void>
  terminate(): void
  /** worker 退出（崩溃或主动终止）时 resolve。 */
  exited: Promise<void>
}

// libsql 的 sync() 是同步 napi 调用，在服务器主线程执行会卡死整个 HTTP
// 服务（启动白屏、上传无响应）；bootstrap 拉全量快照同样阻塞。所以带
// syncUrl 的客户端只放在这个独立线程里，主线程（db.ts）只开纯本地连接。
const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads")
let client = null
let initError = null
try {
  const { createClient } = require(workerData.clientPath)
  client = createClient(workerData.config)
} catch (err) {
  initError = err && err.message ? err.message : String(err)
}
parentPort.postMessage({ type: "ready", ok: !initError, error: initError })
if (client) {
  parentPort.on("message", async (msg) => {
    if (!msg || msg.type !== "sync") return
    try {
      await client.sync()
      parentPort.postMessage({ type: "sync-result", id: msg.id, ok: true })
    } catch (err) {
      parentPort.postMessage({ type: "sync-result", id: msg.id, ok: false, error: err && err.message ? err.message : String(err) })
    }
  })
}
`

// worker 是 eval 的源码，没有自己的模块路径；在打包后的 standalone 布局里
// @libsql/client 被外部化成带哈希的名字，plain require 解析不到，只有 pnpm
// 提升出来的 .pnpm/node_modules 链接里有原名，所以按 cwd 逐级找。
function resolveLibsqlClient(): string {
  const bases = [
    path.join(process.cwd(), "__zlog_resolve__.js"),
    path.join(process.cwd(), "node_modules/.pnpm/node_modules/__zlog_resolve__.js"),
    path.join(process.cwd(), "../../node_modules/.pnpm/node_modules/__zlog_resolve__.js"),
  ]
  for (const base of bases) {
    try {
      return createRequire(base).resolve("@libsql/client")
    } catch {}
  }
  throw new Error("无法解析 @libsql/client（同步 worker 需要它）")
}

/** clientPath 仅测试注入假客户端用；生产走默认解析。 */
export function startSyncWorker(config: Record<string, unknown>, clientPath?: string): SyncWorker {
  if (!clientPath) {
    try {
      clientPath = resolveLibsqlClient()
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err))
      return {
        ready: Promise.reject(error),
        sync: () => Promise.reject(error),
        terminate: () => {},
        exited: Promise.resolve(),
      }
    }
  }

  const worker = new Worker(WORKER_SOURCE, {
    eval: true,
    workerData: { clientPath, config },
  })
  // 不让 worker 句柄拖住进程退出；服务器自身有监听句柄保活。
  worker.unref()

  let terminated = false
  let resolveReady!: () => void
  let rejectReady!: (err: Error) => void
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  // 调用方可能尚未 await ready 就退出，避免 unhandledRejection。
  ready.catch(() => {})

  const pending = new Map<number, { resolve: () => void; reject: (err: Error) => void }>()
  let nextId = 1
  let resolveExited!: () => void
  const exited = new Promise<void>((resolve) => {
    resolveExited = resolve
  })

  const failAll = (err: Error) => {
    rejectReady(err)
    for (const p of pending.values()) p.reject(err)
    pending.clear()
  }

  worker.on("message", (msg: { type?: string; ok?: boolean; error?: string; id?: number }) => {
    if (!msg) return
    if (msg.type === "ready") {
      if (msg.ok) {
        resolveReady()
      } else {
        rejectReady(new Error(msg.error ?? "同步 worker 初始化失败"))
        terminated = true
        void worker.terminate()
      }
    } else if (msg.type === "sync-result" && typeof msg.id === "number") {
      const p = pending.get(msg.id)
      if (!p) return
      pending.delete(msg.id)
      if (msg.ok) p.resolve()
      else p.reject(new Error(msg.error ?? "同步失败"))
    }
  })
  worker.on("error", (err) => {
    terminated = true
    failAll(err instanceof Error ? err : new Error(String(err)))
  })
  worker.on("exit", () => {
    terminated = true
    failAll(new Error("同步 worker 已退出"))
    resolveExited()
  })

  return {
    ready,
    sync() {
      if (terminated) return Promise.reject(new Error("同步 worker 已退出"))
      return new Promise<void>((resolve, reject) => {
        const id = nextId++
        pending.set(id, { resolve, reject })
        worker.postMessage({ type: "sync", id })
      })
    },
    terminate() {
      terminated = true
      void worker.terminate()
    },
    exited,
  }
}

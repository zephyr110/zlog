import net from "node:net"
import tls from "node:tls"
import { Duplex } from "node:stream"

/**
 * 经 HTTP CONNECT / SOCKS5 代理连 Postgres 的 socket 工厂。
 *
 * node-postgres 不读 HTTPS_PROXY / ALL_PROXY 这类环境变量。桌面端在 VPN
 * 代理网络下直连 Neon 经常 ETIMEDOUT，postgres 协议握手失败后后台所有
 * 查库接口跟着超时。这里用 pg 的 stream 钩子给每条连接建隧道；没有代理
 * 或目标命中 NO_PROXY 时退回直连。
 */

type Env = Record<string, string | undefined>

export interface PgTunnelStream extends Duplex {
  connect(port: number, host: string): void
  setNoDelay(noDelay?: boolean): void
  setKeepAlive(enable?: boolean, initialDelay?: number): void
}

interface ProxyEndpoint {
  protocol: "http:" | "https:" | "socks5:" | "socks5h:"
  host: string
  port: number
  username: string
  password: string
}

const PROXY_ENV_KEYS = [
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "ALL_PROXY",
  "all_proxy",
] as const

// 与桌面端 server-env 注入的 NO_PROXY 保持一致；本机目标永远直连。
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"])
const PROXY_PROBE_TIMEOUT_MS = 600
const MAX_HANDSHAKE_HEADER_BYTES = 16 * 1024

function normalizeProxyProtocol(
  protocol: string
): ProxyEndpoint["protocol"] | undefined {
  switch (protocol.toLowerCase()) {
    case "http:":
      return "http:"
    case "https:":
      return "https:"
    case "socks:":
    case "socks5:":
      return "socks5:"
    case "socks5h:":
      return "socks5h:"
    default:
      return undefined
  }
}

/** 把用户输入的代理串规范成 `协议://[用户:密码@]主机:端口`；不合法返回 undefined。 */
export function normalizeProxyUrl(raw: string | undefined): string | undefined {
  let text = raw?.trim()
  if (!text) return undefined
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    return undefined
  }
  const protocol = normalizeProxyProtocol(parsed.protocol)
  if (!protocol) return undefined
  const host = parsed.hostname.replace(/^\[|\]$/g, "")
  if (!host) return undefined
  const port = Number(
    parsed.port || (protocol === "https:" ? 443 : protocol === "http:" ? 80 : NaN)
  )
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return undefined
  const auth =
    parsed.username || parsed.password
      ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ""}@`
      : ""
  const hostPart = host.includes(":") ? `[${host}]` : host
  return `${protocol}//${auth}${hostPart}:${port}`
}

export function parsePgProxyEnv(env: Env = process.env): string | undefined {
  for (const key of PROXY_ENV_KEYS) {
    const normalized = normalizeProxyUrl(env[key])
    if (normalized) return normalized
  }
  return undefined
}

export function isLoopbackHost(host: string): boolean {
  const target = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
  return LOOPBACK_HOSTS.has(target) || target.startsWith("127.")
}

/** NO_PROXY 条目匹配：精确主机、子域名、`*` 通配；忽略端口、协议与逗号空格。 */
export function matchesNoProxy(
  host: string,
  noProxy: string | undefined
): boolean {
  if (!noProxy) return false
  const target = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
  if (!target) return false
  for (const rawEntry of noProxy.split(",")) {
    let entry = rawEntry.trim().toLowerCase()
    if (!entry) continue
    if (entry === "*") return true
    entry = entry.replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    entry = entry.split("/")[0] ?? ""
    if (!entry) continue
    if (entry.startsWith("[")) {
      entry = entry.replace(/^\[|\](:\d+)?$/g, "")
    } else if (entry.split(":").length === 2) {
      entry = entry.split(":")[0] ?? ""
    }
    entry = entry.replace(/^\*?\./, "")
    if (!entry) continue
    if (target === entry || target.endsWith(`.${entry}`)) return true
  }
  return false
}

export function redactProxyUrl(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.host}`
  } catch {
    return "proxy"
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function parseProxyEndpoint(url: string): ProxyEndpoint {
  const parsed = new URL(url)
  const protocol = normalizeProxyProtocol(parsed.protocol)
  if (!protocol) throw new Error(`unsupported proxy protocol: ${parsed.protocol}`)
  const host = parsed.hostname.replace(/^\[|\]$/g, "")
  const port = Number(
    parsed.port || (protocol === "https:" ? 443 : protocol === "http:" ? 80 : NaN)
  )
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error("invalid proxy URL")
  }
  return {
    protocol,
    host,
    port,
    username: safeDecode(parsed.username),
    password: safeDecode(parsed.password),
  }
}

/**
 * 是否该尝试代理：Vercel 线上/预览环境已有自己的出口，不消耗代理；
 * 其余进程挂了代理环境变量就返回候选 URL（可达性留到建连时判断）。
 */
export function pgProxyCandidate(env: Env = process.env): string | undefined {
  const vercelEnv = env.VERCEL_ENV?.trim()
  if (vercelEnv === "production" || vercelEnv === "preview") return undefined
  return parsePgProxyEnv(env)
}

function probeTcp(
  host: string,
  port: number,
  timeoutMs: number
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      socket.removeAllListeners()
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once("connect", () => finish(true))
    socket.once("error", () => finish(false))
  })
}

export type PgProxyResolver = () => Promise<string | undefined>

/**
 * 每次建连前选代理：本机代理先做 TCP 探测（VPN 关掉后自动退回直连，
 * 探测只有毫秒级，所以不长期缓存，恢复 VPN 后也能自愈）；远端代理直接用。
 */
export function createPgProxyResolver(env: Env = process.env): PgProxyResolver {
  const candidate = pgProxyCandidate(env)
  if (!candidate) return async () => undefined
  let warned = false
  return async () => {
    let endpoint: ProxyEndpoint
    try {
      endpoint = parseProxyEndpoint(candidate)
    } catch {
      return undefined
    }
    if (!isLoopbackHost(endpoint.host)) return candidate
    const reachable = await probeTcp(
      endpoint.host,
      endpoint.port,
      PROXY_PROBE_TIMEOUT_MS
    )
    if (!reachable) {
      if (!warned) {
        warned = true
        console.warn(
          `[db] proxy ${redactProxyUrl(candidate)} is not reachable, connecting directly`
        )
      }
      return undefined
    }
    warned = false
    return candidate
  }
}

/** 读取握手响应的小缓冲读取器；交给 attach 之前必须 stop()。 */
class HandshakeReader {
  private buffer = Buffer.alloc(0)
  private failure: Error | null = null
  private notify: (() => void) | null = null

  constructor(private readonly socket: net.Socket | tls.TLSSocket) {
    socket.on("data", this.onData)
    socket.on("error", this.onError)
    socket.on("close", this.onClose)
  }

  private onData = (chunk: Buffer) => {
    this.buffer = Buffer.concat([this.buffer, chunk])
    this.wake()
  }

  private onError = (err: Error) => {
    this.failure ??= err
    this.wake()
  }

  private onClose = () => {
    this.failure ??= new Error("proxy closed the connection")
    this.wake()
  }

  private wake(): void {
    const notify = this.notify
    this.notify = null
    notify?.()
  }

  private wait(): Promise<void> {
    return new Promise((resolve) => {
      this.notify = resolve
    })
  }

  async readExact(length: number): Promise<Buffer> {
    while (this.buffer.length < length) {
      if (this.failure) throw this.failure
      await this.wait()
    }
    const out = this.buffer.subarray(0, length)
    this.buffer = this.buffer.subarray(length)
    return out
  }

  async readUntil(token: string, maxBytes: number): Promise<Buffer> {
    for (;;) {
      const index = this.buffer.indexOf(token, 0, "latin1")
      if (index >= 0) {
        const head = this.buffer.subarray(0, index)
        this.buffer = this.buffer.subarray(index + token.length)
        return head
      }
      if (this.buffer.length > maxBytes) {
        throw new Error("proxy response header too large")
      }
      if (this.failure) throw this.failure
      await this.wait()
    }
  }

  takeRemaining(): Buffer {
    const rest = this.buffer
    this.buffer = Buffer.alloc(0)
    return rest
  }

  stop(): void {
    this.socket.off("data", this.onData)
    this.socket.off("error", this.onError)
    this.socket.off("close", this.onClose)
  }
}

async function httpConnect(
  socket: net.Socket | tls.TLSSocket,
  endpoint: ProxyEndpoint,
  host: string,
  port: number
): Promise<Buffer> {
  const reader = new HandshakeReader(socket)
  try {
    const authority =
      host.includes(":") && !host.startsWith("[")
        ? `[${host}]:${port}`
        : `${host}:${port}`
    const lines = [`CONNECT ${authority} HTTP/1.1`, `Host: ${authority}`]
    if (endpoint.username || endpoint.password) {
      const credential = Buffer.from(
        `${endpoint.username}:${endpoint.password}`
      ).toString("base64")
      lines.push(`Proxy-Authorization: Basic ${credential}`)
    }
    socket.write(`${lines.join("\r\n")}\r\n\r\n`)
    const head = (
      await reader.readUntil("\r\n\r\n", MAX_HANDSHAKE_HEADER_BYTES)
    ).toString("latin1")
    const statusLine = head.split("\r\n")[0] ?? ""
    const match = /^HTTP\/1\.[01] (\d{3})/.exec(statusLine)
    if (!match || match[1] !== "200") {
      throw new Error(`proxy CONNECT failed: ${statusLine || "empty response"}`)
    }
    return reader.takeRemaining()
  } catch (error) {
    socket.destroy()
    throw error
  } finally {
    reader.stop()
  }
}

async function socksConnect(
  socket: net.Socket | tls.TLSSocket,
  endpoint: ProxyEndpoint,
  host: string,
  port: number
): Promise<Buffer> {
  const reader = new HandshakeReader(socket)
  try {
    const hasAuth = Boolean(endpoint.username || endpoint.password)
    socket.write(Buffer.from(hasAuth ? [0x05, 0x02, 0x00, 0x02] : [0x05, 0x01, 0x00]))
    const greeting = await reader.readExact(2)
    if (greeting.readUInt8(0) !== 0x05) {
      throw new Error("socks proxy: unexpected protocol version")
    }
    const method = greeting.readUInt8(1)
    if (method === 0x02) {
      if (!hasAuth) throw new Error("socks proxy: authentication required")
      const username = Buffer.from(endpoint.username, "utf8")
      const password = Buffer.from(endpoint.password, "utf8")
      if (username.length > 255 || password.length > 255) {
        throw new Error("socks proxy: credentials too long")
      }
      socket.write(
        Buffer.concat([
          Buffer.from([0x01, username.length]),
          username,
          Buffer.from([password.length]),
          password,
        ])
      )
      const auth = await reader.readExact(2)
      if (auth.readUInt8(1) !== 0x00) {
        throw new Error("socks proxy: authentication failed")
      }
    } else if (method !== 0x00) {
      throw new Error(`socks proxy: no acceptable auth method (${method})`)
    }

    // 主机名统一按域名（0x03）交给代理解析，socks5 与 socks5h 行为一致。
    let address: Buffer
    if (net.isIPv4(host)) {
      address = Buffer.concat([
        Buffer.from([0x01]),
        Buffer.from(host.split(".").map((part) => Number(part))),
      ])
    } else {
      const outbound = Buffer.from(host, "utf8")
      if (outbound.length > 255) throw new Error("socks proxy: hostname too long")
      address = Buffer.concat([Buffer.from([0x03, outbound.length]), outbound])
    }
    socket.write(
      Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00]),
        address,
        Buffer.from([(port >> 8) & 0xff, port & 0xff]),
      ])
    )

    const reply = await reader.readExact(4)
    if (reply.readUInt8(0) !== 0x05) throw new Error("socks proxy: malformed reply")
    const code = reply.readUInt8(1)
    if (code !== 0x00) throw new Error(`socks proxy: connect failed (code ${code})`)
    const addressType = reply.readUInt8(3)
    if (addressType === 0x01) {
      await reader.readExact(6)
    } else if (addressType === 0x04) {
      await reader.readExact(18)
    } else if (addressType === 0x03) {
      const length = (await reader.readExact(1)).readUInt8(0)
      await reader.readExact(length + 2)
    } else {
      throw new Error(`socks proxy: unknown address type ${addressType}`)
    }
    return reader.takeRemaining()
  } catch (error) {
    socket.destroy()
    throw error
  } finally {
    reader.stop()
  }
}

function waitForConnection(
  socket: net.Socket | tls.TLSSocket,
  secure: boolean
): Promise<void> {
  return new Promise((resolve, reject) => {
    const event = secure ? "secureConnect" : "connect"
    const cleanup = () => {
      socket.off(event, onConnect)
      socket.off("error", onError)
      socket.off("close", onClose)
    }
    const onConnect = () => {
      cleanup()
      resolve()
    }
    const onError = (err: Error) => {
      cleanup()
      reject(err)
    }
    // 不带 error 的 close（例如建连途中被 destroy）也要让 promise 落地，否则 open() 永久挂起
    const onClose = () => {
      cleanup()
      reject(new Error("connection closed before it was established"))
    }
    socket.once(event, onConnect)
    socket.once("error", onError)
    socket.once("close", onClose)
  })
}

interface PendingWrite {
  chunk: Buffer
  callback: (error?: Error | null) => void
}

/**
 * 伪装成 net.Socket 的 Duplex：pg 的 Connection 会 new 一个、调 connect(port, host)、
 * 等 'connect' 事件，再把 stream 包进 TLSSocket 做 SSL 升级。握手期间的写入先排队。
 */
class ProxyTunnelSocket extends Duplex implements PgTunnelStream {
  private raw: net.Socket | tls.TLSSocket | null = null
  private ready = false
  private queued: PendingWrite[] = []
  private endCallback: ((error?: Error | null) => void) | null = null
  private noDelay = false
  private keepAlive: { enable: boolean; initialDelay?: number } | null = null

  constructor(
    private readonly selectProxy: (
      host: string,
      port: number
    ) => Promise<string | undefined>
  ) {
    super()
  }

  setNoDelay(noDelay = true): void {
    this.noDelay = noDelay
    this.raw?.setNoDelay(noDelay)
  }

  setKeepAlive(enable = false, initialDelay?: number): void {
    this.keepAlive = { enable, initialDelay }
    this.raw?.setKeepAlive(enable, initialDelay)
  }

  connect(port: number, host: string): void {
    void this.open(port, host).catch((err: Error) => {
      if (!this.destroyed) this.destroy(err)
    })
  }

  private async open(port: number, host: string): Promise<void> {
    const proxyUrl = await this.selectProxy(host, port)
    if (this.destroyed) return

    if (!proxyUrl) {
      const socket = net.connect({ host, port })
      this.raw = socket
      socket.setNoDelay(this.noDelay)
      await waitForConnection(socket, false)
      this.attach(socket)
      return
    }

    const endpoint = parseProxyEndpoint(proxyUrl)
    const socket =
      endpoint.protocol === "https:"
        ? tls.connect({
            host: endpoint.host,
            port: endpoint.port,
            servername: net.isIP(endpoint.host) ? undefined : endpoint.host,
          })
        : net.connect({ host: endpoint.host, port: endpoint.port })
    this.raw = socket
    await waitForConnection(socket, endpoint.protocol === "https:")
    if (this.destroyed) {
      socket.destroy()
      return
    }
    const leftover =
      endpoint.protocol === "http:" || endpoint.protocol === "https:"
        ? await httpConnect(socket, endpoint, host, port)
        : await socksConnect(socket, endpoint, host, port)
    this.attach(socket, leftover)
  }

  private attach(socket: net.Socket | tls.TLSSocket, leftover?: Buffer): void {
    if (this.destroyed || socket.destroyed) {
      socket.destroy()
      if (!this.destroyed) {
        this.destroy(new Error("proxy tunnel closed during handshake"))
      }
      return
    }
    this.raw = socket
    socket.setNoDelay(this.noDelay)
    if (this.keepAlive) socket.setKeepAlive(this.keepAlive.enable, this.keepAlive.initialDelay)
    socket.on("data", (chunk: Buffer) => {
      if (!this.push(chunk)) socket.pause()
    })
    socket.on("end", () => {
      this.push(null)
    })
    socket.on("close", () => {
      // 对端 FIN 也要销毁隧道：pg 的 Connection 只靠 stream 的 close 感知断线，
      // 半开的隧道会让下一条查询无声写进队列、客户端永远占着连接（池只有 3 个槽）。
      if (!this.destroyed) this.destroy()
    })
    socket.on("error", (err: Error) => {
      if (!this.destroyed) this.destroy(err)
    })
    this.ready = true
    if (leftover && leftover.length > 0) this.push(leftover)
    for (const pending of this.queued) socket.write(pending.chunk, pending.callback)
    this.queued = []
    if (this.endCallback) {
      const callback = this.endCallback
      this.endCallback = null
      socket.end(callback)
    }
    this.emit("connect")
  }

  _read(): void {
    this.raw?.resume()
  }

  _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void
  ): void {
    if (this.ready && this.raw && !this.raw.destroyed) {
      this.raw.write(chunk, callback)
    } else if (this.ready) {
      // 隧道已断：明确报错，不能让写入悄无声息地排在永远不被消费的队列里
      callback(new Error("proxy tunnel closed"))
    } else {
      this.queued.push({ chunk, callback })
    }
  }

  _final(callback: (error?: Error | null) => void): void {
    if (this.ready && this.raw && !this.raw.destroyed) {
      this.raw.end(callback)
    } else if (this.ready) {
      callback()
    } else {
      this.endCallback = callback
    }
  }

  _destroy(
    error: Error | null,
    callback: (error?: Error | null) => void
  ): void {
    const raw = this.raw
    this.raw = null
    this.ready = false
    raw?.destroy()
    const queued = this.queued
    this.queued = []
    for (const pending of queued) {
      pending.callback(error ?? new Error("proxy tunnel closed"))
    }
    const endCallback = this.endCallback
    this.endCallback = null
    endCallback?.(error ?? undefined)
    callback(error)
  }
}

/** 给 pg Pool 的 `stream` 选项用：每次建连返回一个新的隧道 socket。 */
export function createPgProxyStreamFactory(env: Env = process.env): () => PgTunnelStream {
  const resolveProxy = createPgProxyResolver(env)
  const noProxy = env.NO_PROXY ?? env.no_proxy
  return () =>
    new ProxyTunnelSocket(async (host) => {
      if (isLoopbackHost(host) || matchesNoProxy(host, noProxy)) return undefined
      return resolveProxy()
    })
}

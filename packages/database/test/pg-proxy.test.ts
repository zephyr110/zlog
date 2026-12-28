import { describe, it, expect, afterEach } from "vitest"
import net from "node:net"
import type { Duplex } from "node:stream"
import {
  createPgProxyResolver,
  createPgProxyStreamFactory,
  isLoopbackHost,
  matchesNoProxy,
  normalizeProxyUrl,
  parsePgProxyEnv,
  pgProxyCandidate,
  redactProxyUrl,
  type PgTunnelStream,
} from "../src/pg-proxy"

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.()
  }
})

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject)
      resolve((server.address() as net.AddressInfo).port)
    })
  })
}

async function trackServer(
  server: net.Server,
  sockets: Set<net.Socket>
): Promise<number> {
  const port = await listen(server)
  cleanups.push(async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  return port
}

function createByteReader(socket: net.Socket) {
  let buffer = Buffer.alloc(0)
  let failure: Error | null = null
  let waiter: (() => void) | null = null
  const wake = () => {
    const notify = waiter
    waiter = null
    notify?.()
  }
  const onData = (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    wake()
  }
  const onError = (err: Error) => {
    failure ??= err
    wake()
  }
  const onClose = () => {
    failure ??= new Error("socket closed")
    wake()
  }
  socket.on("data", onData)
  socket.on("error", onError)
  socket.on("close", onClose)
  const wait = () => new Promise<void>((resolve) => { waiter = resolve })
  return {
    async read(length: number): Promise<Buffer> {
      while (buffer.length < length) {
        if (failure) throw failure
        await wait()
      }
      const out = buffer.subarray(0, length)
      buffer = buffer.subarray(length)
      return out
    },
    async readUntil(token: string): Promise<Buffer> {
      for (;;) {
        const index = buffer.indexOf(token, 0, "latin1")
        if (index >= 0) {
          const head = buffer.subarray(0, index)
          buffer = buffer.subarray(index + token.length)
          return head
        }
        if (failure) throw failure
        await wait()
      }
    },
    detach() {
      socket.off("data", onData)
      socket.off("error", onError)
      socket.off("close", onClose)
    },
  }
}

async function startHttpProxy(
  options: { status?: string; requireAuth?: string } = {}
) {
  const seen: Array<{ method?: string; target?: string; auth?: string }> = []
  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    void (async () => {
      const reader = createByteReader(socket)
      try {
        const head = (await reader.readUntil("\r\n\r\n")).toString("latin1")
        reader.detach()
        const lines = head.split("\r\n")
        const requestLine = lines[0]?.split(" ") ?? []
        const authLine = lines.find((line) =>
          line.toLowerCase().startsWith("proxy-authorization:")
        )
        const entry = {
          method: requestLine[0],
          target: requestLine[1],
          auth: authLine?.slice(authLine.indexOf(":") + 1).trim(),
        }
        seen.push(entry)
        if (options.requireAuth) {
          const expected = `Basic ${Buffer.from(options.requireAuth).toString("base64")}`
          if (entry.auth !== expected) {
            socket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n")
            return
          }
        }
        socket.write(options.status ?? "HTTP/1.1 200 Connection Established\r\n\r\n")
        socket.on("data", (chunk) => socket.write(chunk))
      } catch {
        socket.destroy()
      }
    })()
  })
  const port = await trackServer(server, sockets)
  return {
    port,
    seen,
    // 模拟代理/系统把已建立的隧道正常断开（发 FIN 而不是 RST）
    finishAll: () => {
      for (const socket of sockets) socket.end()
    },
  }
}

async function startSocksProxy(
  options: { username?: string; password?: string; replyCode?: number } = {}
) {
  const seenTargets: string[] = []
  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    void (async () => {
      const reader = createByteReader(socket)
      try {
        const greeting = await reader.read(2)
        const methods = await reader.read(greeting.readUInt8(1))
        if (options.username) {
          if (![...methods].includes(0x02)) {
            socket.end(Buffer.from([0x05, 0xff]))
            return
          }
          socket.write(Buffer.from([0x05, 0x02]))
          const authHead = await reader.read(2)
          const username = (
            await reader.read(authHead.readUInt8(1))
          ).toString("utf8")
          const passwordLength = (await reader.read(1)).readUInt8(0)
          const password = (await reader.read(passwordLength)).toString("utf8")
          if (username !== options.username || password !== options.password) {
            socket.end(Buffer.from([0x01, 0x01]))
            return
          }
          socket.write(Buffer.from([0x01, 0x00]))
        } else {
          socket.write(Buffer.from([0x05, 0x00]))
        }
        const request = await reader.read(4)
        const addressType = request.readUInt8(3)
        let host: string
        if (addressType === 0x01) {
          host = [...(await reader.read(4))].join(".")
        } else if (addressType === 0x04) {
          host = "ipv6"
          await reader.read(16)
        } else {
          const length = (await reader.read(1)).readUInt8(0)
          host = (await reader.read(length)).toString("utf8")
        }
        const port = (await reader.read(2)).readUInt16BE(0)
        seenTargets.push(`${host}:${port}`)
        reader.detach()
        if (options.replyCode !== undefined && options.replyCode !== 0) {
          socket.write(
            Buffer.from([0x05, options.replyCode, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
          )
          socket.end()
          return
        }
        socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]))
        socket.on("data", (chunk) => socket.write(chunk))
      } catch {
        socket.destroy()
      }
    })()
  })
  const port = await trackServer(server, sockets)
  return { port, seenTargets }
}

async function closedPort(): Promise<number> {
  const server = net.createServer()
  const port = await listen(server)
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

function openTunnel(
  factory: () => PgTunnelStream,
  port: number,
  host: string
): Promise<PgTunnelStream> {
  const stream = factory()
  return new Promise((resolve, reject) => {
    stream.once("error", reject)
    stream.once("connect", () => {
      stream.off("error", reject)
      resolve(stream)
    })
    stream.connect(port, host)
  })
}

function roundTrip(stream: Duplex, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("timed out waiting for echo")),
      3000
    )
    let received = Buffer.alloc(0)
    const onData = (chunk: Buffer) => {
      received = Buffer.concat([received, chunk])
      if (received.length >= payload.length) {
        clearTimeout(timer)
        stream.off("data", onData)
        resolve(received.toString("utf8"))
      }
    }
    stream.on("data", onData)
    stream.write(payload)
  })
}

function waitWithTimeout(
  promise: Promise<void>,
  ms: number,
  label: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label}: timed out after ${ms}ms`)),
      ms
    )
    promise.then(
      () => {
        clearTimeout(timer)
        resolve()
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

describe("normalizeProxyUrl", () => {
  it("裸主机端口按 http 处理", () => {
    expect(normalizeProxyUrl("127.0.0.1:7890")).toBe("http://127.0.0.1:7890")
  })

  it("socks:// 归一为 socks5://，socks5h:// 保留", () => {
    expect(normalizeProxyUrl("socks://127.0.0.1:1080")).toBe(
      "socks5://127.0.0.1:1080"
    )
    expect(normalizeProxyUrl("socks5h://proxy.example.com:1080")).toBe(
      "socks5h://proxy.example.com:1080"
    )
  })

  it("http/https 补默认端口，socks 缺端口判为不合法", () => {
    expect(normalizeProxyUrl("http://proxy.example.com")).toBe(
      "http://proxy.example.com:80"
    )
    expect(normalizeProxyUrl("https://proxy.example.com")).toBe(
      "https://proxy.example.com:443"
    )
    expect(normalizeProxyUrl("socks5://127.0.0.1")).toBeUndefined()
  })

  it("拒绝 socks4 与乱写的输入", () => {
    expect(normalizeProxyUrl("socks4://127.0.0.1:1080")).toBeUndefined()
    expect(normalizeProxyUrl("not a proxy")).toBeUndefined()
    expect(normalizeProxyUrl("   ")).toBeUndefined()
    expect(normalizeProxyUrl(undefined)).toBeUndefined()
  })

  it("保留（编码后的）凭据并去掉尾斜杠", () => {
    expect(normalizeProxyUrl("http://u:p@127.0.0.1:7890/")).toBe(
      "http://u:p@127.0.0.1:7890"
    )
    expect(normalizeProxyUrl("socks5://alice:s%40cret@127.0.0.1:1080")).toBe(
      "socks5://alice:s%40cret@127.0.0.1:1080"
    )
  })
})

describe("parsePgProxyEnv", () => {
  it("按 HTTPS_PROXY → HTTP_PROXY → ALL_PROXY 的顺序取第一个合法值", () => {
    expect(
      parsePgProxyEnv({
        ALL_PROXY: "socks5://127.0.0.1:1080",
        HTTP_PROXY: "http://127.0.0.1:7890",
        HTTPS_PROXY: "http://127.0.0.1:7891",
      })
    ).toBe("http://127.0.0.1:7891")
    expect(
      parsePgProxyEnv({
        ALL_PROXY: "socks5://127.0.0.1:1080",
        HTTP_PROXY: "http://127.0.0.1:7890",
        HTTPS_PROXY: "   ",
      })
    ).toBe("http://127.0.0.1:7890")
  })

  it("跳过非法值，全部为空时返回 undefined", () => {
    expect(
      parsePgProxyEnv({ HTTPS_PROXY: "socks4://x:1", ALL_PROXY: "socks://127.0.0.1:1080" })
    ).toBe("socks5://127.0.0.1:1080")
    expect(parsePgProxyEnv({})).toBeUndefined()
  })
})

describe("matchesNoProxy", () => {
  it("精确主机、子域名、通配符都匹配", () => {
    expect(matchesNoProxy("neon.tech", "neon.tech")).toBe(true)
    expect(matchesNoProxy("ep-x.neon.tech", ".neon.tech")).toBe(true)
    expect(matchesNoProxy("ep-x.neon.tech", "*.neon.tech")).toBe(true)
    expect(matchesNoProxy("anything.example", "*")).toBe(true)
  })

  it("忽略端口、协议、大小写与多余空格", () => {
    expect(matchesNoProxy("DB.example.com", " http://db.example.com:5432 , other ")).toBe(true)
    expect(matchesNoProxy("[::1]", "::1")).toBe(true)
    expect(matchesNoProxy("notneon.tech", "neon.tech")).toBe(false)
  })

  it("空列表不匹配", () => {
    expect(matchesNoProxy("neon.tech", undefined)).toBe(false)
    expect(matchesNoProxy("neon.tech", "")).toBe(false)
  })
})

describe("pgProxyCandidate / isLoopbackHost / redactProxyUrl", () => {
  it("Vercel 线上与预览环境不启用代理", () => {
    expect(
      pgProxyCandidate({
        VERCEL_ENV: "production",
        HTTPS_PROXY: "http://127.0.0.1:7890",
      })
    ).toBeUndefined()
    expect(
      pgProxyCandidate({
        VERCEL_ENV: "preview",
        HTTPS_PROXY: "http://127.0.0.1:7890",
      })
    ).toBeUndefined()
    expect(
      pgProxyCandidate({
        VERCEL_ENV: "development",
        HTTPS_PROXY: "http://127.0.0.1:7890",
      })
    ).toBe("http://127.0.0.1:7890")
  })

  it("识别本机地址", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true)
    expect(isLoopbackHost("127.0.0.2")).toBe(true)
    expect(isLoopbackHost("localhost")).toBe(true)
    expect(isLoopbackHost("[::1]")).toBe(true)
    expect(isLoopbackHost("ep-x-pooler.us-east-1.aws.neon.tech")).toBe(false)
  })

  it("脱敏去掉凭据", () => {
    expect(redactProxyUrl("http://user:secret@127.0.0.1:7890")).toBe(
      "http://127.0.0.1:7890"
    )
    expect(redactProxyUrl("garbage")).toBe("proxy")
  })
})

describe("createPgProxyResolver", () => {
  it("没有代理环境变量时返回 undefined", async () => {
    const resolve = createPgProxyResolver({})
    expect(await resolve()).toBeUndefined()
  })

  it("本机代理不可达时回退直连（undefined）", async () => {
    const port = await closedPort()
    const resolve = createPgProxyResolver({
      HTTPS_PROXY: `http://user:secret@127.0.0.1:${port}`,
    })
    expect(await resolve()).toBeUndefined()
  })

  it("本机代理可达时返回候选 URL", async () => {
    const server = net.createServer()
    const port = await trackServer(server, new Set())
    const candidate = `http://127.0.0.1:${port}`
    const resolve = createPgProxyResolver({ HTTPS_PROXY: candidate })
    expect(await resolve()).toBe(candidate)
  })

  it("远端代理不做探测直接采用", async () => {
    const candidate = "http://proxy.internal:8080"
    const resolve = createPgProxyResolver({ HTTPS_PROXY: candidate })
    expect(await resolve()).toBe(candidate)
  })
})

describe("createPgProxyStreamFactory", () => {
  it("每次调用返回新的 socket", () => {
    const factory = createPgProxyStreamFactory({})
    expect(factory()).not.toBe(factory())
  })

  it("目标为本机地址时绕过代理直连", async () => {
    const sockets = new Set<net.Socket>()
    const echo = net.createServer((socket) => {
      sockets.add(socket)
      socket.on("close", () => sockets.delete(socket))
      socket.on("data", (chunk) => socket.write(chunk))
    })
    const port = await trackServer(echo, sockets)
    const factory = createPgProxyStreamFactory({
      HTTPS_PROXY: "http://127.0.0.1:1",
    })
    const stream = await openTunnel(factory, port, "127.0.0.1")
    await expect(roundTrip(stream, "hello-direct")).resolves.toBe("hello-direct")
    stream.destroy()
  })

  it("HTTP CONNECT 隧道：发送目标与 Basic 凭据，收到 200 后双向收发", async () => {
    const proxy = await startHttpProxy({ requireAuth: "alice:s3cret" })
    const factory = createPgProxyStreamFactory({
      HTTPS_PROXY: `http://alice:s3cret@127.0.0.1:${proxy.port}`,
    })
    const stream = await openTunnel(factory, 5432, "db.example.test")
    await expect(roundTrip(stream, "ping-http")).resolves.toBe("ping-http")
    stream.destroy()
    expect(proxy.seen).toHaveLength(1)
    expect(proxy.seen[0]?.method).toBe("CONNECT")
    expect(proxy.seen[0]?.target).toBe("db.example.test:5432")
    expect(proxy.seen[0]?.auth).toBe(
      `Basic ${Buffer.from("alice:s3cret").toString("base64")}`
    )
  })

  it("HTTP CONNECT 目标为 IPv6 字面量时带方括号", async () => {
    const proxy = await startHttpProxy()
    const factory = createPgProxyStreamFactory({
      HTTPS_PROXY: `http://127.0.0.1:${proxy.port}`,
    })
    const stream = await openTunnel(factory, 5432, "2001:db8::1")
    await expect(roundTrip(stream, "v6")).resolves.toBe("v6")
    stream.destroy()
    expect(proxy.seen[0]?.target).toBe("[2001:db8::1]:5432")
    expect(proxy.seen[0]?.auth).toBeUndefined()
  })

  it("HTTP 代理拒绝 CONNECT 时报错", async () => {
    const proxy = await startHttpProxy({
      status: "HTTP/1.1 403 Forbidden\r\n\r\n",
    })
    const factory = createPgProxyStreamFactory({
      HTTPS_PROXY: `http://127.0.0.1:${proxy.port}`,
    })
    await expect(openTunnel(factory, 5432, "db.example.test")).rejects.toThrow(
      /403/
    )
  })

  it("SOCKS5 隧道：域名交给代理解析，握手后双向收发", async () => {
    const proxy = await startSocksProxy()
    const factory = createPgProxyStreamFactory({
      ALL_PROXY: `socks5://127.0.0.1:${proxy.port}`,
    })
    const stream = await openTunnel(factory, 5432, "db.example.test")
    await expect(roundTrip(stream, "ping-socks")).resolves.toBe("ping-socks")
    stream.destroy()
    expect(proxy.seenTargets).toEqual(["db.example.test:5432"])
  })

  it("SOCKS5 带用户名密码认证；凭据错误时报错", async () => {
    const proxy = await startSocksProxy({ username: "alice", password: "right" })
    const good = createPgProxyStreamFactory({
      ALL_PROXY: `socks5://alice:right@127.0.0.1:${proxy.port}`,
    })
    const stream = await openTunnel(good, 5432, "db.example.test")
    await expect(roundTrip(stream, "authed")).resolves.toBe("authed")
    stream.destroy()

    const bad = createPgProxyStreamFactory({
      ALL_PROXY: `socks5://alice:wrong@127.0.0.1:${proxy.port}`,
    })
    await expect(openTunnel(bad, 5432, "db.example.test")).rejects.toThrow(
      /authentication failed/
    )
  })

  it("SOCKS5 CONNECT 失败码转成错误", async () => {
    const proxy = await startSocksProxy({ replyCode: 0x05 })
    const factory = createPgProxyStreamFactory({
      ALL_PROXY: `socks5://127.0.0.1:${proxy.port}`,
    })
    await expect(openTunnel(factory, 5432, "db.example.test")).rejects.toThrow(
      /connect failed \(code 5\)/
    )
  })

  it("代理侧 FIN 关闭后隧道发出 close（pg 只监听 close 感知断线）", async () => {
    const proxy = await startHttpProxy()
    const factory = createPgProxyStreamFactory({
      HTTPS_PROXY: `http://127.0.0.1:${proxy.port}`,
    })
    const stream = await openTunnel(factory, 5432, "db.example.test")
    await expect(roundTrip(stream, "ping-fin")).resolves.toBe("ping-fin")
    const closed = new Promise<void>((resolve) =>
      stream.once("close", () => resolve())
    )
    proxy.finishAll()
    await waitWithTimeout(closed, 1000, "proxy FIN 后隧道未 close")
  })
})

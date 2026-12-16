import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SignJWT } from "jose"

const dir = mkdtempSync(join(tmpdir(), "zlog-auth-refresh-"))
process.env.TURSO_DATABASE_URL = `file:${join(dir, "test.db")}`
delete process.env.TURSO_SYNC_URL
process.env.SESSION_SECRET = "test-secret"
process.env.ADMIN_USERNAME = "admin"
// 假的种子哈希（与 .env 一样 base64 编码）——refresh 测试不校验密码。
process.env.ADMIN_PASSWORD_HASH = Buffer.from("dummy-hash-for-refresh-tests").toString("base64")

const auth = await import("../src/auth")
const refresh = await import("../src/refresh")
const db = await import("@zlog/database")

// 触发 users 表懒创建与环境变量种子数据。
const seeded = await db.getUserByUsername("admin")
if (!seeded) throw new Error("admin seed failed")

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe("access token typ", () => {
  it("stamps typ=access and verifies", async () => {
    const token = await auth.createToken({ username: "admin" })
    expect(await auth.verifyToken(token)).toEqual({ username: "admin" })
  })

  it("rejects a legacy JWT without typ", async () => {
    const credential = await db.getUserByUsername("admin")
    expect(credential).not.toBeNull()
    const legacy = await new SignJWT({
      username: "admin",
      pv: credential!.passwordVersion,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("7d")
      .sign(new TextEncoder().encode("test-secret"))
    expect(await auth.verifyToken(legacy)).toBeNull()
  })
})

describe("refresh token lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-16T00:00:00.000Z"))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("issues a token and rotates it into the same family", async () => {
    const raw = await refresh.issueRefreshToken({ username: "admin" })
    expect(raw).toBeTruthy()
    const before = await db.findRefreshTokenByHash(refresh.hashRefreshToken(raw!))
    expect(before?.familyId).toBeTruthy()

    const result = await refresh.rotateRefreshToken(raw!)
    expect(result?.user).toEqual({ username: "admin" })
    expect(result?.refreshToken).toBeTruthy()
    expect(result?.refreshToken).not.toBe(raw)

    const oldRow = await db.findRefreshTokenByHash(refresh.hashRefreshToken(raw!))
    expect(oldRow?.rotatedAt).toBe("2026-12-16T00:00:00.000Z")
    const newRow = await db.findRefreshTokenByHash(
      refresh.hashRefreshToken(result!.refreshToken)
    )
    expect(newRow?.familyId).toBe(before?.familyId)
    expect(newRow?.expiresAt).toBe("2026-12-23T00:00:00.000Z")
  })

  it("slides the 7-day expiry on each rotation", async () => {
    const raw = await refresh.issueRefreshToken({ username: "admin" })
    const first = await refresh.rotateRefreshToken(raw!)
    vi.setSystemTime(new Date("2026-12-17T00:00:00.000Z"))
    const second = await refresh.rotateRefreshToken(first!.refreshToken)
    expect(second).not.toBeNull()
    const row = await db.findRefreshTokenByHash(
      refresh.hashRefreshToken(second!.refreshToken)
    )
    expect(row?.expiresAt).toBe("2026-12-24T00:00:00.000Z")
  })

  it("re-issues within the 30s grace window without revoking the family", async () => {
    const raw = await refresh.issueRefreshToken({ username: "admin" })
    const first = await refresh.rotateRefreshToken(raw!)
    vi.setSystemTime(new Date("2026-12-16T00:00:10.000Z"))
    const reissue = await refresh.rotateRefreshToken(raw!)
    expect(reissue).not.toBeNull()
    const firstRow = await db.findRefreshTokenByHash(
      refresh.hashRefreshToken(first!.refreshToken)
    )
    expect(firstRow?.revokedAt).toBeNull()
    expect(await refresh.rotateRefreshToken(first!.refreshToken)).not.toBeNull()
  })

  it("revokes the whole family when a rotated token is reused after the grace window", async () => {
    const raw = await refresh.issueRefreshToken({ username: "admin" })
    const first = await refresh.rotateRefreshToken(raw!)
    vi.setSystemTime(new Date("2026-12-16T00:00:31.000Z"))
    expect(await refresh.rotateRefreshToken(raw!)).toBeNull()
    const latestRow = await db.findRefreshTokenByHash(
      refresh.hashRefreshToken(first!.refreshToken)
    )
    expect(latestRow?.revokedAt).toBe("2026-12-16T00:00:31.000Z")
    expect(await refresh.rotateRefreshToken(first!.refreshToken)).toBeNull()
  })

  it("rejects expired, unknown and version-mismatched tokens", async () => {
    const raw = await refresh.issueRefreshToken({ username: "admin" })
    vi.setSystemTime(new Date("2026-12-23T00:00:01.000Z"))
    expect(await refresh.rotateRefreshToken(raw!)).toBeNull()

    expect(await refresh.rotateRefreshToken("not-a-real-token")).toBeNull()

    vi.setSystemTime(new Date("2026-12-16T00:00:00.000Z"))
    const staleRaw = "stale-raw-token"
    const staleRow = await db.insertRefreshToken({
      familyId: "stale-family",
      username: "admin",
      passwordVersion: "stale-version",
      tokenHash: refresh.hashRefreshToken(staleRaw),
      createdAt: "2026-12-16T00:00:00.000Z",
      expiresAt: "2026-12-23T00:00:00.000Z",
    })
    expect(await refresh.rotateRefreshToken(staleRaw)).toBeNull()
    expect(
      (await db.findRefreshTokenByHash(staleRow.tokenHash))?.revokedAt
    ).toBe("2026-12-16T00:00:00.000Z")
  })

  it("validateRefreshToken is read-only and ignores spent or invalid tokens", async () => {
    const raw = await refresh.issueRefreshToken({ username: "admin" })
    expect(await refresh.validateRefreshToken(raw!)).toEqual({ username: "admin" })
    const untouched = await db.findRefreshTokenByHash(refresh.hashRefreshToken(raw!))
    expect(untouched?.rotatedAt).toBeNull()

    vi.setSystemTime(new Date("2026-12-16T00:00:05.000Z"))
    const rotated = await refresh.rotateRefreshToken(raw!)
    // 宽限期内已轮换的 token 仍可刷新
    expect(await refresh.validateRefreshToken(raw!)).toEqual({ username: "admin" })
    vi.setSystemTime(new Date("2026-12-16T00:00:36.000Z"))
    // 超出宽限期后校验不通过（refresh 端点此时会吊销整族）
    expect(await refresh.validateRefreshToken(raw!)).toBeNull()

    expect(await refresh.validateRefreshToken("bogus")).toBeNull()
    expect(await refresh.validateRefreshToken(rotated!.refreshToken)).toEqual({
      username: "admin",
    })
  })

  it("revokes a family via revokeRefreshToken and is idempotent on unknown tokens", async () => {
    const raw = await refresh.issueRefreshToken({ username: "admin" })
    const rotated = await refresh.rotateRefreshToken(raw!)
    await refresh.revokeRefreshToken(raw!)
    expect(await refresh.rotateRefreshToken(rotated!.refreshToken)).toBeNull()
    await expect(refresh.revokeRefreshToken("unknown-token")).resolves.toBeUndefined()
  })

  it("revokeAllRefreshTokens revokes every token for the user", async () => {
    const a = await refresh.issueRefreshToken({ username: "admin" })
    const b = await refresh.issueRefreshToken({ username: "admin" })
    await refresh.revokeAllRefreshTokens("admin")
    expect(await refresh.rotateRefreshToken(a!)).toBeNull()
    expect(await refresh.rotateRefreshToken(b!)).toBeNull()
  })
})

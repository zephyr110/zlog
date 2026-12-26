import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"

const dir = mkdtempSync(join(tmpdir(), "zlog-auth-dberr-"))
process.env.SQLITE_DATABASE_URL = `file:${join(dir, "test.db")}`
process.env.SESSION_SECRET = "test-secret"
process.env.ADMIN_USERNAME = "admin"
process.env.ADMIN_PASSWORD_HASH = Buffer.from("dummy-hash-for-dberr-tests").toString("base64")

const auth = await import("../src/auth")
const db = await import("@zlog/database")

// 触发 users 表懒创建与环境变量种子数据。
const seeded = await db.getUserByUsername("admin")
if (!seeded) throw new Error("admin seed failed")

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe("auth database error propagation", () => {
  it("verifyToken resolves a valid access token", async () => {
    const token = await auth.createToken({ username: "admin" })
    expect(await auth.verifyToken(token)).toEqual({ username: "admin" })
  })

  it("propagates database errors instead of treating them as an invalid token", async () => {
    const token = await auth.createToken({ username: "admin" })

    // 模拟数据库不可用：删掉 users 表（ensureUsersTable 已解析不会再重建）。
    const raw = db.getDb()
    if (!raw) throw new Error("db not configured")
    await raw.execute("DROP TABLE users")

    await expect(db.getUserByUsername("admin")).rejects.toThrow()
    // 若这里吞错返回 null，调用方会当成 401 → 客户端注销整个 refresh family。
    await expect(auth.verifyToken(token)).rejects.toThrow()
  })

  it("still returns null for a malformed token when the database is down", async () => {
    expect(await auth.verifyToken("not-a-jwt")).toBeNull()
  })
})

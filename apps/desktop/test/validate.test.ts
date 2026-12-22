import { describe, it, expect } from "vitest"
import { isValidDatabaseUrl } from "../electron/validate"

describe("isValidDatabaseUrl", () => {
  it("接受 postgresql:// 与 postgres:// 连接串（scheme 大小写不敏感）", () => {
    expect(isValidDatabaseUrl("postgresql://user:pass@ep-x.us-east-1.aws.neon.tech/neondb?sslmode=require")).toBe(true)
    expect(isValidDatabaseUrl("postgres://user:pass@host:5432/db")).toBe(true)
    expect(isValidDatabaseUrl("POSTGRESQL://user:pass@host:5432/db")).toBe(true)
  })

  it("拒绝 libsql:// 与 file: URL（旧 Turso/本地写法）", () => {
    expect(isValidDatabaseUrl("libsql://bitlog.turso.io")).toBe(false)
    expect(isValidDatabaseUrl("file:./zlog.db")).toBe(false)
    expect(isValidDatabaseUrl("file:///tmp/x.db")).toBe(false)
  })

  it("拒绝非 URL / 误填的用户名等垃圾值", () => {
    expect(isValidDatabaseUrl("admin")).toBe(false)
    expect(isValidDatabaseUrl("")).toBe(false)
    expect(isValidDatabaseUrl(undefined)).toBe(false)
    expect(isValidDatabaseUrl("postgresql:no-slashes")).toBe(false)
    expect(isValidDatabaseUrl("https://example.com")).toBe(false)
  })
})

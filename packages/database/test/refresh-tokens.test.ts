import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"

const dir = mkdtempSync(join(tmpdir(), "zlog-refresh-tokens-"))
process.env.TURSO_DATABASE_URL = `file:${join(dir, "test.db")}`
delete process.env.TURSO_SYNC_URL

const tokens = await import("../src/refresh-tokens")

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

const NOW = "2026-12-16T00:00:00.000Z"
const LATER = "2026-12-16T00:10:00.000Z"
const EXPIRES = "2026-12-23T00:00:00.000Z"

let seq = 0
function newInput(
  overrides: Partial<Parameters<typeof tokens.insertRefreshToken>[0]> = {}
): Parameters<typeof tokens.insertRefreshToken>[0] {
  seq += 1
  return {
    familyId: `family-${seq}`,
    username: "admin",
    passwordVersion: "v1",
    tokenHash: `hash-${seq}`,
    createdAt: NOW,
    expiresAt: EXPIRES,
    ...overrides,
  }
}

describe("refresh-token storage", () => {
  it("inserts and finds a token by hash", async () => {
    const input = newInput()
    const created = await tokens.insertRefreshToken(input)
    expect(created.id).toBeTruthy()
    expect(created.rotatedAt).toBeNull()
    expect(created.revokedAt).toBeNull()
    const found = await tokens.findRefreshTokenByHash(input.tokenHash)
    expect(found).toEqual(created)
  })

  it("returns null for an unknown hash", async () => {
    expect(await tokens.findRefreshTokenByHash("no-such-hash")).toBeNull()
  })

  it("claims an active token exactly once", async () => {
    const input = newInput()
    const created = await tokens.insertRefreshToken(input)
    expect(await tokens.claimRefreshToken(created.id, LATER)).toBe(true)
    expect(await tokens.claimRefreshToken(created.id, LATER)).toBe(false)
    const found = await tokens.findRefreshTokenByHash(input.tokenHash)
    expect(found?.rotatedAt).toBe(LATER)
  })

  it("refuses to claim revoked or expired tokens", async () => {
    const revokedInput = newInput()
    const revoked = await tokens.insertRefreshToken(revokedInput)
    await tokens.revokeRefreshFamily(revoked.familyId, LATER)
    expect(await tokens.claimRefreshToken(revoked.id, LATER)).toBe(false)

    const expiredInput = newInput({ expiresAt: "2026-12-01T00:00:00.000Z" })
    const expired = await tokens.insertRefreshToken(expiredInput)
    expect(await tokens.claimRefreshToken(expired.id, LATER)).toBe(false)
  })

  it("revokes every token in a family without touching other families", async () => {
    const familyId = "family-revoke"
    const otherFamilyId = "family-keep"
    const a = newInput({ familyId })
    const b = newInput({ familyId })
    const other = newInput({ familyId: otherFamilyId })
    await tokens.insertRefreshToken(a)
    await tokens.insertRefreshToken(b)
    await tokens.insertRefreshToken(other)
    await tokens.revokeRefreshFamily(familyId, LATER)
    expect((await tokens.findRefreshTokenByHash(a.tokenHash))?.revokedAt).toBe(LATER)
    expect((await tokens.findRefreshTokenByHash(b.tokenHash))?.revokedAt).toBe(LATER)
    expect((await tokens.findRefreshTokenByHash(other.tokenHash))?.revokedAt).toBeNull()
  })

  it("revokes all tokens for one username only", async () => {
    const mine = newInput({ username: "alice" })
    const other = newInput({ username: "bob" })
    await tokens.insertRefreshToken(mine)
    await tokens.insertRefreshToken(other)
    await tokens.revokeUserRefreshTokens("alice", LATER)
    expect((await tokens.findRefreshTokenByHash(mine.tokenHash))?.revokedAt).toBe(LATER)
    expect((await tokens.findRefreshTokenByHash(other.tokenHash))?.revokedAt).toBeNull()
  })

  it("prunes only expired tokens", async () => {
    const expired = newInput({ expiresAt: "2026-12-10T00:00:00.000Z" })
    const active = newInput({ expiresAt: "2026-12-30T00:00:00.000Z" })
    await tokens.insertRefreshToken(expired)
    await tokens.insertRefreshToken(active)
    await tokens.pruneExpiredRefreshTokens(NOW)
    expect(await tokens.findRefreshTokenByHash(expired.tokenHash)).toBeNull()
    expect(await tokens.findRefreshTokenByHash(active.tokenHash)).not.toBeNull()
  })
})

import { createHash, randomBytes, randomUUID } from "node:crypto"
import { type AuthUser } from "@zlog/core"
import {
  insertRefreshToken,
  findRefreshTokenByHash,
  claimRefreshToken,
  revokeRefreshFamily,
  revokeUserRefreshTokens,
  pruneExpiredRefreshTokens,
} from "@zlog/database"
import { resolveCredential } from "./auth"

const REFRESH_TOKEN_BYTES = 32
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000
// 多标签页竞态可能同时提交同一个已轮换 token：宽限期内重发新 token，
// 而不是直接吊销整族。
const REFRESH_REUSE_GRACE_MS = 30_000

export function generateRefreshToken(): string {
  return randomBytes(REFRESH_TOKEN_BYTES).toString("base64url")
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

async function insertNewToken(params: {
  familyId: string
  username: string
  passwordVersion: string
  now: number
}): Promise<string> {
  const raw = generateRefreshToken()
  await insertRefreshToken({
    familyId: params.familyId,
    username: params.username,
    passwordVersion: params.passwordVersion,
    tokenHash: hashRefreshToken(raw),
    createdAt: iso(params.now),
    expiresAt: iso(params.now + REFRESH_TTL_MS),
  })
  return raw
}

function withinGrace(rotatedAt: string, now: number): boolean {
  const rotatedMs = Date.parse(rotatedAt)
  return Number.isFinite(rotatedMs) && now - rotatedMs <= REFRESH_REUSE_GRACE_MS
}

function isExpired(row: { expiresAt: string }, now: number): boolean {
  const expiresMs = Date.parse(row.expiresAt)
  return !Number.isFinite(expiresMs) || expiresMs <= now
}

export async function issueRefreshToken(user: AuthUser): Promise<string | null> {
  const credential = await resolveCredential(user.username)
  if (!credential) return null
  const now = Date.now()
  const raw = await insertNewToken({
    familyId: randomUUID(),
    username: user.username,
    passwordVersion: credential.version,
    now,
  })
  await pruneExpiredRefreshTokens(iso(now))
  return raw
}

export async function rotateRefreshToken(
  rawToken: string
): Promise<{ user: AuthUser; refreshToken: string } | null> {
  const row = await findRefreshTokenByHash(hashRefreshToken(rawToken))
  if (!row) return null
  const now = Date.now()
  if (row.revokedAt !== null || isExpired(row, now)) return null

  const credential = await resolveCredential(row.username)
  if (!credential || credential.version !== row.passwordVersion) {
    await revokeRefreshFamily(row.familyId, iso(now))
    return null
  }

  let rotatedAt = row.rotatedAt
  if (rotatedAt === null) {
    const claimed = await claimRefreshToken(row.id, iso(now))
    if (claimed) {
      const refreshToken = await insertNewToken({
        familyId: row.familyId,
        username: row.username,
        passwordVersion: credential.version,
        now,
      })
      await pruneExpiredRefreshTokens(iso(now))
      return { user: { username: row.username }, refreshToken }
    }
    // 认领失败：重读看看是不是并发请求刚轮换了它
    rotatedAt = (await findRefreshTokenByHash(row.tokenHash))?.rotatedAt ?? null
    if (rotatedAt === null) return null
  }

  if (!withinGrace(rotatedAt, now)) {
    await revokeRefreshFamily(row.familyId, iso(now))
    return null
  }

  const refreshToken = await insertNewToken({
    familyId: row.familyId,
    username: row.username,
    passwordVersion: credential.version,
    now,
  })
  await pruneExpiredRefreshTokens(iso(now))
  return { user: { username: row.username }, refreshToken }
}

/** 只读校验（proxy 用）：不轮换、不写库。 */
export async function validateRefreshToken(
  rawToken: string
): Promise<AuthUser | null> {
  const row = await findRefreshTokenByHash(hashRefreshToken(rawToken))
  if (!row || row.revokedAt !== null) return null
  const now = Date.now()
  if (isExpired(row, now)) return null
  if (row.rotatedAt !== null && !withinGrace(row.rotatedAt, now)) return null
  const credential = await resolveCredential(row.username)
  if (!credential || credential.version !== row.passwordVersion) return null
  return { username: row.username }
}

export async function revokeRefreshToken(rawToken: string): Promise<void> {
  const row = await findRefreshTokenByHash(hashRefreshToken(rawToken))
  if (!row) return
  await revokeRefreshFamily(row.familyId, iso(Date.now()))
}

export async function revokeAllRefreshTokens(username: string): Promise<void> {
  await revokeUserRefreshTokens(username, iso(Date.now()))
}

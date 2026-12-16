import { randomUUID } from "node:crypto"
import type { Row } from "@libsql/client"
import { requireDb, createTableGuard } from "./db"

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admin_refresh_tokens (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  username TEXT NOT NULL,
  password_version TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  rotated_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_refresh_tokens_family ON admin_refresh_tokens (family_id);
CREATE INDEX IF NOT EXISTS idx_admin_refresh_tokens_username ON admin_refresh_tokens (username);
`

const ensureRefreshTokensTable = createTableGuard(async () => {
  const db = requireDb()
  await db.executeMultiple(SCHEMA)
})

export interface RefreshTokenRecord {
  id: string
  familyId: string
  username: string
  passwordVersion: string
  tokenHash: string
  createdAt: string
  expiresAt: string
  rotatedAt: string | null
  revokedAt: string | null
}

export interface NewRefreshToken {
  familyId: string
  username: string
  passwordVersion: string
  tokenHash: string
  createdAt: string
  expiresAt: string
}

function rowToRecord(row: Row): RefreshTokenRecord {
  return {
    id: row.id as string,
    familyId: row.family_id as string,
    username: row.username as string,
    passwordVersion: row.password_version as string,
    tokenHash: row.token_hash as string,
    createdAt: row.created_at as string,
    expiresAt: row.expires_at as string,
    rotatedAt: (row.rotated_at as string | null) ?? null,
    revokedAt: (row.revoked_at as string | null) ?? null,
  }
}

export async function insertRefreshToken(
  input: NewRefreshToken
): Promise<RefreshTokenRecord> {
  const db = requireDb()
  await ensureRefreshTokensTable()
  const id = randomUUID()
  await db.execute({
    sql: `INSERT INTO admin_refresh_tokens
      (id, family_id, username, password_version, token_hash, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      input.familyId,
      input.username,
      input.passwordVersion,
      input.tokenHash,
      input.createdAt,
      input.expiresAt,
    ],
  })
  return {
    id,
    familyId: input.familyId,
    username: input.username,
    passwordVersion: input.passwordVersion,
    tokenHash: input.tokenHash,
    createdAt: input.createdAt,
    expiresAt: input.expiresAt,
    rotatedAt: null,
    revokedAt: null,
  }
}

export async function findRefreshTokenByHash(
  tokenHash: string
): Promise<RefreshTokenRecord | null> {
  const db = requireDb()
  await ensureRefreshTokensTable()
  const result = await db.execute({
    sql: "SELECT * FROM admin_refresh_tokens WHERE token_hash = ?",
    args: [tokenHash],
  })
  const row = result.rows[0]
  return row ? rowToRecord(row) : null
}

/** 单条原子 UPDATE 认领轮换权，并发请求只有一个能赢。 */
export async function claimRefreshToken(
  id: string,
  now: string
): Promise<boolean> {
  const db = requireDb()
  await ensureRefreshTokensTable()
  const result = await db.execute({
    sql: `UPDATE admin_refresh_tokens SET rotated_at = ?
      WHERE id = ? AND rotated_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
    args: [now, id, now],
  })
  return Number(result.rowsAffected) > 0
}

export async function revokeRefreshFamily(
  familyId: string,
  now: string
): Promise<void> {
  const db = requireDb()
  await ensureRefreshTokensTable()
  await db.execute({
    sql: "UPDATE admin_refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL",
    args: [now, familyId],
  })
}

export async function revokeUserRefreshTokens(
  username: string,
  now: string
): Promise<void> {
  const db = requireDb()
  await ensureRefreshTokensTable()
  await db.execute({
    sql: "UPDATE admin_refresh_tokens SET revoked_at = ? WHERE username = ? AND revoked_at IS NULL",
    args: [now, username],
  })
}

export async function pruneExpiredRefreshTokens(now: string): Promise<void> {
  const db = requireDb()
  await ensureRefreshTokensTable()
  await db.execute({
    sql: "DELETE FROM admin_refresh_tokens WHERE expires_at <= ?",
    args: [now],
  })
}

# Dual-Token Admin Auth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the single 7-day admin JWT with an access (15m JWT) + refresh (7-day sliding opaque token, hashed at rest, rotated with reuse detection) pair, with transparent client-side refresh and revocation on logout/password change/reset.

**Architecture:** A new `admin_refresh_tokens` table in `@zlog/database` stores only sha256 hashes grouped into families. `@zlog/auth` gains `typ:"access"` + 15m TTL for JWTs and a `refresh.ts` module that issues/rotates/validates/revokes refresh tokens (30s grace window, family revocation on reuse, pv double-check). Web routes set/clear both HttpOnly cookies via a shared helper; a new `POST /api/auth/refresh` rotates; `proxy.ts` passes on a valid refresh cookie without writing; `apiFetch` does a single-flight refresh and one retry on 401.

**Tech Stack:** TypeScript, Next.js 16 route handlers, `jose` JWT, `@libsql/client` (SQLite/Turso), `node:crypto`, vitest 3.

**Spec:** `docs/superpowers/specs/2026-12-16-dual-token-design.md`

## Global Constraints

- Access token: HS256 JWT `{ username, pv, typ: "access" }`, TTL `15m`; cookie `blog-admin-token` (name unchanged), `httpOnly: true`, `sameSite: "lax"`, `path: "/"`, `maxAge: 15 * 60`.
- Refresh token: 32 random bytes base64url, opaque; cookie `blog-admin-refresh` (same flags), `maxAge: 7 * 24 * 60 * 60`, sliding (reset on every rotation); ONLY sha256 hex stored in DB.
- Reuse grace: `30_000` ms (`REFRESH_REUSE_GRACE_MS`); reuse beyond grace revokes the whole `family_id`; within grace re-issues in the same family without revoking.
- Timestamps are ISO-8601 UTC strings (`new Date(ms).toISOString()`).
- Never print secrets (cookies, tokens, hashes, SESSION_SECRET values used for real envs); never log tokens.
- Never push to `main`/`master`, never force-push. Branch `feat/dual-token`, PR #94 (draft).
- Commit messages in English; no Claude/Claude Code attribution. Code comments concise, in Chinese, WHY-only.
- Test commands: `pnpm --filter @zlog/database test`, `pnpm --filter @zlog/auth test`, `pnpm --filter @zlog/web test`, `pnpm --filter @zlog/web typecheck`, `pnpm --filter @zlog/web lint`.
- Do not use bare `git stash` / `git stash pop`.

---

### Task 1: Database layer — `admin_refresh_tokens`

**Files:**
- Create: `packages/database/src/refresh-tokens.ts`
- Modify: `packages/database/src/index.ts`
- Test: `packages/database/test/refresh-tokens.test.ts`

**Interfaces:**
- Consumes: `requireDb`, `createTableGuard` from `./db`
- Produces: `RefreshTokenRecord`, `NewRefreshToken`, `insertRefreshToken`, `findRefreshTokenByHash`, `claimRefreshToken`, `revokeRefreshFamily`, `revokeUserRefreshTokens`, `pruneExpiredRefreshTokens` (all re-exported from `@zlog/database`)

- [ ] **Step 1: Write the failing test**

Create `packages/database/test/refresh-tokens.test.ts`:

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @zlog/database test -- refresh-tokens`
Expected: FAIL — `Cannot find module '../src/refresh-tokens'`.

- [ ] **Step 3: Implement the storage module**

Create `packages/database/src/refresh-tokens.ts`:

```ts
import { randomUUID } from "node:crypto"
import type { Row } from "@libsql/client"
import { requireDb, createTableGuard } from "./db"

// ── Schema ──────────────────────────────────────────────────────────────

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

// ── Types ───────────────────────────────────────────────────────────────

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

// ── Public API ──────────────────────────────────────────────────────────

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

/** Claim an unrotated token for rotation; a single atomic UPDATE so only
 *  one concurrent caller can win. */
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
```

Add to `packages/database/src/index.ts` (after the users export):

```ts
export {
  insertRefreshToken,
  findRefreshTokenByHash,
  claimRefreshToken,
  revokeRefreshFamily,
  revokeUserRefreshTokens,
  pruneExpiredRefreshTokens,
} from "./refresh-tokens"
export type { RefreshTokenRecord, NewRefreshToken } from "./refresh-tokens"
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @zlog/database test -- refresh-tokens`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/database/src/refresh-tokens.ts packages/database/src/index.ts packages/database/test/refresh-tokens.test.ts
git commit -m "feat(database): add refresh token table and storage functions"
```

---

### Task 2: Auth layer — access `typ` / 15m + refresh token lifecycle

**Files:**
- Modify: `packages/auth/src/auth.ts`
- Create: `packages/auth/src/refresh.ts`
- Modify: `packages/auth/src/index.ts`
- Modify: `packages/auth/package.json`
- Create: `packages/auth/vitest.config.ts`
- Modify: root `package.json` (test script)
- Test: `packages/auth/test/refresh.test.ts`

**Interfaces:**
- Consumes: `insertRefreshToken`, `findRefreshTokenByHash`, `claimRefreshToken`, `revokeRefreshFamily`, `revokeUserRefreshTokens`, `pruneExpiredRefreshTokens`, `getUserByUsername` from `@zlog/database`; `AuthUser` from `@zlog/core`
- Produces: `issueRefreshToken(user)`, `rotateRefreshToken(rawToken)`, `validateRefreshToken(rawToken)`, `revokeRefreshToken(rawToken)`, `revokeAllRefreshTokens(username)` re-exported from `@zlog/auth`; internal `generateRefreshToken`, `hashRefreshToken`, exported `resolveCredential` from `auth.ts`

- [ ] **Step 1: Add test wiring**

Edit `packages/auth/package.json` to:

```json
{
  "name": "@zlog/auth",
  "version": "0.1.0",
  "private": true,
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "test": "vitest run"
  },
  "dependencies": {
    "jose": "^6.2.3",
    "bcryptjs": "^3.0.3",
    "@zlog/database": "workspace:*",
    "@zlog/core": "workspace:*"
  },
  "devDependencies": {
    "vitest": "^3.2.4"
  }
}
```

Create `packages/auth/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: { environment: "node" },
})
```

Edit root `package.json` `test` script to:

```json
"test": "pnpm --filter @zlog/web test && pnpm --filter @zlog/database test && pnpm --filter @zlog/auth test && pnpm --filter @zlog/desktop test",
```

Run: `pnpm install` (links vitest into `packages/auth/node_modules`, updates `pnpm-lock.yaml`).

- [ ] **Step 2: Write the failing test**

Create `packages/auth/test/refresh.test.ts`:

```ts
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
// Dummy seed hash (base64-encoded like .env) — refresh tests never verify passwords.
process.env.ADMIN_PASSWORD_HASH = Buffer.from("dummy-hash-for-refresh-tests").toString("base64")

const auth = await import("../src/auth")
const refresh = await import("../src/refresh")
const db = await import("@zlog/database")

// Trigger lazy users-table creation + env seed once.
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
    // Rotated within grace is still refreshable.
    expect(await refresh.validateRefreshToken(raw!)).toEqual({ username: "admin" })
    vi.setSystemTime(new Date("2026-12-16T00:00:36.000Z"))
    // Beyond grace: the refresh endpoint would revoke the family.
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
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @zlog/auth test`
Expected: FAIL — `Cannot find module '../src/refresh'`.

- [ ] **Step 4: Modify `packages/auth/src/auth.ts`**

Apply these edits:

1. `const JWT_EXPIRATION = "7d"` →

```ts
const ACCESS_TOKEN_TTL = "15m"
```

2. `async function resolveCredential(` → `export async function resolveCredential(` (for `refresh.ts`; not re-exported from the package index).

3. `createToken` payload gains `typ`:

```ts
export async function createToken(user: AuthUser): Promise<string> {
  const credential = await resolveCredential(user.username)
  const version = credential?.version ?? "none"
  return new SignJWT({ username: user.username, pv: version, typ: "access" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_TTL)
    .sign(getJwtSecret())
}
```

4. `verifyToken`: after `const { payload } = await jwtVerify(token, getJwtSecret())` and before the username check, add:

```ts
    // Only access JWTs are accepted — legacy 7d tokens (no typ) and any
    // other JWT kind are rejected.
    if (payload.typ !== "access") return null
```

- [ ] **Step 5: Create `packages/auth/src/refresh.ts`**

```ts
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
// Multi-tab races can present the same already-rotated token twice; a short
// grace window re-issues instead of revoking the whole family.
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
    // Lost the claim race: re-read to see whether a peer rotated it just now.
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
```

Edit `packages/auth/src/index.ts` to add:

```ts
export {
  issueRefreshToken,
  rotateRefreshToken,
  validateRefreshToken,
  revokeRefreshToken,
  revokeAllRefreshTokens,
} from "./refresh"
```

- [ ] **Step 6: Run test to verify it passes**

Run: `pnpm --filter @zlog/auth test`
Expected: PASS (all tests).

- [ ] **Step 7: Commit**

```bash
git add packages/auth package.json pnpm-lock.yaml
git commit -m "feat(auth): add refresh token rotation and access token typ"
```

---

### Task 3: Web cookies + auth routes

**Files:**
- Modify: `apps/web/src/lib/auth-cookie.ts`
- Create: `apps/web/src/lib/admin-session-cookies.ts`
- Modify: `apps/web/src/app/api/auth/login/route.ts`
- Create: `apps/web/src/app/api/auth/refresh/route.ts`
- Modify: `apps/web/src/app/api/auth/logout/route.ts`
- Modify: `apps/web/src/app/api/auth/change-password/route.ts`
- Modify: `apps/web/src/app/api/auth/reset/route.ts`
- Test: `apps/web/test/auth-cookie.test.ts`

**Interfaces:**
- Consumes: `createToken`, `issueRefreshToken`, `rotateRefreshToken`, `revokeRefreshToken`, `revokeAllRefreshTokens` from `@zlog/auth`
- Produces: `ADMIN_REFRESH_COOKIE`, `ADMIN_ACCESS_MAX_AGE_SECONDS`, `ADMIN_REFRESH_MAX_AGE_SECONDS`, `adminCookieOptions(protocol, hostname, maxAge)`; `setAdminSessionCookies(res, origin, tokens)`, `clearAdminSessionCookies(res, origin)`; `POST /api/auth/refresh`

- [ ] **Step 1: Update the failing test**

Replace `apps/web/test/auth-cookie.test.ts` with:

```ts
import { describe, expect, it } from "vitest"
import {
  ADMIN_ACCESS_MAX_AGE_SECONDS,
  ADMIN_REFRESH_COOKIE,
  ADMIN_REFRESH_MAX_AGE_SECONDS,
  ADMIN_TOKEN_COOKIE,
  adminCookieOptions,
  isLoopbackHost,
} from "@/lib/auth-cookie"

describe("adminCookieOptions", () => {
  it("sets HttpOnly, SameSite=Lax and root path", () => {
    const opts = adminCookieOptions("https:", "zephyr110.vercel.app", 60)
    expect(opts.httpOnly).toBe(true)
    expect(opts.sameSite).toBe("lax")
    expect(opts.path).toBe("/")
  })

  it("sets Secure on https regardless of host", () => {
    expect(adminCookieOptions("https:", "zephyr110.vercel.app", 60).secure).toBe(true)
    expect(adminCookieOptions("https:", "localhost", 60).secure).toBe(true)
  })

  it("sets Secure on loopback hosts over plain http (desktop / local dev)", () => {
    expect(adminCookieOptions("http:", "127.0.0.1", 60).secure).toBe(true)
    expect(adminCookieOptions("http:", "localhost", 60).secure).toBe(true)
    expect(adminCookieOptions("http:", "::1", 60).secure).toBe(true)
  })

  it("leaves Secure off for non-loopback http hosts", () => {
    expect(adminCookieOptions("http:", "192.168.1.10", 60).secure).toBe(false)
    expect(adminCookieOptions("http:", "blog.example.com", 60).secure).toBe(false)
  })

  it("uses the caller-supplied max-age", () => {
    expect(
      adminCookieOptions("https:", "x.com", ADMIN_ACCESS_MAX_AGE_SECONDS).maxAge
    ).toBe(15 * 60)
    expect(
      adminCookieOptions("https:", "x.com", ADMIN_REFRESH_MAX_AGE_SECONDS).maxAge
    ).toBe(7 * 24 * 60 * 60)
    expect(adminCookieOptions("https:", "x.com", 0).maxAge).toBe(0)
  })
})

describe("isLoopbackHost", () => {
  it("matches localhost and loopback IPs", () => {
    expect(isLoopbackHost("localhost")).toBe(true)
    expect(isLoopbackHost("127.0.0.1")).toBe(true)
    expect(isLoopbackHost("::1")).toBe(true)
  })

  it("rejects other hosts", () => {
    expect(isLoopbackHost("example.com")).toBe(false)
    expect(isLoopbackHost("127.0.0.2")).toBe(false)
    expect(isLoopbackHost("")).toBe(false)
  })
})

describe("admin session cookie names and lifetimes", () => {
  it("keeps the historical access cookie name (proxy/desktop depend on it)", () => {
    expect(ADMIN_TOKEN_COOKIE).toBe("blog-admin-token")
  })

  it("uses a separate refresh cookie", () => {
    expect(ADMIN_REFRESH_COOKIE).toBe("blog-admin-refresh")
  })

  it("keeps cookie max-ages in lockstep with the token lifetimes", () => {
    expect(ADMIN_ACCESS_MAX_AGE_SECONDS).toBe(15 * 60)
    expect(ADMIN_REFRESH_MAX_AGE_SECONDS).toBe(7 * 24 * 60 * 60)
  })
})
```

Run: `pnpm --filter @zlog/web test -- auth-cookie`
Expected: FAIL — `ADMIN_ACCESS_MAX_AGE_SECONDS` not exported / maxAge assertion fails.

- [ ] **Step 2: Update `apps/web/src/lib/auth-cookie.ts`**

Replace the file with (keep the top doc comment adapted to two cookies):

```ts
/**
 * Admin session cookies — set server-side so tokens never reach JavaScript:
 *
 * - `blog-admin-token`: short-lived access JWT (15m).
 * - `blog-admin-refresh`: 7-day sliding refresh token (opaque, hashed at rest).
 *
 * - `HttpOnly`: `document.cookie` can't read them, so any XSS on the blog
 *   (e.g. a hostile uploaded SVG opened as a document) can't exfiltrate
 *   the admin tokens.
 * - `Secure`: never sent in cleartext, except from loopback origins
 *   (localhost / 127.0.0.1 / ::1), which browsers treat as trustworthy
 *   — that keeps local dev and the desktop app (http://127.0.0.1)
 *   working.
 * - `SameSite=Lax`: the cookies are withheld from cross-site POSTs, which
 *   blocks the classic form-based CSRF against the admin APIs.
 *
 * This module is deliberately client-safe (no node: imports): the web
 * client imports ADMIN_SESSION_EVENT machinery from api-client, which
 * imports this file too.
 */

export const ADMIN_TOKEN_COOKIE = "blog-admin-token"
export const ADMIN_REFRESH_COOKIE = "blog-admin-refresh"

/** Access JWT lifetime — keep in lockstep with @zlog/auth ACCESS_TOKEN_TTL (15m). */
export const ADMIN_ACCESS_MAX_AGE_SECONDS = 15 * 60

/** Refresh token lifetime — 7-day sliding, reset on every refresh. */
export const ADMIN_REFRESH_MAX_AGE_SECONDS = 7 * 24 * 60 * 60

export interface AdminCookieOptions {
  httpOnly: true
  secure: boolean
  sameSite: "lax"
  path: string
  maxAge: number
}

export function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  )
}

/**
 * Cookie flags for an admin session cookie. `Secure` is only safe to set
 * when the connection is https or the host is loopback — Chromium, Firefox
 * and Safari all accept Secure cookies from loopback origins, so the
 * desktop app and local dev keep working; any other plain-http host gets
 * an insecure cookie.
 */
export function adminCookieOptions(
  protocol: string,
  hostname: string,
  maxAge: number
): AdminCookieOptions {
  return {
    httpOnly: true,
    secure: protocol === "https:" || isLoopbackHost(hostname),
    sameSite: "lax",
    path: "/",
    maxAge,
  }
}
```

- [ ] **Step 3: Run the cookie test to verify it passes**

Run: `pnpm --filter @zlog/web test -- auth-cookie`
Expected: PASS.

- [ ] **Step 4: Create `apps/web/src/lib/admin-session-cookies.ts`**

```ts
import { type NextResponse } from "next/server"
import {
  ADMIN_ACCESS_MAX_AGE_SECONDS,
  ADMIN_REFRESH_COOKIE,
  ADMIN_REFRESH_MAX_AGE_SECONDS,
  ADMIN_TOKEN_COOKIE,
  adminCookieOptions,
} from "@/lib/auth-cookie"

type CookieOrigin = { protocol: string; hostname: string }

export function setAdminSessionCookies(
  res: NextResponse,
  origin: CookieOrigin,
  tokens: { accessToken: string; refreshToken: string }
): void {
  res.cookies.set(
    ADMIN_TOKEN_COOKIE,
    tokens.accessToken,
    adminCookieOptions(origin.protocol, origin.hostname, ADMIN_ACCESS_MAX_AGE_SECONDS)
  )
  res.cookies.set(
    ADMIN_REFRESH_COOKIE,
    tokens.refreshToken,
    adminCookieOptions(
      origin.protocol,
      origin.hostname,
      ADMIN_REFRESH_MAX_AGE_SECONDS
    )
  )
}

export function clearAdminSessionCookies(
  res: NextResponse,
  origin: CookieOrigin
): void {
  res.cookies.set(
    ADMIN_TOKEN_COOKIE,
    "",
    adminCookieOptions(origin.protocol, origin.hostname, 0)
  )
  res.cookies.set(
    ADMIN_REFRESH_COOKIE,
    "",
    adminCookieOptions(origin.protocol, origin.hostname, 0)
  )
}
```

- [ ] **Step 5: Update `POST /api/auth/login`**

Replace `apps/web/src/app/api/auth/login/route.ts` with:

```ts
import { NextRequest, NextResponse } from "next/server"
import { createToken, attemptLogin, issueRefreshToken } from "@zlog/auth"
import { lockedResponse } from "@/lib/auth-lockout"
import { setAdminSessionCookies } from "@/lib/admin-session-cookies"

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { username, password } = body

    // Truthiness alone would let non-string values through (e.g. a numeric
    // password), which then throws inside bcrypt — reject them here so the
    // attempt still counts and throttles like any other failure.
    if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
      return NextResponse.json(
        { error: "Username and password are required" },
        { status: 400 }
      )
    }

    const attempt = await attemptLogin(username, password)

    if (attempt.status === "locked") {
      return lockedResponse(attempt.retryAfterSeconds)
    }

    if (attempt.status === "invalid") {
      return NextResponse.json(
        { error: "Invalid username or password" },
        { status: 401 }
      )
    }

    const accessToken = await createToken(attempt.user)
    const refreshToken = await issueRefreshToken(attempt.user)
    if (!refreshToken) {
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      )
    }

    // Both tokens ride ONLY in HttpOnly + Secure + SameSite=Lax cookies —
    // never returned to JavaScript, so XSS can't read them and cross-site
    // POSTs can't carry them (CSRF).
    const res = NextResponse.json({ user: attempt.user })
    setAdminSessionCookies(res, request.nextUrl, { accessToken, refreshToken })
    return res
  } catch (error) {
    console.error("Login error:", error)
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    )
  }
}
```

- [ ] **Step 6: Create `POST /api/auth/refresh`**

Create `apps/web/src/app/api/auth/refresh/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server"
import { createToken, rotateRefreshToken } from "@zlog/auth"
import { ADMIN_REFRESH_COOKIE } from "@/lib/auth-cookie"
import {
  clearAdminSessionCookies,
  setAdminSessionCookies,
} from "@/lib/admin-session-cookies"

/** Exchange a valid refresh cookie for a fresh access + refresh pair.
 *  Deliberately skips requireAuth — the access token may already be expired. */
export async function POST(request: NextRequest) {
  try {
    const raw = request.cookies.get(ADMIN_REFRESH_COOKIE)?.value
    const result = raw ? await rotateRefreshToken(raw) : null

    if (!result) {
      const res = NextResponse.json(
        { error: "Invalid or expired refresh token" },
        { status: 401 }
      )
      clearAdminSessionCookies(res, request.nextUrl)
      return res
    }

    const accessToken = await createToken(result.user)
    const res = NextResponse.json({ user: result.user })
    setAdminSessionCookies(res, request.nextUrl, {
      accessToken,
      refreshToken: result.refreshToken,
    })
    return res
  } catch (error) {
    console.error("Refresh error:", error)
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    )
  }
}
```

- [ ] **Step 7: Update `POST /api/auth/logout`**

Replace `apps/web/src/app/api/auth/logout/route.ts` with:

```ts
import { NextRequest, NextResponse } from "next/server"
import { revokeRefreshToken } from "@zlog/auth"
import { ADMIN_REFRESH_COOKIE } from "@/lib/auth-cookie"
import { clearAdminSessionCookies } from "@/lib/admin-session-cookies"

/** Revoke the refresh family and drop both HttpOnly session cookies.
 *  Client JS can't delete HttpOnly cookies itself, so logout must go
 *  through the server. */
export async function POST(request: NextRequest) {
  const raw = request.cookies.get(ADMIN_REFRESH_COOKIE)?.value
  if (raw) {
    try {
      await revokeRefreshToken(raw)
    } catch (error) {
      // Cookie clearing below must still happen even if the DB is down.
      console.error("Logout revoke error:", error)
    }
  }
  const res = NextResponse.json({ success: true })
  clearAdminSessionCookies(res, request.nextUrl)
  return res
}
```

- [ ] **Step 8: Update change-password and reset revocation**

In `apps/web/src/app/api/auth/change-password/route.ts`:

Replace:
```ts
import { verifyLogin, hashPassword, recordFailedAttempt } from "@zlog/auth"
```
with:
```ts
import {
  verifyLogin,
  hashPassword,
  recordFailedAttempt,
  revokeAllRefreshTokens,
} from "@zlog/auth"
```

And after the `if (!updated) { ... }` block (before `clearLoginFailures`), add:

```ts
    await revokeAllRefreshTokens(user.username)
```

In `apps/web/src/app/api/auth/reset/route.ts`:

Replace:
```ts
import { attemptRecoveryKey, hashPassword } from "@zlog/auth"
```
with:
```ts
import { attemptRecoveryKey, hashPassword, revokeAllRefreshTokens } from "@zlog/auth"
```

And after the `if (!updated) { ... }` block, add:

```ts
    await revokeAllRefreshTokens(username)
```

- [ ] **Step 9: Verify types and tests**

Run: `pnpm --filter @zlog/web typecheck && pnpm --filter @zlog/web test -- auth-cookie`
Expected: typecheck clean, tests PASS.

- [ ] **Step 10: Commit**

```bash
git add apps/web/src/lib/auth-cookie.ts apps/web/src/lib/admin-session-cookies.ts apps/web/src/app/api/auth apps/web/test/auth-cookie.test.ts
git commit -m "feat(web): issue access and refresh cookies in auth routes"
```

---

### Task 4: Proxy read-only refresh fallback

**Files:**
- Modify: `apps/web/src/proxy.ts`

**Interfaces:**
- Consumes: `verifyToken`, `validateRefreshToken` from `@zlog/auth`; `ADMIN_REFRESH_COOKIE`, `ADMIN_TOKEN_COOKIE` from `@/lib/auth-cookie`

- [ ] **Step 1: Edit `apps/web/src/proxy.ts`**

Replace the imports:

```ts
import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { verifyToken, validateRefreshToken } from "@zlog/auth"
import { ADMIN_REFRESH_COOKIE, ADMIN_TOKEN_COOKIE } from "@/lib/auth-cookie"
```

Replace the token check block:

```ts
  const token = request.cookies.get(ADMIN_TOKEN_COOKIE)?.value
  const user = token ? await verifyToken(token) : null

  // Read-only fallback: an expired access cookie can be renewed client-side
  // when a valid refresh cookie is present, so don't bounce to login yet.
  // proxy never rotates or writes — the client calls /api/auth/refresh.
  const refreshRaw = user ? null : request.cookies.get(ADMIN_REFRESH_COOKIE)?.value
  const refreshedUser = refreshRaw ? await validateRefreshToken(refreshRaw) : null

  // Document navigations without a session go to login. RSC client
  // navigations must not 302 — Next then renders the global error page
  // ("This page couldn’t load / Reload to try again, or go back").
  // The admin layout already redirects via localStorage when needed.
  if (
    shouldRedirectAdminToLogin({
      pathname,
      hasUser: !!user || !!refreshedUser,
      isRsc: isAppRouterRscRequest(request.headers),
    })
  ) {
```

- [ ] **Step 2: Verify typecheck**

Run: `pnpm --filter @zlog/web typecheck`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add apps/web/src/proxy.ts
git commit -m "feat(web): allow proxy to pass on valid refresh cookie"
```

---

### Task 5: Client `apiFetch` — single-flight refresh and one retry

**Files:**
- Modify: `apps/web/src/lib/api-client.ts`
- Test: `apps/web/test/api-client.test.ts`

**Interfaces:**
- Consumes: `POST /api/auth/refresh`, `POST /api/auth/logout` (existing)
- Produces: updated `apiFetch(url, options)` behavior; no exported signature change

- [ ] **Step 1: Write the failing test**

Create `apps/web/test/api-client.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest"

type Handler = (url: string, init?: RequestInit) => Promise<Response> | Response

function jsonResponse(status: number): Response {
  return new Response(JSON.stringify({}), { status })
}

async function loadApiClient(fetchImpl: Handler) {
  vi.resetModules()
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    fetchImpl(String(input), init)
  )
  vi.stubGlobal("fetch", fetchMock)
  const store = new Map<string, string>()
  const localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  }
  vi.stubGlobal("localStorage", localStorage)
  const location = { pathname: "/admin/dashboard", href: "" }
  const events: string[] = []
  vi.stubGlobal("window", {
    localStorage,
    location,
    dispatchEvent: (e: Event) => {
      events.push(e.type)
      return true
    },
  })
  const mod = await import("@/lib/api-client")
  return { mod, fetchMock, location, localStorage, store, events }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("apiFetch refresh flow", () => {
  it("refreshes once after a 401 and retries the original request", async () => {
    let protectedCalls = 0
    const { mod, fetchMock } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(200)
      if (url === "/api/data") {
        protectedCalls += 1
        return jsonResponse(protectedCalls === 1 ? 401 : 200)
      }
      return jsonResponse(200)
    })
    const res = await mod.apiFetch("/api/data")
    expect(res.status).toBe(200)
    expect(protectedCalls).toBe(2)
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/auth/refresh")).toHaveLength(1)
  })

  it("replays the original method and body on retry", async () => {
    const seen: Array<{ method?: string; body?: BodyInit | null }> = []
    let calls = 0
    const { mod } = await loadApiClient((url, init) => {
      if (url === "/api/auth/refresh") return jsonResponse(200)
      calls += 1
      seen.push({ method: init?.method, body: init?.body ?? null })
      return jsonResponse(calls === 1 ? 401 : 200)
    })
    await mod.apiFetch("/api/posts", { method: "POST", body: JSON.stringify({ a: 1 }) })
    expect(seen).toEqual([
      { method: "POST", body: JSON.stringify({ a: 1 }) },
      { method: "POST", body: JSON.stringify({ a: 1 }) },
    ])
  })

  it("shares one refresh request across concurrent 401s", async () => {
    let refreshCalls = 0
    let protectedCalls = 0
    const { mod } = await loadApiClient(async (url) => {
      if (url === "/api/auth/refresh") {
        refreshCalls += 1
        await new Promise((r) => setTimeout(r, 5))
        return jsonResponse(200)
      }
      protectedCalls += 1
      return jsonResponse(protectedCalls <= 2 ? 401 : 200)
    })
    const [a, b] = await Promise.all([
      mod.apiFetch("/api/a"),
      mod.apiFetch("/api/b"),
    ])
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(refreshCalls).toBe(1)
    expect(protectedCalls).toBe(4)
  })

  it("redirects to login when the refresh fails and does not retry", async () => {
    let protectedCalls = 0
    const { mod, location, fetchMock, store } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(401)
      if (url === "/api/data") {
        protectedCalls += 1
        return jsonResponse(401)
      }
      return jsonResponse(200)
    })
    store.set("zlog-admin-session", "1")
    const res = await mod.apiFetch("/api/data")
    expect(res.status).toBe(401)
    expect(protectedCalls).toBe(1)
    expect(location.href).toBe("/admin/login")
    expect(store.has("zlog-admin-session")).toBe(false)
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/auth/refresh")).toBe(true)
  })

  it("redirects when the retried request is still 401", async () => {
    const { mod, location } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(200)
      return jsonResponse(401)
    })
    const res = await mod.apiFetch("/api/data")
    expect(res.status).toBe(401)
    expect(location.href).toBe("/admin/login")
  })

  it("does not refresh or redirect on exempt auth endpoints", async () => {
    for (const path of [
      "/api/auth/login",
      "/api/auth/change-password",
      "/api/auth/reset",
      "/api/auth/refresh",
    ]) {
      const { mod, location, fetchMock } = await loadApiClient(() => jsonResponse(401))
      const res = await mod.apiFetch(path, { method: "POST" })
      expect(res.status).toBe(401)
      expect(location.href).toBe("")
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it("still refreshes under skipAuthRedirect but never redirects on failure", async () => {
    let protectedCalls = 0
    const { mod, location, store } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(401)
      protectedCalls += 1
      return jsonResponse(401)
    })
    store.set("zlog-admin-session", "1")
    const res = await mod.apiFetch("/api/auth/me", { skipAuthRedirect: true })
    expect(res.status).toBe(401)
    expect(protectedCalls).toBe(1)
    expect(location.href).toBe("")
    expect(store.has("zlog-admin-session")).toBe(true)
  })

  it("retries under skipAuthRedirect when refresh succeeds", async () => {
    let protectedCalls = 0
    const { mod, location } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(200)
      protectedCalls += 1
      if (url === "/api/auth/me") return jsonResponse(protectedCalls === 1 ? 401 : 200)
      return jsonResponse(200)
    })
    const res = await mod.apiFetch("/api/auth/me", { skipAuthRedirect: true })
    expect(res.status).toBe(200)
    expect(location.href).toBe("")
  })

  it("does not refresh on non-401 responses", async () => {
    const { mod, fetchMock } = await loadApiClient(() => jsonResponse(500))
    const res = await mod.apiFetch("/api/data")
    expect(res.status).toBe(500)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
```

Run: `pnpm --filter @zlog/web test -- api-client`
Expected: FAIL (no refresh/retry logic yet).

- [ ] **Step 2: Update `apps/web/src/lib/api-client.ts`**

Replace the file with:

```ts
/**
 * Client-side admin session helpers.
 *
 * The session tokens live ONLY in HttpOnly cookies set by /api/auth/*
 * — JavaScript never sees them (see lib/auth-cookie.ts). What the client
 * tracks instead:
 *  - a non-sensitive localStorage flag mirroring "a session exists",
 *    used for analytics suppression and the footer's admin link;
 *  - an event dispatched on login/logout so same-tab listeners (and the
 *    cross-tab `storage` event) can re-read the flag.
 */

/** localStorage flag — "1" while a session exists. Never holds the token.
 *  Exporting it lets client components (site-analytics bootstrap) read
 *  the same key instead of duplicating the literal. */
export const ADMIN_SESSION_FLAG = "zlog-admin-session"

/** Same-tab signal for analytics (and other listeners) when login/logout
 *  mutates the session flag — the browser `storage` event only fires
 *  cross-tab. */
export const ADMIN_SESSION_EVENT = "zlog:admin-session"
const REQUEST_TIMEOUT = 15_000

// Routes whose 401 responses are business errors (wrong password) or are
// handled by the refresh flow itself — never auto-refresh or redirect on these.
const AUTH_EXEMPT_PATHS = [
  "/api/auth/login",
  "/api/auth/change-password",
  "/api/auth/reset", // wrong recovery key is a business error, not a dead session
  "/api/auth/refresh",
]

function notifyAdminSessionChange(): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new Event(ADMIN_SESSION_EVENT))
}

/** True when this browser holds an admin session (localStorage flag).
 *  Used to suppress analytics collection for the owner's own browsing. */
export function hasAdminSession(): boolean {
  if (typeof window === "undefined") return false
  return localStorage.getItem(ADMIN_SESSION_FLAG) === "1"
}

/**
 * Called after a successful login. The server already set the HttpOnly
 * session cookies; this mirrors a localStorage flag (for client-side
 * session detection) and notifies same-tab listeners.
 */
export function setToken(): void {
  if (typeof window !== "undefined") {
    localStorage.setItem(ADMIN_SESSION_FLAG, "1")
    notifyAdminSessionChange()
  }
}

/** Clear the session: drop the local flag immediately (client state must
 *  not depend on a network round-trip), then ask the server to delete
 *  the HttpOnly cookies. Best effort — the request is fire-and-forget. */
export async function clearToken(): Promise<void> {
  if (typeof window !== "undefined") {
    localStorage.removeItem(ADMIN_SESSION_FLAG)
    notifyAdminSessionChange()
  }
  try {
    await fetch("/api/auth/logout", { method: "POST" })
  } catch {
    // best effort — local state is already cleared
  }
}

/** Redirect to the login page (only when a session has genuinely expired). */
function redirectToLogin(): void {
  void clearToken()
  if (
    typeof window !== "undefined" &&
    !window.location.pathname.startsWith("/admin/login")
  ) {
    window.location.href = "/admin/login"
  }
}

// Single-flight refresh: concurrent 401s share one POST so a burst of
// parallel requests can't rotate the refresh token several times at once.
let refreshInFlight: Promise<boolean> | null = null

function refreshAdminSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch("/api/auth/refresh", { method: "POST" })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null
      })
  }
  return refreshInFlight
}

interface ApiFetchOptions extends RequestInit {
  /** Skip the final 401 → login redirect for this request (refresh is still attempted). */
  skipAuthRedirect?: boolean
  /** Override the default 15s timeout (e.g. image uploads, which include
   *  compression + a GitHub push and can take 10-60s). */
  timeout?: number
}

function isAuthExempt(url: string): boolean {
  return AUTH_EXEMPT_PATHS.some((path) => url.includes(path))
}

/**
 * fetch wrapper with:
 * - automatic cookie-based auth (the HttpOnly session cookies are sent by
 *   the browser on same-origin requests — no Authorization header needed)
 * - FormData-aware Content-Type handling
 * - 15s timeout per attempt (fetch has no default timeout)
 * - 401 → one single-flight refresh + one retry; if refresh fails, clear
 *   session + redirect to /admin/login
 * - login/change-password/reset/refresh 401s are business errors or are
 *   handled by the refresh flow itself
 */
export async function apiFetch(
  url: string,
  options: ApiFetchOptions = {}
): Promise<Response> {
  const { skipAuthRedirect = false, timeout = REQUEST_TIMEOUT, ...init } = options
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string>),
  }

  // Don't set Content-Type for FormData (browser sets it with boundary)
  if (!(init.body instanceof FormData)) {
    headers["Content-Type"] = headers["Content-Type"] || "application/json"
  }

  const callerSignal = init.signal ?? undefined

  async function doFetch(): Promise<Response> {
    // Merge a caller-provided signal with the timeout. AbortSignal.any is
    // the clean way; where it is missing (Safari < 17.4) the two are wired
    // manually — a bare `init.signal ?? timeout` would silently drop the
    // timeout whenever a caller passed a signal.
    const timeoutSignal = AbortSignal.timeout(timeout)
    let signal: AbortSignal = timeoutSignal
    let removeAbortListeners: (() => void) | undefined
    if (callerSignal) {
      if (typeof AbortSignal.any === "function") {
        signal = AbortSignal.any([callerSignal, timeoutSignal])
      } else {
        const controller = new AbortController()
        const abort = (reason: unknown) => controller.abort(reason)
        const onCallerAbort = () => abort(callerSignal.reason)
        const onTimeout = () => abort(timeoutSignal.reason)
        callerSignal.addEventListener("abort", onCallerAbort, { once: true })
        timeoutSignal.addEventListener("abort", onTimeout, { once: true })
        if (callerSignal.aborted) onCallerAbort()
        removeAbortListeners = () => {
          callerSignal.removeEventListener("abort", onCallerAbort)
          timeoutSignal.removeEventListener("abort", onTimeout)
        }
        signal = controller.signal
      }
    }

    try {
      // Network failure or timeout propagates to the caller (which shows
      // its network-error toast).
      return await fetch(url, { ...init, headers, signal })
    } finally {
      removeAbortListeners?.()
    }
  }

  const res = await doFetch()

  if (res.status !== 401 || isAuthExempt(url)) {
    return res
  }

  const refreshed = await refreshAdminSession()
  if (!refreshed) {
    if (!skipAuthRedirect) redirectToLogin()
    return res
  }

  // Retry once with the same init — the browser stored the fresh access
  // cookie from the refresh response's Set-Cookie.
  const retry = await doFetch()
  if (retry.status === 401 && !skipAuthRedirect) {
    redirectToLogin()
  }
  return retry
}
```

- [ ] **Step 3: Run tests to verify they pass**

Run: `pnpm --filter @zlog/web test -- api-client`
Expected: PASS (all 9 tests).

- [ ] **Step 4: Verify typecheck**

Run: `pnpm --filter @zlog/web typecheck`
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/api-client.ts apps/web/test/api-client.test.ts
git commit -m "feat(web): refresh access token once on 401 in apiFetch"
```

---

### Task 6: Public snapshot export — drop refresh table

**Files:**
- Modify: `packages/database/test/export-public-snapshot.test.ts`
- Modify: `packages/database/scripts/export-public-snapshot.mjs`

- [ ] **Step 1: Update the failing test**

In `packages/database/test/export-public-snapshot.test.ts`:

Add `"REFRESHTOKENHASH0005"` to the `SECRETS` array.

In the `db.batch([...])` table list, add after the `site_settings` create:

```ts
        "CREATE TABLE admin_refresh_tokens (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE)",
        "INSERT INTO admin_refresh_tokens (id, token_hash) VALUES ('rt1', 'REFRESHTOKENHASH0005')",
```

In the assertions after the existing `count(...)` checks, add:

```ts
      expect(
        await count(
          "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'admin_refresh_tokens'"
        )
      ).toBe(0)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @zlog/database test -- export-public-snapshot`
Expected: FAIL — table still exists / leaked secret `REFRESHTOKENHASH0005`.

- [ ] **Step 3: Update the export script**

In `packages/database/scripts/export-public-snapshot.mjs`, add to `statements` (after the media line):

```js
    // 用 DROP TABLE IF EXISTS：旧库可能还没懒建这张表，DELETE 会因 no such
    // table 失败；公开快照不需要该表。
    ["DROP TABLE IF EXISTS admin_refresh_tokens", "admin_refresh_tokens"],
```

Add to `checks` (after the media check):

```js
    [
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'admin_refresh_tokens'",
      "admin_refresh_tokens",
    ],
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @zlog/database test -- export-public-snapshot`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/database/scripts/export-public-snapshot.mjs packages/database/test/export-public-snapshot.test.ts
git commit -m "fix(database): drop refresh tokens from public snapshot"
```

---

### Task 7: Full verification + manual E2E

**Files:** none (verification only)

- [ ] **Step 1: Run the full test suite and static checks**

```bash
pnpm --filter @zlog/database test
pnpm --filter @zlog/auth test
pnpm --filter @zlog/web test
pnpm --filter @zlog/web typecheck
pnpm --filter @zlog/web lint
```

Expected: all PASS / clean.

- [ ] **Step 2: Start a fresh dev server on port 3200 with a temp DB**

```bash
export E2E_DIR="$CLAUDE_JOB_DIR/tmp/dual-token-e2e"
mkdir -p "$E2E_DIR"
rm -f "$E2E_DIR/e2e.db" "$E2E_DIR/e2e.db-wal" "$E2E_DIR/e2e.db-shm" "$E2E_DIR"/*.txt
HASH_B64=$(node -e 'const b=require("./packages/auth/node_modules/bcryptjs");console.log(Buffer.from(b.hashSync("e2e-pass-123",4)).toString("base64"))')
TURSO_DATABASE_URL="file:$E2E_DIR/e2e.db" \
SESSION_SECRET="e2e-session-secret" \
ADMIN_USERNAME="admin" \
ADMIN_PASSWORD_HASH="$HASH_B64" \
pnpm --filter @zlog/web exec next dev -p 3200
```

Run the server in the background; confirm `lsof -nP -iTCP:3200` shows the process from this worktree. Use `http://localhost:3200` (not 127.0.0.1 — Next 16 dev treats 127.0.0.1 as cross-origin and won't hydrate).

- [ ] **Step 3: Verify login / refresh / proxy / logout / revocation with curl**

Never print cookie values — only HTTP status codes and cookie-name counts.

```bash
BASE=http://localhost:3200
JAR="$E2E_DIR/jar.txt"
REFRESH_ONLY="$E2E_DIR/refresh-only.txt"

# login → 200, both cookies stored
curl -s -o /dev/null -w '%{http_code}\n' -c "$JAR" -X POST "$BASE/api/auth/login" \
  -H 'Content-Type: application/json' -d '{"username":"admin","password":"e2e-pass-123"}'
grep -c 'blog-admin-token' "$JAR"    # expect 1
grep -c 'blog-admin-refresh' "$JAR"  # expect 1

grep -v 'blog-admin-token' "$JAR" > "$REFRESH_ONLY"

# refresh cookie alone is not an access credential
curl -s -o /dev/null -w '%{http_code}\n' -b "$REFRESH_ONLY" "$BASE/api/auth/me"   # expect 401

# proxy fallback: refresh cookie (no access) passes /admin/dashboard; anonymous redirects
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -b "$REFRESH_ONLY" "$BASE/admin/dashboard"  # expect 200 (no /admin/login)
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' "$BASE/admin/dashboard"                      # expect 307 .../admin/login

# refresh rotates → new pair in JAR2
JAR2="$E2E_DIR/jar2.txt"
curl -s -o /dev/null -w '%{http_code}\n' -b "$REFRESH_ONLY" -c "$JAR2" -X POST "$BASE/api/auth/refresh"  # expect 200
curl -s -o /dev/null -w '%{http_code}\n' -b "$JAR2" "$BASE/api/auth/me"                                   # expect 200

# reuse old refresh within the 30s grace window → still 200
curl -s -o /dev/null -w '%{http_code}\n' -b "$REFRESH_ONLY" -X POST "$BASE/api/auth/refresh"              # expect 200
```

- [ ] **Step 4: Verify reuse detection after the grace window**

Age the rotated row so the old refresh token is past the 30s window, then replay it:

```bash
E2E_DIR="$E2E_DIR" node -e '
const { createClient } = require("./packages/database/node_modules/@libsql/client");
(async () => {
  const db = createClient({ url: "file:" + process.env.E2E_DIR + "/e2e.db" });
  await db.execute({
    sql: "UPDATE admin_refresh_tokens SET rotated_at = ? WHERE rotated_at IS NOT NULL",
    args: ["2020-01-01T00:00:00.000Z"],
  });
  db.close();
})();
'

# old token replay → 401 and revokes the whole family
curl -s -o /dev/null -w '%{http_code}\n' -b "$REFRESH_ONLY" -X POST "$BASE/api/auth/refresh"  # expect 401
# the newest token in that family is now revoked too
curl -s -o /dev/null -w '%{http_code}\n' -b "$JAR2" -X POST "$BASE/api/auth/refresh"         # expect 401
```

- [ ] **Step 5: Verify logout and password change revocation**

```bash
# logout revokes the family
JAR3="$E2E_DIR/jar3.txt"
curl -s -o /dev/null -w '%{http_code}\n' -c "$JAR3" -X POST "$BASE/api/auth/login" \
  -H 'Content-Type: application/json' -d '{"username":"admin","password":"e2e-pass-123"}'  # expect 200
grep -v 'blog-admin-token' "$JAR3" > "$E2E_DIR/jar3-refresh.txt"
curl -s -o /dev/null -w '%{http_code}\n' -b "$JAR3" -c "$JAR3" -X POST "$BASE/api/auth/logout"  # expect 200
curl -s -o /dev/null -w '%{http_code}\n' -b "$E2E_DIR/jar3-refresh.txt" -X POST "$BASE/api/auth/refresh"  # expect 401

# change-password revokes all refresh tokens
JAR4="$E2E_DIR/jar4.txt"
curl -s -o /dev/null -w '%{http_code}\n' -c "$JAR4" -X POST "$BASE/api/auth/login" \
  -H 'Content-Type: application/json' -d '{"username":"admin","password":"e2e-pass-123"}'  # expect 200
grep -v 'blog-admin-token' "$JAR4" > "$E2E_DIR/jar4-refresh.txt"
curl -s -o /dev/null -w '%{http_code}\n' -b "$JAR4" -X POST "$BASE/api/auth/change-password" \
  -H 'Content-Type: application/json' -d '{"currentPassword":"e2e-pass-123","newPassword":"e2e-pass-456"}'  # expect 200
curl -s -o /dev/null -w '%{http_code}\n' -b "$E2E_DIR/jar4-refresh.txt" -X POST "$BASE/api/auth/refresh"  # expect 401
```

- [ ] **Step 6: Browser-level check of the silent-refresh flow**

With Playwright against `http://localhost:3200` (password now `e2e-pass-456`):
1. Log in at `/admin/login` → lands on `/admin/dashboard`.
2. Delete ONLY the `blog-admin-token` cookie from the browser context (e.g. `context.clearCookies({ name: "blog-admin-token" })` via `browser_run_code_unsafe`).
3. Trigger an admin API call (navigate to a page whose layout calls `/api/auth/me` or reload the dashboard) and observe the network: `POST /api/auth/refresh` → 200, the original request retried → 200, URL stays in `/admin/*` (no redirect to `/admin/login`).
4. Stop the dev server started in Step 2 (kill only the process bound to port 3200 from this worktree).

- [ ] **Step 7: Push branch**

```bash
git push origin feat/dual-token
```

PR #94 updates automatically. Report results.

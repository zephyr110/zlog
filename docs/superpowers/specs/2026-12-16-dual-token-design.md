# 后台双 Token 认证（access + refresh）— 设计

日期：2026-12-16 · 状态：已确认（设计评审通过，待实施）

后台认证从单枚 7 天 JWT 改为 access + refresh 双 token：access 是 15 分钟短命 JWT，refresh 是 7 天滑动的不透明随机令牌（库中只存 sha256 哈希，支持轮换与重用检测）。客户端遇到 401 时单飞调用刷新端点并重试原请求一次，用户无感续期；登出、改密、重置会吊销 refresh。

## Goals

- 双 HttpOnly Cookie：`blog-admin-token`（access JWT，15 分钟）+ `blog-admin-refresh`（refresh 令牌，7 天滑动）。
- 新表 `admin_refresh_tokens`：存 refresh 哈希、家族（family）、轮换/吊销时间戳；每次刷新轮换并签发新行，新 cookie 有效期重置 7 天。
- 重用检测：已轮换令牌在 30 秒宽限期外被重放时吊销整个家族。
- 新端点 `POST /api/auth/refresh`；登出吊销当前家族；改密/重置吊销该用户全部 refresh（与密码版本 pv 双重失效）。
- 客户端 `apiFetch`：401 → 单飞刷新 → 重试原请求一次；刷新失败才清会话并跳登录。
- `proxy.ts` 在不轮换、不写库的前提下放行「access 过期但 refresh 仍有效」的导航。
- 公共快照导出移除 refresh 表；数据库 / 认证 / 前端测试同步补齐。

## Non-goals

- 不做多设备会话管理 UI（会话列表、单独踢下线）；只按家族/用户批量吊销。
- 不新增刷新端点限流；沿用现有登录锁定的思路不做扩展。
- 不支持 Bearer 客户端用刷新端点续期：Bearer 只接受 access token。
- 不重构登录、恢复密钥、锁定逻辑；不改桌面端登录流程（Electron cookie jar 自动承接 Set-Cookie）。
- 不为旧版 7 天 JWT 做兼容——部署后旧 token 直接失效一次，重新登录即可。

## 核心语义

1. **access 短命、refresh 滑动。** 登录签发一对：access JWT 15 分钟；refresh 随机令牌 7 天。每次刷新都轮换：旧行标记 `rotated_at`，新行写入同一 `family_id`，新 cookie 的 `maxAge` 重置 7 天。
2. **refresh 不透明、只存哈希。** 32 字节随机数的 base64url 编码；服务端只存 sha256 hex。库或快照泄露不能直接重放。
3. **重用检测与 30 秒宽限。** 已轮换的令牌再次出现：距 `rotated_at` ≤ 30 秒视为多标签页并发竞态，给同家族签发一枚新令牌（不吊销）；超过 30 秒视为泄露重放，吊销整个家族并拒绝。
4. **密码版本 pv 双重失效。** access 沿用 JWT `pv` 对比 `users.updated_at`；refresh 行也存 `password_version`，刷新时与当前凭证比对。改密/重置提升 pv 并显式吊销该用户全部 refresh。
5. **登出吊销家族。** `POST /api/auth/logout` 读到 refresh cookie 就吊销其家族，并清两枚 cookie；无 cookie 或已失效时幂等成功。
6. **凭证边界。** `verifyToken` 只接受 `typ === "access"` 的 JWT；refresh cookie 永不作为 access 使用；刷新端点响应体只有 `{ user }`，令牌只经 `Set-Cookie` 下发。
7. **代理只读。** `proxy.ts` 只读取并校验 refresh（不轮换、不写库）：access 无效但 refresh 有效（未吊销、未过期、pv 匹配、未轮换或轮换在宽限内）则放行，页面加载后由客户端刷新；否则照旧 302 到 `/admin/login`。
8. **时间戳约定。** 认证层用 `new Date().toISOString()` 生成 ISO-8601 UTC 字符串，SQL 里靠固定宽度字符串比较；测试用 `vi.setSystemTime` 推进时间。

## 1. 数据层 `packages/database/src/refresh-tokens.ts`

```sql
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
```

- 用 `createTableGuard(init)` 懒初始化（同其他模块），初始化 `executeMultiple(SCHEMA)`；失败重置缓存以便重试。
- `id` 由 `insertRefreshToken` 内 `randomUUID()` 生成。

```ts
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

export async function insertRefreshToken(input: NewRefreshToken): Promise<RefreshTokenRecord>
export async function findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null>
export async function claimRefreshToken(id: string, now: string): Promise<boolean>
export async function revokeRefreshFamily(familyId: string, now: string): Promise<void>
export async function revokeUserRefreshTokens(username: string, now: string): Promise<void>
export async function pruneExpiredRefreshTokens(now: string): Promise<void>
```

行为：

- `claimRefreshToken`：单条原子 SQL `UPDATE admin_refresh_tokens SET rotated_at = ? WHERE id = ? AND rotated_at IS NULL AND revoked_at IS NULL AND expires_at > ?`，返回 `rowsAffected > 0`。并发刷新只有一个能拿到 `true`。
- `revokeRefreshFamily` / `revokeUserRefreshTokens`：`UPDATE ... SET revoked_at = ? WHERE family_id|username = ? AND revoked_at IS NULL`。
- `pruneExpiredRefreshTokens`：`DELETE FROM admin_refresh_tokens WHERE expires_at <= ?`。
- 行映射 snake_case → camelCase（对齐 `post-row.ts` 的做法）。
- 从 `packages/database/src/index.ts` 重导出全部类型与函数。

## 2. 认证层 `packages/auth`

### 2.1 `auth.ts` 调整

- `JWT_EXPIRATION = "7d"` 改为 `ACCESS_TOKEN_TTL = "15m"`；`createToken` 载荷加 `typ: "access"`：`{ username, pv, typ: "access" }`。
- `verifyToken`：在 `jwtVerify` 之后要求 `payload.typ === "access"`，否则返回 `null`。旧版无 `typ` 的 7 天 JWT 因此一律被拒。
- 导出 `resolveCredential` 供同包 `refresh.ts` 使用（不经 `packages/auth/src/index.ts` 对外导出）。
- 其余（pv 比对、异常吞掉返回 null）不变。

### 2.2 新文件 `refresh.ts`

常量：`REFRESH_TOKEN_BYTES = 32`、`REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000`、`REFRESH_REUSE_GRACE_MS = 30_000`。

```ts
export function generateRefreshToken(): string            // randomBytes(32).toString("base64url")
export function hashRefreshToken(token: string): string   // sha256 hex (node:crypto)

export async function issueRefreshToken(user: AuthUser): Promise<string | null>
export async function rotateRefreshToken(
  rawToken: string
): Promise<{ user: AuthUser; refreshToken: string } | null>
export async function validateRefreshToken(rawToken: string): Promise<AuthUser | null>
export async function revokeRefreshToken(rawToken: string): Promise<void>
export async function revokeAllRefreshTokens(username: string): Promise<void>
```

- `issueRefreshToken(user)`：`resolveCredential(user.username)`，无凭证返回 `null`。新建 `familyId = randomUUID()`，插入一行（`expiresAt = now + REFRESH_TTL_MS`），顺手 `pruneExpiredRefreshTokens(now)`，返回原始令牌。
- `rotateRefreshToken(rawToken)`：
  1. `hashRefreshToken` → `findRefreshTokenByHash`；无行 → `null`。
  2. `revokedAt !== null` 或 `expiresAt <= now` → `null`。
  3. `resolveCredential(row.username)`；凭证缺失或 `credential.version !== row.passwordVersion` → `revokeRefreshFamily(row.familyId, now)` 后返回 `null`。
  4. `row.rotatedAt === null`：`claimRefreshToken(row.id, now)` 成功 → 同家族插入新行（新随机令牌、`expiresAt = now + REFRESH_TTL_MS`、`passwordVersion = credential.version`）→ 返回 `{ user: { username: row.username }, refreshToken }`。抢占失败（并发竞态）→ 重读该行进入第 5 步。
  5. `row.rotatedAt !== null`：`now - Date.parse(row.rotatedAt) <= REFRESH_REUSE_GRACE_MS` → 宽限：同家族直接插入新行（字段同第 4 步）并返回成功（不吊销家族）；否则 `revokeRefreshFamily(row.familyId, now)` → 返回 `null`。
  6. 成功路径顺手 `pruneExpiredRefreshTokens(now)`。
- `validateRefreshToken(rawToken)`（只读，不写库）：哈希查找 → 存在、`revokedAt === null`、`expiresAt > now`、当前凭证存在且 `credential.version === row.passwordVersion`、且（`rotatedAt === null` 或距 `rotatedAt` ≤ 宽限）→ `{ username: row.username }`；否则 `null`。供 `proxy.ts` 使用。
- `revokeRefreshToken(rawToken)`：哈希查找 → 有行则 `revokeRefreshFamily(row.familyId, now)`；无行静默返回（登出幂等）。
- `revokeAllRefreshTokens(username)`：`revokeUserRefreshTokens(username, now)`。
- `packages/auth/src/index.ts` 重导出 `issueRefreshToken` / `rotateRefreshToken` / `validateRefreshToken` / `revokeRefreshToken` / `revokeAllRefreshTokens`（`generateRefreshToken` / `hashRefreshToken` 仅同包内部与测试用相对路径导入）。

## 3. Web 层：Cookie 与端点

### 3.1 `apps/web/src/lib/auth-cookie.ts`

```ts
export const ADMIN_TOKEN_COOKIE = "blog-admin-token"          // 不变
export const ADMIN_REFRESH_COOKIE = "blog-admin-refresh"
export const ADMIN_ACCESS_MAX_AGE_SECONDS = 15 * 60
export const ADMIN_REFRESH_MAX_AGE_SECONDS = 7 * 24 * 60 * 60

export function adminCookieOptions(
  protocol: string,
  hostname: string,
  maxAge: number
): AdminCookieOptions
```

- 删除 `ADMIN_SESSION_MAX_AGE_SECONDS`；`adminCookieOptions` 增加 `maxAge` 参数（HttpOnly / Secure / SameSite=Lax / Path=/ 规则不变）。
- 清除 cookie 用 `res.cookies.set(name, "", adminCookieOptions(proto, host, 0))`。

### 3.2 新文件 `apps/web/src/lib/admin-session-cookies.ts`（server-only）

```ts
export function setAdminSessionCookies(
  res: NextResponse,
  url: URL,
  tokens: { accessToken: string; refreshToken: string }
): void
export function clearAdminSessionCookies(res: NextResponse, url: URL): void
```

- 统一登录/刷新的「写两枚 cookie」与登出/刷新失败的「清两枚 cookie」，避免各路由重复拼 options。
- access cookie `maxAge` 用 `ADMIN_ACCESS_MAX_AGE_SECONDS`，refresh 用 `ADMIN_REFRESH_MAX_AGE_SECONDS`。

### 3.3 `POST /api/auth/login`

- `attemptLogin` 成功后：`accessToken = await createToken(attempt.user)`；`refreshToken = await issueRefreshToken(attempt.user)`；refresh 为 `null` 时返回 500（凭证缺失，不应发生）。`setAdminSessionCookies` 后返回 `{ user: attempt.user }`。
- 400 / 锁定 / 401 / 500 响应不变。

### 3.4 新端点 `POST /api/auth/refresh`

文件 `apps/web/src/app/api/auth/refresh/route.ts`。

- 读 `ADMIN_REFRESH_COOKIE`；缺失 → `clearAdminSessionCookies`，401 `{ error: "Invalid or expired refresh token" }`。
- `rotateRefreshToken(raw)`：
  - 成功 → `accessToken = await createToken(result.user)`；`setAdminSessionCookies(res, request.nextUrl, { accessToken, refreshToken: result.refreshToken })`；200 `{ user: result.user }`。
  - 失败 → `clearAdminSessionCookies`；401 `{ error: "Invalid or expired refresh token" }`。
- try/catch 包裹：异常 → `console.error("Refresh error:", error)` + 500 `{ error: "Internal server error" }`（同 login 风格）。
- 不调用 `requireAuth`（access 可能已过期，这正是本端点存在的意义）。

### 3.5 `POST /api/auth/logout`

读 refresh cookie → 存在则 `await revokeRefreshToken(raw)` → `clearAdminSessionCookies` → `{ success: true }`。幂等。

### 3.6 `POST /api/auth/change-password`

`setUserPassword` 成功之后调用 `await revokeAllRefreshTokens(user.username)`；其余不变（仍返回 `{ success: true, requireRelogin: true }`）。

### 3.7 `POST /api/auth/reset`

`setUserPassword` 成功之后调用 `await revokeAllRefreshTokens(username)`。

### 3.8 `requireAuth`（`apps/web/src/lib/api-auth.ts`）

不变：只读 `ADMIN_TOKEN_COOKIE` 或 `Authorization: Bearer` 并 `verifyToken`；refresh cookie 不能作为访问凭证。

### 3.9 `apps/web/src/proxy.ts`

access cookie 校验失败后，读 `ADMIN_REFRESH_COOKIE` 并 `validateRefreshToken`（只读）；`hasUser: !!user || !!refreshedUser`。其余重定向逻辑不变。

## 4. 客户端 `apps/web/src/lib/api-client.ts`

- `AUTH_EXEMPT_PATHS` 增加 `"/api/auth/refresh"`：这些路径的 401 是业务失败或由刷新流程自行处理，不自动刷新也不跳转。
- 新增模块级单飞刷新：

```ts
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
```

直接 `fetch`（不经 `apiFetch`，避免递归），不带自定义超时/头。

- `apiFetch` 流程（把现有 `fetch` 调用抽成内部 `doFetch` 以便重发，每次尝试各自 `AbortSignal.timeout(timeout)`）：
  1. `const res = await doFetch()`。
  2. 若 `res.status !== 401` 或命中 `AUTH_EXEMPT_PATHS` → 直接返回 `res`。
  3. `const refreshed = await refreshAdminSession()`。
  4. `refreshed === false` → 若 `!skipAuthRedirect` 则 `redirectToLogin()`；返回原 401 响应。
  5. `refreshed === true` → 用同一 `init` 重试一次 `const retry = await doFetch()`；若 `retry.status === 401 && !skipAuthRedirect` 则 `redirectToLogin()`；返回 `retry`。
- 说明：
  - 重试复用原 `init`：现有调用方 body 均为 JSON 字符串或 `FormData`，可安全重发；流式 body 不在支持范围。
  - `skipAuthRedirect: true` 只抑制「最终跳登录」，仍尝试刷新并重试——`admin/layout.tsx` 的 `/api/auth/me` 因此在 access 过期但 refresh 有效时静默续期并得到 200。
  - 并发多个 401 共享同一个 `refreshInFlight`，只打一次刷新，全部拿到结果后各自重试一次。
  - `redirectToLogin()` / `clearToken()` / `setToken()` / `hasAdminSession()` 行为不变（`clearToken` 仍会 fire-and-forget 调用 `/api/auth/logout` 吊销 refresh）。

## 5. 公共快照导出

`packages/database/scripts/export-public-snapshot.mjs`：

- `statements` 增加 `["DROP TABLE IF EXISTS admin_refresh_tokens", "admin_refresh_tokens"]`（用 `DROP TABLE IF EXISTS`：旧库可能还没有这张懒建表，`DELETE FROM` 会因 no such table 失败；公开快照不需要该表）。
- `checks` 增加 `["SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'admin_refresh_tokens'", "admin_refresh_tokens"]`（期望 0）。
- `packages/database/test/export-public-snapshot.test.ts`：测试源库建 `admin_refresh_tokens` 表并插入一行假 `token_hash`（加入 `SECRETS`），断言成品里该表不存在且秘密字符串不出现在成品字节中（跟随现有断言方式）。

## 6. 测试

### 6.1 `packages/database/test/refresh-tokens.test.ts`

沿用 `media-tags.test.ts` 模式：`mkdtempSync` 临时库、`TURSO_DATABASE_URL=file:...`、删除 `TURSO_SYNC_URL`、动态 `import("../src/db")` 与 `import("../src/refresh-tokens")`、afterAll 清理。用例：

- insert + find：字段往返（snake → camel）；查不到的 hash 返回 null。
- claim 原子性：第一次 `true`、第二次 `false`；已吊销 / 已过期 / 已轮换的行 claim 返回 `false`。
- `revokeRefreshFamily`：同家族全部置 `revokedAt`，其他家族不受影响。
- `revokeUserRefreshTokens`：只吊销该用户名下的行。
- `pruneExpiredRefreshTokens`：只删 `expiresAt <= now` 的行，保留未过期行。

### 6.2 新增 `packages/auth/test/refresh.test.ts`

- 测试接线：`packages/auth/package.json` 增加 `"scripts": { "test": "vitest run" }` 与 devDependency `vitest ^3.2.4`；新增 `packages/auth/vitest.config.ts`（`environment: "node"`，与 `packages/database/vitest.config.ts` 相同）；根 `package.json` 的 `test` 脚本追加 `&& pnpm --filter @zlog/auth test`。
- 环境准备同 6.1（临时 libsql 文件 + 动态 import）。用户行：设置 `ADMIN_USERNAME` 与 `ADMIN_PASSWORD_HASH`（env 值 base64 编码，见 `users.ts` 的 `decodeEnvHash`）后调用 `getUserByUsername(username)` 触发懒建表与环境 seed；同时设置 `process.env.SESSION_SECRET = "test-secret"`（vitest 下 `NODE_ENV=test`，未设置时 `getJwtSecret()` 会抛错）。
- 用例：
  - `createToken` 签出的 JWT 带 `typ: "access"` 且 `verifyToken` 通过；用 `jose` 的 `SignJWT` 以 `"test-secret"` 手签一个无 `typ` 的 `{ username, pv }` JWT（模拟旧版 7 天 token），`verifyToken` 返回 `null`。
  - `issueRefreshToken` → `rotateRefreshToken`：旧行 `rotatedAt` 被置、新令牌可用且 `expiresAt ≈ now + 7d`、`familyId` 相同。
  - 滑动续期：推进时间再轮换一次，新行 `expiresAt` 基于新 `now`。
  - 宽限内重用：轮换后 10 秒内再用旧令牌 → 返回新令牌、同家族、家族未吊销。
  - 超过宽限重用：轮换 31 秒后再用旧令牌 → 返回 `null`，家族所有行（含最新令牌）都被吊销。
  - 过期 / 已吊销 / 未知令牌 → `null`；`passwordVersion` 不匹配（插入行时写错 `passwordVersion`，确定性，不依赖同毫秒时钟）→ `null` 且家族被吊销。
  - `validateRefreshToken` 只读：有效令牌返回用户且不写 `rotatedAt`；过期 / 吊销 / 超宽限已轮换 / 未知 → `null`；宽限内已轮换 → 返回用户。
  - `revokeRefreshToken` 吊销家族、未知令牌幂等；`revokeAllRefreshTokens` 吊销该用户全部行。
  - 时间推进用 `vi.useFakeTimers()` + `vi.setSystemTime()`。

### 6.3 `apps/web/test/auth-cookie.test.ts`

更新断言：两枚 cookie 名；`ADMIN_ACCESS_MAX_AGE_SECONDS === 15 * 60`；`ADMIN_REFRESH_MAX_AGE_SECONDS === 7 * 24 * 60 * 60`；`adminCookieOptions(proto, host, maxAge)` 透传 `maxAge`，并保留 httpOnly / lax / path / secure 规则。

### 6.4 新增 `apps/web/test/api-client.test.ts`

node 环境，用 `vi.stubGlobal` 模拟 `fetch`、`localStorage` 与最小 `window`（`location.pathname` 可读、`location.href` 可写、`dispatchEvent` 可调），`vi.resetModules()` 后动态导入 `@/lib/api-client`：

- 普通 401：调用一次 `/api/auth/refresh`（POST），成功后重试原请求（同 URL、同 method、同 body）并返回重试响应。
- 并发两个 401：只发生一次刷新请求，两个原请求各重试一次。
- 刷新失败（401 或抛错）：不发生重试，`redirectToLogin`（清 localStorage 标志、写 `location.href = "/admin/login"`）。
- 重试仍 401：跳登录。
- `AUTH_EXEMPT_PATHS`（login / change-password / reset / refresh）的 401：不刷新、不跳登录。
- `skipAuthRedirect: true`：仍会刷新并重试；刷新失败时不跳登录、不清本地标志。
- 非 401 响应：不触发刷新。

### 6.5 手工端到端（自建 dev server，端口 3200，localhost）

1. 登录 → DevTools Application 看到 `blog-admin-token`（15 分钟）与 `blog-admin-refresh`（7 天），均 HttpOnly。
2. 删除 access cookie（保留 refresh），刷新或点击任意后台操作 → 网络面板出现 `POST /api/auth/refresh` 200，原请求重试成功，页面不跳登录。
3. 篡改/清空 refresh cookie 后删 access cookie → 刷新失败 → 跳 `/admin/login`。
4. 登出 → 库中该家族 `revoked_at` 非空；重放旧 refresh cookie 调刷新 → 401。
5. 改密 → 该用户全部 refresh 行被吊销；随后刷新 401 并跳登录。
6. `pnpm --filter @zlog/database test`、`pnpm --filter @zlog/auth test`、`pnpm --filter @zlog/web test`、typecheck、lint 全过；`pnpm snapshot:public`（或对临时源库）检查通过。

## 7. 安全考量

- refresh 只存哈希；日志不打印 cookie / 令牌。
- refresh cookie `SameSite=Lax` + 仅 POST 端点：跨站表单 POST 不带 Lax cookie；响应体不含令牌。
- 30 秒宽限的取舍：多标签页并发刷新时，两个标签页可能在任一响应写入前同时读到同一旧 refresh；宽限内允许重发避免误伤用户。持有旧令牌的攻击者在宽限内抢先使用可换新，但窗口短，且超过宽限后再次出现即吊销整个家族。
- 改密/重置显式吊销 + pv 比对：即使吊销写入失败，旧 refresh 也因 pv 不匹配而失效；access 同理由 pv 失效。
- 刷新端点不做限流（Non-goal）：无有效 refresh cookie 时每次只做一次哈希 + 主键查询；后续需要可复用 lockout 思路。

## 8. 迁移与部署

- 部署即生效：旧 7 天 JWT 缺 `typ` → `verifyToken` 返回 null → 已登录的管理员需重新登录一次（预期，无数据迁移）。
- `admin_refresh_tokens` 首次使用时懒创建，无需手工迁移脚本。
- 桌面端：Electron 登录后 cookie jar 自动保存两枚 cookie 并随 `Set-Cookie` 更新；刷新由 web 端 `apiFetch` 触发，桌面端无需改代码。`apps/desktop/tests/shell.spec.ts` 的 cookie 登录路径不变。

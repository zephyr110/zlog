# 媒体面板标签分类与搜索 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给后台媒体面板的图片加手动标签，支持按标签筛选、按文件名或标签搜索，媒体页与编辑器选图弹窗都可用（弹窗只筛选不打标）。

**Architecture:** `media` 表增量加 `tags TEXT NOT NULL DEFAULT '[]'` JSON 列（与 posts/projects 同构），DB 层负责规范化/精确筛选/全库聚合；`GET /api/upload` 增加 `tag` 参数并在响应里带 `images[].tags` 与全库 `tagFacets`；新增 `PATCH /api/upload?filename=` 整体替换单张图片的标签；前端 `useMediaLibrary` 增加 `tagFilter`/`tagFacets`，新增筛选 chips 组件，灯箱内做增删标签，选图弹窗补搜索/筛选/加载更多。

**Tech Stack:** Next.js 16 route handlers、libsql（Turso / desktop embedded replica）、Vitest 3（临时文件库）、React 19 + Tailwind（shadcn 风格 token：`bg-primary`/`bg-muted`）、sonner toast。

## Global Constraints

- 标签**手动添加**，只支持**单张打标**；本期不做批量打标、多选、多标签 AND/OR 组合筛选。
- 存储为 JSON 字符串数组，元素**一律小写**；最多 8 个、每个最长 24 字符（复用 `normalizeTags`）。
- `normalizeMediaTags` 顺序：先剥离 `"`、`\`、ASCII 控制字符 `U+0000–U+001F`，再转小写，再走 `normalizeTags`（trim/保序去重/8×24）。
- 筛选语义：`tag` 为**精确**匹配（`cat` 不命中 `catalog`）；`q` 为文件名**或**标签的子串匹配（大小写不敏感）。
- `tagFacets` 是**全库**聚合（不受当前筛选影响），按 `count` 降序、`tag` 升序。
- 媒体页与选图弹窗都要支持标签筛选；弹窗内**不提供**打标 UI。
- 无标签的库，界面必须与现状完全一致（chips 不渲染、空态与上传拖拽区行为不变）。
- i18n 的 zh / en 必须同时添加同一批键（`en` 以 `satisfies LocaleMessages<typeof zh>` 受类型约束）；代码注释用英文、只写 WHY。
- 数据库测试一律用临时文件 libsql（`mkdtempSync` + `TURSO_DATABASE_URL=file:...` + 删除 `TURSO_SYNC_URL`，env 设好后再动态 `import`），不得接触用户的 Turso。
- 类型检查必须走包内本地二进制：`pnpm --filter @zlog/web typecheck` / `pnpm --filter @zlog/database exec vitest ...`；禁止裸 `npx tsc`（会抓到假包假绿灯）。
- 所有提交在分支 `feat/media-tags`；commit message 用英文；不推送 main、不强推。
- 不改博客前台（文章页/公开标签）任何展示或路由。

---

## File Structure

| 文件 | 责任 |
| --- | --- |
| `packages/database/src/projects.ts` | 给内部 `parseTags` 补 `export`（媒体模块复用容错解析） |
| `packages/database/src/media.ts` | tags 列迁移、规范化、筛选/读/写/聚合 |
| `packages/database/src/index.ts` | 导出 `setMediaTags`、`countMediaTags` |
| `packages/database/test/media-tags.test.ts` | 新文件：迁移、筛选、搜索、写入规范化、聚合 |
| `apps/web/src/app/api/upload/route.ts` | GET 扩展 tag/tags/tagFacets；新增 PATCH；DELETE 回滚保留 tags |
| `apps/web/src/lib/i18n/admin.ts` | 新增媒体标签相关键（zh/en） |
| `apps/web/src/hooks/use-media-library.ts` | tagFilter/tagFacets/updateFileTags/silent 刷新 |
| `apps/web/src/components/admin/media-tag-filter-bar.tsx` | 新文件：标签筛选 chips 条 |
| `apps/web/src/components/admin/media-tag-chips.tsx` | 新文件：卡片/行上的只读标签 chips（≤2 + `+N`） |
| `apps/web/src/components/admin/media-lightbox.tsx` | `MediaFile.tags` + 灯箱标签编辑器 |
| `apps/web/src/components/admin/media-grid.tsx` | 卡片显示标签 |
| `apps/web/src/components/admin/media-list.tsx` | 列表行显示标签（<sm 隐藏） |
| `apps/web/src/components/admin/admin-block-empty.tsx` | 可选 `action` 插槽（空态「清除标签筛选」） |
| `apps/web/src/app/admin/media/page.tsx` | 接线：筛选条、空态条件、移动端筛选点、保存标签 |
| `apps/web/src/components/admin/media-picker-dialog.tsx` | 搜索/标签筛选/24 条每页 + 加载更多 |

---

### Task 1: DB — tags 列迁移与读路径（筛选/搜索/解析）

**Files:**
- Modify: `packages/database/src/projects.ts:84`（`parseTags` 加 `export`）
- Modify: `packages/database/src/media.ts`
- Test: `packages/database/test/media-tags.test.ts`（新建）

**Interfaces:**
- Consumes: `normalizeTags`、`parseTags`（来自 `./projects`，同包无环）
- Produces:
  - `MediaMeta.tags: string[]`
  - `MediaFilter.tag?: string`
  - `insertMedia(record: { filename; contentType; size; data; githubSha?; tags?: string[] })`
  - `MediaRecord.tags: string[]`（`getMediaData` 也返回标签，供 DELETE 回滚保留）
  - `listMedia` 的 SELECT 含 `tags` 并用 `parseTags` 解析
  - `filterSql` 支持 `tag` 精确匹配 / `q` 文件名或标签子串

- [ ] **Step 1: 写失败测试（新文件，完整内容）**

```ts
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"

// Real libsql file DB: exercises the schema + additive migration path.
const dir = mkdtempSync(join(tmpdir(), "zlog-media-tags-"))
process.env.TURSO_DATABASE_URL = `file:${join(dir, "test.db")}`
delete process.env.TURSO_SYNC_URL

const { requireDb } = await import("../src/db")

// Legacy schema (no tags column) with one historical row. It must exist
// BEFORE the media module's first query — its tableReady promise caches
// the migration for the life of the module.
const db = requireDb()
await db.execute(`
  CREATE TABLE media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT UNIQUE NOT NULL,
    content_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    data BLOB NOT NULL,
    github_sha TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`)
await db.execute({
  sql: "INSERT INTO media (filename, content_type, size, data) VALUES (?, ?, ?, ?)",
  args: ["legacy.jpg", "image/jpeg", 3, new Uint8Array([1, 2, 3])],
})

const media = await import("../src/media")

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

async function insert(name: string, tags?: string[]) {
  await media.insertMedia({
    filename: name,
    contentType: "image/jpeg",
    size: 3,
    data: new Uint8Array([1, 2, 3]),
    tags,
  })
}

describe("media tags: storage and reads", () => {
  it("migrates a legacy table and treats old rows as untagged", async () => {
    const rows = await media.listMedia()
    const legacy = rows.find((r) => r.name === "legacy.jpg")
    expect(legacy?.tags).toEqual([])
  })

  it("stores tags via insertMedia and parses them back lowercased", async () => {
    await insert("one.jpg", ["Cover", "hero"])
    await insert("plain.jpg")
    const rows = await media.listMedia()
    expect(rows.find((r) => r.name === "one.jpg")?.tags).toEqual(["cover", "hero"])
    expect(rows.find((r) => r.name === "plain.jpg")?.tags).toEqual([])
  })

  it("filters by exact tag, not by substring", async () => {
    await insert("cat.jpg", ["cat"])
    await insert("catalog.jpg", ["catalog"])
    const hits = await media.listMedia(undefined, 0, { tag: "cat" })
    expect(hits.map((r) => r.name)).toEqual(["cat.jpg"])
    // Case-insensitive against the stored lowercase form
    const upper = await media.listMedia(undefined, 0, { tag: "CAT" })
    expect(upper.map((r) => r.name)).toEqual(["cat.jpg"])
  })

  it("matches q against filenames or tags", async () => {
    const byTag = await media.listMedia(undefined, 0, { q: "hero" })
    expect(byTag.map((r) => r.name)).toEqual(["one.jpg"])
    const byName = await media.listMedia(undefined, 0, { q: "legacy" })
    expect(byName.map((r) => r.name)).toEqual(["legacy.jpg"])
  })

  it("counts with the same filter", async () => {
    expect(await media.countMedia()).toBe(5)
    expect(await media.countMedia({ tag: "cover" })).toBe(1)
    expect(await media.countMedia({ q: "cat" })).toBe(2)
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @zlog/database exec vitest run test/media-tags.test.ts`
Expected: FAIL — `listMedia()` 返回的行没有 `tags`（`undefined`），3 个断言失败。

- [ ] **Step 3: 导出 `parseTags`**

`packages/database/src/projects.ts` 中把

```ts
/** tags 列是 JSON 字符串；坏 JSON / 非数组 / 非字符串元素一律容错为 []。 */
function parseTags(raw: unknown): string[] {
```

改为

```ts
/** tags 列是 JSON 字符串；坏 JSON / 非数组 / 非字符串元素一律容错为 []。 */
export function parseTags(raw: unknown): string[] {
```

- [ ] **Step 4: 修改 `media.ts`（按下面逐块替换）**

文件头 imports 改为：

```ts
import { type Client } from "@libsql/client"
import { requireDb } from "./db"
import { scheduleSync } from "./sync"
import { normalizeTags, parseTags } from "./projects"
```

`SCHEMA` 的建表语句加 `tags` 列（放在 `github_sha` 之后）：

```sql
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT UNIQUE NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  github_sha TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

`ensureTable` 的迁移体改为（与 content.ts 同型的增量迁移）：

```ts
    tableReady = (async () => {
      await db.executeMultiple(SCHEMA)
      // Additive migration: CREATE TABLE IF NOT EXISTS never adds a column
      // to a table that predates tags.
      try {
        await db.execute(
          "ALTER TABLE media ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'"
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!/duplicate column/i.test(msg)) throw err
      }
    })().catch((err) => {
```

在 Records 之前加规范化函数：

```ts
// Strip quote/backslash/control chars before lowercasing: the JSON column
// is matched with LIKE '%"tag"%', so these would break the delimiter or
// introduce LIKE escapes.
const TAG_UNSAFE = /["\\\u0000-\u001f]/g

function normalizeMediaTags(tags: string[]): string[] {
  return normalizeTags(
    tags.map((tag) => tag.replace(TAG_UNSAFE, "").toLowerCase())
  )
}
```

`MediaRecord` 加字段：

```ts
export interface MediaRecord {
  filename: string
  contentType: string
  size: number
  data: Uint8Array
  githubSha: string | null
  tags: string[]
  createdAt: string
}
```

`MediaMeta` 加字段：

```ts
export interface MediaMeta {
  name: string
  contentType: string
  size: number
  createdAt: string
  githubSha: string | null
  tags: string[]
}
```

`insertMedia` 的类型与 SQL 改为：

```ts
export async function insertMedia(record: {
  filename: string
  contentType: string
  size: number
  data: Uint8Array
  githubSha?: string | null
  tags?: string[]
}): Promise<void> {
  const db = requireDb()
  await ensureTable(db)
  await db.execute({
    sql: "INSERT INTO media (filename, content_type, size, data, github_sha, tags) VALUES (?, ?, ?, ?, ?, ?)",
    args: [
      record.filename,
      record.contentType,
      record.size,
      record.data,
      record.githubSha ?? null,
      JSON.stringify(normalizeMediaTags(record.tags ?? [])),
    ],
  })

  scheduleSync()
}
```

`MediaFilter` 与 `filterSql` 改为：

```ts
export interface MediaFilter {
  from?: string
  to?: string
  q?: string
  /** Exact tag match (stored lowercase; matched case-insensitively). */
  tag?: string
}
```

```ts
/** WHERE clause + args shared by listMedia and countMedia. */
function filterSql(filter?: MediaFilter): { sql: string; args: string[] } {
  const clauses: string[] = []
  const args: string[] = []
  if (filter?.from) {
    clauses.push("created_at >= ?")
    args.push(filter.from)
  }
  if (filter?.to) {
    clauses.push("created_at <= ?")
    args.push(filter.to)
  }
  if (filter?.q) {
    const pattern = `%${escapeLike(filter.q)}%`
    clauses.push(
      "(filename LIKE ? ESCAPE '\\' COLLATE NOCASE OR tags LIKE ? ESCAPE '\\' COLLATE NOCASE)"
    )
    args.push(pattern, pattern)
  }
  if (filter?.tag) {
    // Quoted match keeps "cat" from hitting "catalog".
    clauses.push("tags LIKE ? ESCAPE '\\' COLLATE NOCASE")
    args.push(`%"${escapeLike(filter.tag)}"%`)
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", args }
}
```

`listMedia` 的两条 SELECT 加 `tags`，映射加解析：

```ts
  const result = limit
    ? await db.execute({
        sql: `SELECT filename, content_type, size, created_at, github_sha, tags FROM media ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        args: [...args, limit, offset],
      })
    : await db.execute(
        `SELECT filename, content_type, size, created_at, github_sha, tags FROM media ${where} ORDER BY created_at DESC`,
        args
      )
  return result.rows.map((row) => ({
    name: row.filename as string,
    contentType: row.content_type as string,
    size: row.size as number,
    createdAt: row.created_at as string,
    githubSha: (row.github_sha as string | null) ?? null,
    tags: parseTags(row.tags),
  }))
```

`getMediaData` 的 SELECT 加 `tags`，返回对象加解析：

```ts
  const result = await db.execute({
    sql: "SELECT filename, content_type, size, data, github_sha, tags, created_at FROM media WHERE filename = ?",
    args: [filename],
  })
  const row = result.rows[0]
  if (!row) return null
  return {
    filename: row.filename as string,
    contentType: row.content_type as string,
    size: row.size as number,
    // libsql returns BLOBs as Uint8Array at runtime; the client's Value
    // union types it more loosely, so cast through unknown.
    data: row.data as unknown as Uint8Array,
    githubSha: (row.github_sha as string | null) ?? null,
    tags: parseTags(row.tags),
    createdAt: row.created_at as string,
  }
```

- [ ] **Step 5: 跑测试确认通过**

Run: `pnpm --filter @zlog/database exec vitest run test/media-tags.test.ts`
Expected: PASS（5 passed）。

- [ ] **Step 6: 提交**

```bash
git add packages/database/src/projects.ts packages/database/src/media.ts packages/database/test/media-tags.test.ts
git commit -m "feat(db): add tag column and tag-aware media reads"
```

---

### Task 2: DB — `setMediaTags` / `countMediaTags` 与公共导出

**Files:**
- Modify: `packages/database/src/media.ts`
- Modify: `packages/database/src/index.ts:35-43`
- Test: `packages/database/test/media-tags.test.ts`（追加 describe）

**Interfaces:**
- Consumes: Task 1 的 `normalizeMediaTags`、`parseTags`、`ensureTable`
- Produces:
  - `setMediaTags(filename: string, tags: string[]): Promise<string[] | null>` — 成功返回**规范化后**的标签（供 API 原样回显），未知文件名返回 `null`。（对 spec 中「返回 boolean」的细化：API 需要回显规范化结果，避免两处重复规范化。）
  - `countMediaTags(): Promise<{ tag: string; count: number }[]>` — 全库聚合，count 降序、tag 升序
  - 二者从 `@zlog/database` 导出

- [ ] **Step 1: 追加失败测试**

在 `packages/database/test/media-tags.test.ts` 末尾追加：

```ts
describe("media tags: mutation and facets", () => {
  it("normalizes tags on setMediaTags and persists them", async () => {
    const saved = await media.setMediaTags("one.jpg", [
      "  Cover  ",
      "cover",
      'a"b',
      "c\\d",
      "tab\tx",
      "x".repeat(30),
      "t1",
      "t2",
      "t3",
      "t4",
    ])
    expect(saved).toEqual([
      "cover",
      "ab",
      "cd",
      "tabx",
      "x".repeat(24),
      "t1",
      "t2",
      "t3",
    ])
    const rows = await media.listMedia()
    expect(rows.find((r) => r.name === "one.jpg")?.tags).toEqual(saved)
  })

  it("returns null when the filename is unknown", async () => {
    expect(await media.setMediaTags("nope.jpg", ["x"])).toBeNull()
  })

  it("aggregates facet counts across the whole library", async () => {
    await insert("facet-a.jpg", ["facet-x"])
    await insert("facet-b.jpg", ["facet-x"])
    await insert("facet-c.jpg", ["facet-y"])

    const facets = await media.countMediaTags()
    const byTag = new Map(facets.map((f) => [f.tag, f.count]))
    expect(byTag.get("facet-x")).toBe(2)
    expect(byTag.get("facet-y")).toBe(1)
    // Most frequent tag sorts first…
    expect(facets[0]).toEqual({ tag: "facet-x", count: 2 })
    // …and equal counts sort by tag ascending.
    const ones = facets.filter((f) => f.count === 1).map((f) => f.tag)
    expect(ones).toEqual([...ones].sort())
  })
})
```

Run: `pnpm --filter @zlog/database exec vitest run test/media-tags.test.ts`
Expected: FAIL — `media.setMediaTags is not a function`。

- [ ] **Step 2: 实现（追加到 `media.ts` 末尾）**

```ts
/** Replace an image's tags. Returns the normalized tags, or null when the
 *  filename is unknown. scheduleSync fires only on a real write. */
export async function setMediaTags(
  filename: string,
  tags: string[]
): Promise<string[] | null> {
  const db = requireDb()
  await ensureTable(db)
  const normalized = normalizeMediaTags(tags)
  const result = await db.execute({
    sql: "UPDATE media SET tags = ? WHERE filename = ?",
    args: [JSON.stringify(normalized), filename],
  })
  if (result.rowsAffected === 0) return null
  scheduleSync()
  return normalized
}

/** Tag frequency across the whole library, independent of list filters:
 *  count desc, then tag asc. Aggregated in JS — a few thousand rows is
 *  cheaper here than a JSON1 GROUP BY, and parseTags already tolerates
 *  malformed rows. */
export async function countMediaTags(): Promise<
  { tag: string; count: number }[]
> {
  const db = requireDb()
  await ensureTable(db)
  const result = await db.execute("SELECT tags FROM media")
  const counts = new Map<string, number>()
  for (const row of result.rows) {
    for (const tag of parseTags(row.tags)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) =>
      b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0)
    )
}
```

- [ ] **Step 3: 更新包导出**

`packages/database/src/index.ts` 的媒体导出块改为：

```ts
export {
  insertMedia,
  setMediaSha,
  listMedia,
  countMedia,
  getMediaData,
  deleteMedia,
  setMediaTags,
  countMediaTags,
} from "./media"
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @zlog/database exec vitest run test/media-tags.test.ts`
Expected: PASS（8 passed）。

- [ ] **Step 5: 提交**

```bash
git add packages/database/src/media.ts packages/database/src/index.ts packages/database/test/media-tags.test.ts
git commit -m "feat(db): add setMediaTags and countMediaTags"
```

---

### Task 3: API — GET 扩展 tag / images[].tags / tagFacets

**Files:**
- Modify: `apps/web/src/app/api/upload/route.ts:1-124`

**Interfaces:**
- Consumes: `listMedia`（`MediaMeta.tags`）、`countMedia(filter.tag)`、`countMediaTags`（来自 `@zlog/database`）
- Produces: `GET /api/upload?tag=` → `{ images: [{ name, url, createdAt, tags }], total, page, pageSize, totalPages, tagFacets }`；500 分支附加 `tagFacets: []`

- [ ] **Step 1: 改 imports**

```ts
import {
  insertMedia,
  setMediaSha,
  listMedia,
  countMedia,
  countMediaTags,
  deleteMedia,
} from "@zlog/database"
```

- [ ] **Step 2: 改查询解析与响应**

把

```ts
  // Filename search: case-insensitive substring, trimmed.
  const q = params.get("q")?.trim() || undefined
  const filter = from || to || q ? { from, to, q } : undefined
```

改为：

```ts
  // Filename-or-tag search: case-insensitive substring, trimmed.
  const q = params.get("q")?.trim() || undefined
  // Tag filter: stored tags are lowercase, so normalize the argument too.
  const tag = params.get("tag")?.trim().toLowerCase() || undefined
  const filter = from || to || q || tag ? { from, to, q, tag } : undefined
```

把 try 块中的请求与响应改为：

```ts
  try {
    const [records, total, tagFacets] = await Promise.all([
      listMedia(pageSize, (page - 1) * pageSize, filter),
      countMedia(filter),
      countMediaTags(),
    ])
    return NextResponse.json({
      images: records.map((record) => ({
        name: record.name,
        // githubSha null = Turso-only（GitHub 投递不可用时的降级上传）——
        // 用 /api/media/[name] 兜底出图，而不是指向 jsdelivr 的 404。
        // name 虽经 sanitizeFilename，仍防御性编码（历史行无保证）
        url: record.githubSha
          ? cdnUrl(record.name)
          : `/api/media/${encodeURIComponent(record.name)}`,
        createdAt: record.createdAt,
        tags: record.tags,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      tagFacets,
    })
  } catch (error) {
```

500 分支的响应体加 `tagFacets: []`：

```ts
    return NextResponse.json(
      { images: [], total: 0, page, pageSize, totalPages: 1, tagFacets: [] },
      { status: 500 }
    )
```

- [ ] **Step 3: 类型检查**

Run: `pnpm --filter @zlog/web typecheck`
Expected: 0 errors。

- [ ] **Step 4: 提交**

```bash
git add apps/web/src/app/api/upload/route.ts
git commit -m "feat(api): expose media tags and facet counts on upload listings"
```

---

### Task 4: API — PATCH 打标 + DELETE 回滚保留标签

**Files:**
- Modify: `apps/web/src/app/api/upload/route.ts`（imports、DELETE 回滚块、文件末尾追加 PATCH）

**Interfaces:**
- Consumes: `setMediaTags`（Task 2）
- Produces: `PATCH /api/upload?filename=<name>`，body `{ tags: string[] }` → 200 `{ tags: string[] }` / 400 / 404 / 500

- [ ] **Step 1: imports 增加 `setMediaTags`**

```ts
import {
  insertMedia,
  setMediaSha,
  listMedia,
  countMedia,
  countMediaTags,
  setMediaTags,
  deleteMedia,
} from "@zlog/database"
```

- [ ] **Step 2: DELETE 的 GitHub 失败回滚保留 tags**

把回滚调用

```ts
      await insertMedia({
        filename: record.filename,
        contentType: record.contentType,
        size: record.size,
        data: record.data,
        githubSha: record.githubSha,
      }).catch(() => {})
```

改为：

```ts
      await insertMedia({
        filename: record.filename,
        contentType: record.contentType,
        size: record.size,
        data: record.data,
        githubSha: record.githubSha,
        // The rollback re-inserts the full row; dropping tags here would
        // silently untag an image whenever GitHub deletion fails.
        tags: record.tags,
      }).catch(() => {})
```

- [ ] **Step 3: 文件末尾追加 PATCH handler**

```ts
export async function PATCH(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const filename = request.nextUrl.searchParams.get("filename")?.trim()
  if (!filename) {
    return NextResponse.json(
      { error: "filename is required" },
      { status: 400 }
    )
  }

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return NextResponse.json(
      { error: "tags must be a string array" },
      { status: 400 }
    )
  }
  const rawTags = (raw as { tags?: unknown } | null)?.tags
  if (
    !Array.isArray(rawTags) ||
    !rawTags.every((tag): tag is string => typeof tag === "string")
  ) {
    return NextResponse.json(
      { error: "tags must be a string array" },
      { status: 400 }
    )
  }

  try {
    const tags = await setMediaTags(filename, rawTags)
    if (!tags) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }
    return NextResponse.json({ tags })
  } catch (error) {
    console.error("Update media tags error:", error)
    return NextResponse.json(
      { error: "Failed to update tags" },
      { status: 500 }
    )
  }
}
```

- [ ] **Step 4: 类型检查**

Run: `pnpm --filter @zlog/web typecheck`
Expected: 0 errors。

- [ ] **Step 5: 提交**

```bash
git add apps/web/src/app/api/upload/route.ts
git commit -m "feat(api): add PATCH endpoint for media tags"
```

---

### Task 5: i18n — 新增键（zh/en）与搜索占位文案

**Files:**
- Modify: `apps/web/src/lib/i18n/admin.ts`（zh 约 357 行、en 约 822 行）

**Interfaces:**
- Produces: `admin.mediaTags`、`admin.allTags`、`admin.addTagPlaceholder`、`admin.editTags`、`admin.removeTag`、`admin.clearTagFilter`、`admin.loadMore`、`admin.tagFilterAria`、`admin.tagSaveFailed`；`admin.searchMedia` 文案更新

- [ ] **Step 1: zh 字典**

把 zh 中的

```ts
searchMedia: "搜索文件名…",
```

替换为：

```ts
searchMedia: "搜索文件名或标签…",
mediaTags: "标签",
allTags: "全部",
addTagPlaceholder: "输入标签后回车",
editTags: "编辑标签",
removeTag: "移除标签",
clearTagFilter: "清除标签筛选",
loadMore: "加载更多",
tagFilterAria: "按标签筛选",
tagSaveFailed: "标签保存失败",
```

- [ ] **Step 2: en 字典**

把 en 中的

```ts
searchMedia: "Search by filename…",
```

替换为：

```ts
searchMedia: "Search name or tag…",
mediaTags: "Tags",
allTags: "All",
addTagPlaceholder: "Type a tag, press Enter",
editTags: "Edit tags",
removeTag: "Remove tag",
clearTagFilter: "Clear tag filter",
loadMore: "Load more",
tagFilterAria: "Filter by tag",
tagSaveFailed: "Failed to save tags",
```

- [ ] **Step 3: 类型检查 + i18n 脚本**

Run: `pnpm --filter @zlog/web typecheck && pnpm --filter @zlog/web check:i18n`
Expected: 均通过（en 缺键会直接类型报错）。

- [ ] **Step 4: 提交**

```bash
git add apps/web/src/lib/i18n/admin.ts
git commit -m "feat(i18n): add media tag strings"
```

---

### Task 6: Hook — tagFilter/tagFacets/updateFileTags/静默刷新

**Files:**
- Modify: `apps/web/src/hooks/use-media-library.ts`（整体替换为下方内容）
- Modify: `apps/web/src/components/admin/media-lightbox.tsx:10-15`（`MediaFile.tags`）

**Interfaces:**
- Consumes: `GET /api/upload` 的新响应形状（Task 3）
- Produces:
  - `export interface MediaTagFacet { tag: string; count: number }`（hook 模块导出）
  - `tagFilter: string | null`、`setTagFilter(tag: string | null)`（重置页码为 1）、`tagFacets: MediaTagFacet[]`、`updateFileTags(name: string, tags: string[])`
  - `fetchMedia(targetPage: number, options?: { silent?: boolean })` — `silent` 不显示刷新遮罩
  - `MediaFile.tags: string[]`

- [ ] **Step 1: 整体替换 `use-media-library.ts`**

```ts
"use client"

import { useCallback, useEffect, useState } from "react"
import { apiFetch } from "@/lib/api-client"
import { toUtcTimestamp } from "@/lib/date"
import type { MediaFile } from "@/components/admin/media-lightbox"
import { useStaleRequest } from "@/hooks/use-stale-request"
import { useDebouncedValue } from "@/hooks/use-debounced-value"

/** Tag frequency across the whole library — powers the filter chips. */
export interface MediaTagFacet {
  tag: string
  count: number
}

/**
 * Fetch / pagination / filter / search state for the admin media library.
 * Upload and delete stay in the page orchestrator.
 */
export function useMediaLibrary() {
  const [files, setFiles] = useState<MediaFile[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [pageSize, setPageSize] = useState(20)
  const [searchInput, setSearchInput] = useState("")
  // Debounced query — the fetch below keys on this, so typing only hits
  // the API after a pause. Page 1 is only forced when the trimmed query
  // actually changes, so a stale debounce can't override a page/pageSize/
  // date change made within the debounce window.
  const debouncedInput = useDebouncedValue(searchInput, 400)
  // Trimmed query is derived — no effect sync. When it changes, reset to
  // page 1 during render (React’s recommended “adjust state when a prop
  // changes” pattern) so a stale debounce can’t override a page jump.
  const searchQuery = debouncedInput.trim()
  const [prevSearchQuery, setPrevSearchQuery] = useState(searchQuery)
  if (searchQuery !== prevSearchQuery) {
    setPrevSearchQuery(searchQuery)
    setPage(1)
  }
  const [tagFilter, setTagFilterState] = useState<string | null>(null)
  const [tagFacets, setTagFacets] = useState<MediaTagFacet[]>([])
  // API unreachable (static deployment, server error, network) — was
  // previously swallowed silently, leaving an empty library with no
  // explanation and a dead-feeling upload button. Boolean so the fetch
  // callback doesn't depend on `t` (whose identity changes every render
  // and would refetch on each keystroke).
  const [apiError, setApiError] = useState(false)
  // Stale-response guard: rapid page changes only let the newest fetch win.
  const { begin, isCurrent } = useStaleRequest()
  // Refetch indicator (page/filter changes) — distinct from `loading`,
  // which only covers the initial skeleton. `silent` callers (tag saves)
  // skip it so the open lightbox isn't dimmed.
  const [refreshing, setRefreshing] = useState(false)

  const fetchMedia = useCallback(
    async (targetPage: number, options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false
      const seq = begin()
      if (!silent) setRefreshing(true)
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          pageSize: String(pageSize),
        })
        const from = toUtcTimestamp(dateFrom, false)
        const to = toUtcTimestamp(dateTo, true)
        if (from) params.set("from", from)
        if (to) params.set("to", to)
        if (searchQuery) params.set("q", searchQuery)
        if (tagFilter) params.set("tag", tagFilter)
        const res = await apiFetch(`/api/upload?${params}`)
        if (res.ok) {
          const data = await res.json()
          if (isCurrent(seq)) {
            setFiles(data.images || [])
            setTotal(data.total ?? 0)
            setTotalPages(data.totalPages ?? 1)
            const facets: MediaTagFacet[] = Array.isArray(data.tagFacets)
              ? data.tagFacets
              : []
            setTagFacets(facets)
            // The last image carrying the active tag was just deleted or
            // retagged — drop the filter instead of leaving a ghost
            // selection over an always-empty list.
            if (tagFilter && !facets.some((f) => f.tag === tagFilter)) {
              setTagFilterState(null)
              setPage(1)
            }
            setApiError(false)
          }
        } else if (isCurrent(seq)) {
          setApiError(true)
        }
      } catch {
        if (isCurrent(seq)) {
          setApiError(true)
        }
      } finally {
        if (isCurrent(seq)) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [dateFrom, dateTo, pageSize, searchQuery, tagFilter, begin, isCurrent]
  )

  useEffect(() => {
    fetchMedia(page) // eslint-disable-line react-hooks/set-state-in-effect
  }, [page, fetchMedia])

  // Filter/page-size changes reset to page 1 — the [page, fetchMedia]
  // effect above refetches on its own (fetchMedia's identity changes with
  // the filter values), so no manual fetch is needed here.
  function updateDateRange(range: { from: string; to: string }) {
    setDateFrom(range.from)
    setDateTo(range.to)
    setPage(1)
  }

  function clearDateFilter() {
    setDateFrom("")
    setDateTo("")
    setPage(1)
  }

  function changePageSize(next: number) {
    setPageSize(next)
    setPage(1)
  }

  function setTagFilter(tag: string | null) {
    setTagFilterState(tag)
    setPage(1)
  }

  /** Patch one row in place after a tag save so the grid/list reflects it
   *  without waiting for the refetch. */
  function updateFileTags(name: string, tags: string[]) {
    setFiles((prev) => prev.map((f) => (f.name === name ? { ...f, tags } : f)))
  }

  return {
    files,
    loading,
    refreshing,
    page,
    setPage,
    total,
    totalPages,
    dateFrom,
    dateTo,
    pageSize,
    searchInput,
    setSearchInput,
    searchQuery,
    tagFilter,
    setTagFilter,
    tagFacets,
    updateFileTags,
    apiError,
    setApiError,
    fetchMedia,
    updateDateRange,
    clearDateFilter,
    changePageSize,
  }
}
```

- [ ] **Step 2: `MediaFile` 加 `tags`**

`apps/web/src/components/admin/media-lightbox.tsx` 中把

```ts
export interface MediaFile {
  name: string
  url: string
  /** SQLite datetime("now") — UTC "YYYY-MM-DD HH:MM:SS" */
  createdAt?: string
}
```

改为：

```ts
export interface MediaFile {
  name: string
  url: string
  /** SQLite datetime("now") — UTC "YYYY-MM-DD HH:MM:SS" */
  createdAt?: string
  /** Normalized lowercase tags; the API always includes this field. */
  tags: string[]
}
```

- [ ] **Step 3: 类型检查**

Run: `pnpm --filter @zlog/web typecheck`
Expected: 0 errors（此时还没有组件消费新字段；只要没有手写缺 `tags` 的 `MediaFile` 字面量就通过。若报错，给该字面量补 `tags: []`——本仓库内不应存在）。

- [ ] **Step 4: 提交**

```bash
git add apps/web/src/hooks/use-media-library.ts apps/web/src/components/admin/media-lightbox.tsx
git commit -m "feat(web): track tag filter and facets in the media library hook"
```

---

### Task 7: 组件 — 标签筛选条与只读标签 chips

**Files:**
- Create: `apps/web/src/components/admin/media-tag-filter-bar.tsx`
- Create: `apps/web/src/components/admin/media-tag-chips.tsx`

**Interfaces:**
- Consumes: `MediaTagFacet`（`@/hooks/use-media-library`）、`useT`、`cn`
- Produces:
  - `MediaTagFilterBar({ facets, value, onChange }: { facets: MediaTagFacet[]; value: string | null; onChange: (tag: string | null) => void })` — 无 facets 且无选中值时不渲染
  - `MediaTagChips({ tags, max = 2, className }: { tags?: string[]; max?: number; className?: string })` — 无标签时不渲染，超出显示 `+N`

- [ ] **Step 1: 新建 `media-tag-filter-bar.tsx`**

```tsx
"use client"

import { useT } from "@/components/layout/trans"
import { cn } from "@/lib/utils"
import type { MediaTagFacet } from "@/hooks/use-media-library"

/**
 * Tag chips under the media toolbar: 全部 + one chip per tag with its
 * library-wide count. Clicking the selected chip clears the filter.
 * Renders nothing until the library has tags, so untagged libraries keep
 * their original layout.
 */
export function MediaTagFilterBar({
  facets,
  value,
  onChange,
}: {
  facets: MediaTagFacet[]
  value: string | null
  onChange: (tag: string | null) => void
}) {
  const { t } = useT()
  if (facets.length === 0 && !value) return null

  return (
    <div
      role="group"
      aria-label={t("admin.tagFilterAria")}
      className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]"
    >
      <button
        type="button"
        aria-pressed={!value}
        onClick={() => onChange(null)}
        className={chipClass(!value)}
      >
        {t("admin.allTags")}
      </button>
      {facets.map(({ tag, count }) => {
        const active = value === tag
        return (
          <button
            key={tag}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? null : tag)}
            className={chipClass(active)}
          >
            <span className="max-w-40 truncate">{tag}</span>
            <span className="tabular-nums opacity-60">{count}</span>
          </button>
        )
      })}
    </div>
  )
}

function chipClass(active: boolean): string {
  return cn(
    "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-3 text-xs font-medium transition-colors",
    active
      ? "bg-primary text-primary-foreground"
      : "bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground"
  )
}
```

- [ ] **Step 2: 新建 `media-tag-chips.tsx`**

```tsx
"use client"

import { cn } from "@/lib/utils"

/** Up to `max` tag chips + a “+N” overflow marker. Renders nothing when
 *  the file has no tags, so untagged cards keep their exact layout. */
export function MediaTagChips({
  tags,
  max = 2,
  className,
}: {
  tags?: string[]
  max?: number
  className?: string
}) {
  if (!tags || tags.length === 0) return null
  const shown = tags.slice(0, max)
  const hidden = tags.length - shown.length
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1", className)}>
      {shown.map((tag) => (
        <span
          key={tag}
          className="max-w-24 truncate rounded bg-muted px-1.5 py-0.5 text-[10px] leading-tight text-muted-foreground"
        >
          {tag}
        </span>
      ))}
      {hidden > 0 && (
        <span className="shrink-0 text-[10px] leading-tight text-muted-foreground">
          +{hidden}
        </span>
      )}
    </span>
  )
}
```

- [ ] **Step 3: 类型检查**

Run: `pnpm --filter @zlog/web typecheck`
Expected: 0 errors。

- [ ] **Step 4: 提交**

```bash
git add apps/web/src/components/admin/media-tag-filter-bar.tsx apps/web/src/components/admin/media-tag-chips.tsx
git commit -m "feat(web): add media tag filter bar and chip components"
```

---

### Task 8: 灯箱标签编辑器 + 媒体页接线

**Files:**
- Modify: `apps/web/src/components/admin/admin-block-empty.tsx`
- Modify: `apps/web/src/components/admin/media-lightbox.tsx`
- Modify: `apps/web/src/app/admin/media/page.tsx`

**Interfaces:**
- Consumes: Task 6 hook 字段、Task 7 `MediaTagFilterBar`
- Produces:
  - `MediaLightbox` 新增必填 prop `onUpdateTags: (file: MediaFile, tags: string[]) => Promise<boolean>`（父组件负责 toast）
  - 页面内 `handleUpdateTags`：PATCH → `updateFileTags` + `setPreviewFile` 同步 → `fetchMedia(page, { silent: true })`

- [ ] **Step 1: `AdminBlockEmpty` 增加可选 `action` 插槽**

整体替换为：

```tsx
"use client"

import { Inbox } from "lucide-react"
import { useT } from "@/components/layout/trans"
import { cn } from "@/lib/utils"

type AdminBlockEmptyProps = {
  /** Extra classes on the outer flex box (e.g. min-h for chart cards). */
  className?: string
  /** Optional control rendered under the message (e.g. clear a filter). */
  action?: React.ReactNode
}

/**
 * Compact empty placeholder for admin cards/blocks — Inbox + “暂无数据”,
 * centered both axes. Errors should use their own messaging instead.
 */
export function AdminBlockEmpty({ className, action }: AdminBlockEmptyProps) {
  const { t } = useT()
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-4 py-8 text-muted-foreground",
        className
      )}
    >
      <Inbox className="size-8 shrink-0 opacity-50" aria-hidden />
      <p className="text-sm">{t("admin.noData")}</p>
      {action}
    </div>
  )
}
```

- [ ] **Step 2: 灯箱组件 — props 接口与解构**

在 `MediaLightboxProps` 中加：

```ts
  onUpdateTags: (file: MediaFile, tags: string[]) => Promise<boolean>
```

函数签名解构加 `onUpdateTags`。

- [ ] **Step 3: 灯箱 — 标签编辑状态与保存逻辑**

在现有 `const [downloading, setDownloading] = useState(false)` 之后加：

```ts
  const [localTags, setLocalTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState("")
  const [savingTags, setSavingTags] = useState(false)
```

在现有“Reset per-image state + lock body scroll”的 effect 之后加：

```ts
  // Keep the editor in sync with the active file — after a save the
  // parent swaps in the server-normalized tags, which land here.
  useEffect(() => {
    setLocalTags(file?.tags ?? []) // eslint-disable-line react-hooks/set-state-in-effect -- sync editor with the active file
    setTagInput("")
  }, [file])
```

在 `handleDownload` 之后加：

```ts
  const saveTags = useCallback(
    async (next: string[]) => {
      if (!file || savingTags) return
      const prev = localTags
      setLocalTags(next) // optimistic
      setTagInput("")
      setSavingTags(true)
      try {
        const ok = await onUpdateTags(file, next)
        if (!ok) setLocalTags(prev)
      } finally {
        setSavingTags(false)
      }
    },
    [file, savingTags, localTags, onUpdateTags]
  )
```

- [ ] **Step 4: 灯箱 — 把底部操作条改为两行（标签编辑 + 原按钮）**

把现有的底部操作条（`{/* Bottom action bar */}` 开始的那个 `<div …>`）替换为：

```tsx
      {/* Bottom bar — tag editor above the existing actions */}
      <div
        className="absolute bottom-0 inset-x-0 flex flex-col gap-2 px-4 py-3 bg-gradient-to-t from-black/90 via-black/60 to-transparent"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-white/60">
            {t("admin.mediaTags")}
          </span>
          {localTags.map((tag) => (
            <span
              key={tag}
              className="inline-flex h-6 items-center gap-1 rounded-full bg-white/10 pl-2 pr-1 text-[11px] text-white"
            >
              <span className="max-w-40 truncate">{tag}</span>
              <button
                type="button"
                aria-label={`${t("admin.removeTag")}: ${tag}`}
                disabled={savingTags}
                onClick={() => void saveTags(localTags.filter((x) => x !== tag))}
                className="inline-flex size-4 cursor-pointer items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/20 hover:text-white disabled:opacity-40"
              >
                <X size={10} />
              </button>
            </span>
          ))}
          <input
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              // IME composition: Enter only commits the candidate.
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return
              e.preventDefault()
              const tag = tagInput.trim()
              if (!tag || savingTags) return
              void saveTags([...localTags, tag])
            }}
            disabled={savingTags}
            placeholder={t("admin.addTagPlaceholder")}
            aria-label={t("admin.editTags")}
            className="h-6 w-40 rounded-full border border-white/20 bg-white/5 px-2.5 text-[11px] text-white placeholder:text-white/40 focus:outline-none focus:border-white/40 disabled:opacity-40"
          />
          {savingTags && (
            <Loader2 size={12} className="animate-spin text-white/60" />
          )}
        </div>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => onCopyUrl(file.url)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/25 cursor-pointer"
          >
            <Copy size={13} />
            {t("admin.copyURL")}
          </button>
          <button
            type="button"
            onClick={() => onCopyMarkdown(file.url)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/25 cursor-pointer"
          >
            <FileCode size={13} />
            {t("admin.copyMD")}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/25 disabled:opacity-50 cursor-pointer"
          >
            {downloading ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            {downloading
              ? (t("admin.downloading"))
              : (t("admin.download"))}
          </button>
          <button
            type="button"
            onClick={() => onDelete(file)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-red-500/20 px-2.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/35 cursor-pointer"
          >
            <Trash2 size={13} />
            {t("admin.deleteImage")}
          </button>
        </div>
      </div>
```

同时把图片区域的 `p-4 pt-16 pb-20` 改为 `p-4 pt-16 pb-24`，给加高后的底栏留空间。

- [ ] **Step 5: 媒体页 — 解构新字段与导入**

在 `useMediaLibrary()` 解构中加：

```ts
    tagFilter,
    setTagFilter,
    tagFacets,
    updateFileTags,
```

在 imports 中加：

```ts
import { MediaTagFilterBar } from "@/components/admin/media-tag-filter-bar"
```

- [ ] **Step 6: 媒体页 — 保存标签处理器（放在 `handleDelete` 之后）**

```ts
  const handleUpdateTags = useCallback(
    async (file: MediaFile, tags: string[]): Promise<boolean> => {
      try {
        const res = await apiFetch(
          `/api/upload?filename=${encodeURIComponent(file.name)}`,
          { method: "PATCH", body: JSON.stringify({ tags }) }
        )
        if (!res.ok) {
          toast.error(t("admin.tagSaveFailed"))
          return false
        }
        const data = await res.json()
        const savedTags: string[] = Array.isArray(data.tags) ? data.tags : tags
        updateFileTags(file.name, savedTags)
        setPreviewFile((cur) =>
          cur && cur.name === file.name ? { ...cur, tags: savedTags } : cur
        )
        // Facets and filter membership may have changed; refresh quietly so
        // the open lightbox isn't dimmed by the refetch overlay.
        await fetchMedia(page, { silent: true })
        return true
      } catch {
        toast.error(t("admin.networkError"))
        return false
      }
    },
    [t, updateFileTags, fetchMedia, page]
  )
```

- [ ] **Step 7: 媒体页 — 渲染筛选条（`</HeaderActions>` 之后、apiError 注释之前）**

```tsx
      <MediaTagFilterBar
        facets={tagFacets}
        value={tagFilter}
        onChange={setTagFilter}
      />
```

- [ ] **Step 8: 媒体页 — 三处筛选条件与空态**

移动端筛选红点条件：

```tsx
                  {(searchQuery || dateFrom || dateTo || tagFilter) && (
```

空库拖拽区条件：

```tsx
      {files.length === 0 && !loading && !apiError && !searchQuery && !dateFrom && !dateTo && !tagFilter && (
```

筛选空态条件与内容：

```tsx
        searchQuery || dateFrom || dateTo || tagFilter || apiError ? (
          <div className="flex min-h-0 flex-1 flex-col rounded-xl border bg-card">
            <AdminBlockEmpty
              className="min-h-0 flex-1"
              action={
                tagFilter ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setTagFilter(null)}
                  >
                    {t("admin.clearTagFilter")}
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : null
```

- [ ] **Step 9: 媒体页 — 把处理器传给灯箱**

```tsx
      <MediaLightbox
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onCopyUrl={copyToClipboard}
        onCopyMarkdown={copyMarkdown}
        onDelete={setDeleteTarget}
        onUpdateTags={handleUpdateTags}
      />
```

- [ ] **Step 10: 类型检查 + lint**

Run: `pnpm --filter @zlog/web typecheck && pnpm --filter @zlog/web lint`
Expected: 均通过。

- [ ] **Step 11: 提交**

```bash
git add apps/web/src/components/admin/admin-block-empty.tsx apps/web/src/components/admin/media-lightbox.tsx apps/web/src/app/admin/media/page.tsx
git commit -m "feat(web): edit media tags in the lightbox and filter the media page"
```

---

### Task 9: 网格与列表显示标签

**Files:**
- Modify: `apps/web/src/components/admin/media-grid.tsx:120-123`
- Modify: `apps/web/src/components/admin/media-list.tsx:90-98`

**Interfaces:**
- Consumes: `MediaTagChips`（Task 7）、`MediaFile.tags`（Task 6）
- Produces: 卡片/行上最多 2 个 chip + `+N`；列表行 `<sm` 隐藏

- [ ] **Step 1: 网格卡**

在 imports 中加：

```ts
import { MediaTagChips } from "@/components/admin/media-tag-chips"
```

把 CardContent 中的文件名行

```tsx
            <TruncateTooltip className="block text-xs font-medium">
              {file.name}
            </TruncateTooltip>
```

替换为：

```tsx
            <TruncateTooltip className="block text-xs font-medium">
              {file.name}
            </TruncateTooltip>
            <MediaTagChips tags={file.tags} />
```

- [ ] **Step 2: 列表行**

在 imports 中加：

```ts
import { MediaTagChips } from "@/components/admin/media-tag-chips"
```

在文件名按钮之后、日期 span 之前插入：

```tsx
          <span className="hidden shrink-0 sm:block">
            <MediaTagChips tags={file.tags} />
          </span>
```

- [ ] **Step 3: 类型检查**

Run: `pnpm --filter @zlog/web typecheck`
Expected: 0 errors。

- [ ] **Step 4: 提交**

```bash
git add apps/web/src/components/admin/media-grid.tsx apps/web/src/components/admin/media-list.tsx
git commit -m "feat(web): show tag chips on media cards and rows"
```

---

### Task 10: 选图弹窗 — 搜索、标签筛选、加载更多

**Files:**
- Modify: `apps/web/src/components/admin/media-picker-dialog.tsx`

**Interfaces:**
- Consumes: `GET /api/upload` 的 `q`/`tag`/`page`/`pageSize=24`/`tagFacets`；`useDebouncedValue`、`useStaleRequest`、`MediaTagFilterBar`、`MediaTagFacet`
- Produces: 弹窗内可搜索、可按标签筛选、24 条/页、「加载更多」追加下一页；不提供打标

- [ ] **Step 1: imports 增加**

```ts
import { Input } from "@/components/ui/input"
import { useDebouncedValue } from "@/hooks/use-debounced-value"
import { useStaleRequest } from "@/hooks/use-stale-request"
import { MediaTagFilterBar } from "@/components/admin/media-tag-filter-bar"
import type { MediaTagFacet } from "@/hooks/use-media-library"
```

并把 lucide 图标 import 改为：

```ts
import { ImageIcon, Search, Upload } from "lucide-react"
```

- [ ] **Step 2: 状态块替换**

把

```ts
  const [files, setFiles] = useState<MediaFile[]>([])
  const [loading, setLoading] = useState(false)
```

替换为：

```ts
  const [files, setFiles] = useState<MediaFile[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [tagFacets, setTagFacets] = useState<MediaTagFacet[]>([])
  const [searchInput, setSearchInput] = useState("")
  const [tag, setTag] = useState<string | null>(null)
  const debouncedSearch = useDebouncedValue(searchInput, 400)
  const q = debouncedSearch.trim()
  const { begin, isCurrent } = useStaleRequest()
```

- [ ] **Step 3: 替换打开时的加载 effect**

把现有 `useEffect(() => { if (!open) return … }, [open])`（含 `load` 函数）整体替换为：

```ts
  // Fresh dialog → library tab, first page, no search/tag filters.
  useEffect(() => {
    if (!open) return
    setTab("library") // eslint-disable-line react-hooks/set-state-in-effect -- one-time reset when the dialog opens
    setPendingFile(null)
    setSearchInput("")
    setTag(null)
    setFiles([])
    setPage(1)
    setTotalPages(1)
  }, [open])

  const loadPage = useCallback(
    async (targetPage: number, append: boolean) => {
      const seq = begin()
      if (append) setLoadingMore(true)
      else setLoading(true)
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          pageSize: "24",
        })
        if (q) params.set("q", q)
        if (tag) params.set("tag", tag)
        const res = await apiFetch(`/api/upload?${params}`)
        if (!res.ok || !isCurrent(seq)) return
        const data = await res.json()
        const incoming: MediaFile[] = data.images || []
        setFiles((prev) => (append ? [...prev, ...incoming] : incoming))
        setPage(targetPage)
        setTotalPages(data.totalPages ?? 1)
        setTagFacets(Array.isArray(data.tagFacets) ? data.tagFacets : [])
      } catch {
        // silent
      } finally {
        if (isCurrent(seq)) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [q, tag, begin, isCurrent]
  )

  useEffect(() => {
    if (!open) return
    loadPage(1, false)
  }, [open, loadPage])
```

- [ ] **Step 4: 替换库面板 JSX**

把从 `{tab === "upload" ? (` 到其对应的结尾 `)}`（即上传面板 / 加载 / 空态 / 图片网格整个三元链）替换为下面内容。上传面板与空态、网格卡片的代码保持原样，只是外面套了搜索/筛选行与「加载更多」：

```tsx
        {tab === "library" && (
          <div className="flex flex-col gap-2">
            <div className="relative">
              <Search
                size={14}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
              />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t("admin.searchMedia")}
                aria-label={t("admin.searchMedia")}
                className="h-8 w-full pl-8 text-xs"
              />
            </div>
            <MediaTagFilterBar
              facets={tagFacets}
              value={tag}
              onChange={setTag}
            />
          </div>
        )}

        {tab === "upload" ? (
          <div className="space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept={UPLOAD_ACCEPT}
              onChange={handlePick}
              className="hidden"
            />

            {uploading || pendingFile ? (
              /* Pending/uploading — preview + status */
              <div className="rounded-xl border p-6 text-center">
                {pendingFile && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                    src={pendingFile.previewUrl}
                    alt=""
                    className="mx-auto mb-3 max-h-48 rounded-lg object-contain bg-muted/50"
                  />
                )}
                <p className="mx-auto max-w-full truncate text-sm font-medium">
                  {pendingFile?.name}
                </p>
                {uploading && (
                  <div className="mt-1.5 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Spinner size="sm" />
                    <span>{t("admin.uploading")}</span>
                  </div>
                )}
              </div>
            ) : (
              /* Drop zone */
              <div
                onDragEnter={handleDrag}
                onDragOver={handleDrag}
                onDragLeave={handleDrag}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  "rounded-xl border-2 border-dashed p-12 text-center transition-colors cursor-pointer",
                  dragActive
                    ? "border-primary bg-primary/5"
                    : "border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/30"
                )}
              >
                <Upload
                  size={32}
                  className="mx-auto mb-3 text-muted-foreground"
                />
                <p className="font-medium">
                  {t("admin.dragDropToUpload")}
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {t("admin.uploadHint")}
                </p>
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              JPG / PNG / GIF / WebP / SVG · {t("admin.fileTooLarge")}
            </p>
          </div>
        ) : loading && files.length === 0 ? (
          <Spinner size="md" fill className="min-h-64" />
        ) : files.length === 0 ? (
          <div className="flex min-h-64 flex-col items-center justify-center gap-3 px-6 text-center">
            <ImageIcon size={32} className="text-muted-foreground" />
            <p className="text-sm font-medium">{t("admin.noImages")}</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              {t("admin.noImagesDesc")}
            </p>
            {/* Hard navigation on purpose: leaving the editor mid-edit
                fires its beforeunload unsaved-changes guard, which a
                client-side router.push would bypass. */}
            <a
              href="/admin/media"
              onClick={() => onOpenChange(false)}
              className="mt-1 inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-sm font-medium transition-colors hover:bg-muted"
            >
              {t("admin.goToMedia")}
            </a>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {files.map((file) => (
                <Tooltip key={file.url}>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        onClick={() => {
                          onSelect(file.url)
                          onOpenChange(false)
                        }}
                        className="group relative aspect-video w-full rounded-lg border overflow-hidden bg-muted hover:border-primary/40 hover:shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={file.url}
                    alt={file.name}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    loading="lazy"
                    onError={(e) => {
                      ;(e.target as HTMLImageElement).style.display = "none"
                    }}
                  />
                  <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 pt-6 pb-1 text-left">
                    <span className="block text-[11px] text-white truncate">
                      {file.name}
                    </span>
                  </span>
                    </button>
                    }
                  />
                  <TooltipContent>{file.name}</TooltipContent>
                </Tooltip>
              ))}
            </div>
            {page < totalPages && (
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadPage(page + 1, true)}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "gap-1.5"
                  )}
                >
                  {loadingMore && <Spinner size="sm" />}
                  {t("admin.loadMore")}
                </button>
              </div>
            )}
          </div>
        )}
```

- [ ] **Step 5: 类型检查 + lint**

Run: `pnpm --filter @zlog/web typecheck && pnpm --filter @zlog/web lint`
Expected: 均通过（注意 `searchInput`/`q`/`tag` 都被使用；无未使用变量）。

- [ ] **Step 6: 提交**

```bash
git add apps/web/src/components/admin/media-picker-dialog.tsx
git commit -m "feat(web): search and filter tags in the media picker"
```

---

### Task 11: 隔离实例端到端验证 + 回归

**Files:**
- 无代码改动；若发现问题，回到对应任务修复并追加提交。

**Interfaces:**
- Consumes: 前面全部任务
- Produces: 验证记录（写入下方结论），确认不接触用户 Turso 图库

- [ ] **Step 1: 起一个完全隔离的临时实例（端口先确认空闲）**

```bash
export E2E_DIR=$(mktemp -d "${TMPDIR:-/tmp}/zlog-media-e2e.XXXXXX")
lsof -nP -iTCP:3410 -sTCP:LISTEN || true   # 必须无输出
HASH=$( (cd packages/auth && node -e "require('bcryptjs').hash('e2e-pass-123', 12).then(h => console.log(Buffer.from(h).toString('base64')))") )
TURSO_DATABASE_URL="file:$E2E_DIR/e2e.db" \
TURSO_SYNC_URL= \
ADMIN_USERNAME=admin \
ADMIN_PASSWORD_HASH="$HASH" \
SESSION_SECRET=e2e-secret \
BLOG_IMG_GITHUB_TOKEN= \
BLOG_IMG_REPO= \
pnpm --filter @zlog/web exec next dev --port 3410 &
export E2E_SERVER_PID=$!
until curl -sf http://localhost:3410/login >/dev/null; do sleep 1; done
```

预期：服务器就绪；`BLOG_IMG_GITHUB_TOKEN` 置空 → 上传走 Turso-only 降级（不推送任何 GitHub 仓库）。

- [ ] **Step 2: 造 3 张测试图并登录（API 层）**

```bash
node -e "const fs=require('fs');const p=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');for(const n of ['one','two','three'])fs.writeFileSync(process.env.E2E_DIR+'/e2e-'+n+'.png',p)"
JAR="$E2E_DIR/cookies.txt"
curl -s -c "$JAR" -X POST http://localhost:3410/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"admin","password":"e2e-pass-123"}'
```

预期：`{"user":{"username":"admin"}}`。

- [ ] **Step 3: 上传 3 张 + 打标 + 验证筛选与搜索（API 层）**

```bash
for n in one two three; do
  curl -s -b "$JAR" -F "file=@$E2E_DIR/e2e-$n.png;type=image/png" http://localhost:3410/api/upload >/dev/null
done
curl -s -b "$JAR" http://localhost:3410/api/upload | python3 -m json.tool
# 预期：3 张图、每张 tags 为 []、tagFacets 为 []

curl -s -b "$JAR" -X PATCH "http://localhost:3410/api/upload?filename=e2e-one.png" \
  -H 'content-type: application/json' -d '{"tags":["Cover","hero"]}'
# 预期：{"tags":["cover","hero"]}

curl -s -b "$JAR" "http://localhost:3410/api/upload?tag=cover" | python3 -m json.tool
# 预期：total=1，images[0].name == "e2e-one.png"

curl -s -b "$JAR" "http://localhost:3410/api/upload?q=hero" | python3 -m json.tool
# 预期：total=1（标签子串命中）

curl -s -o /dev/null -w '%{http_code}\n' -b "$JAR" -X PATCH \
  "http://localhost:3410/api/upload?filename=nope.png" \
  -H 'content-type: application/json' -d '{"tags":["x"]}'
# 预期：404
curl -s -o /dev/null -w '%{http_code}\n' -b "$JAR" -X PATCH \
  "http://localhost:3410/api/upload?filename=e2e-one.png" \
  -H 'content-type: application/json' -d '{"tags":"x"}'
# 预期：400
```

- [ ] **Step 4: UI 验证（Playwright MCP，`http://localhost:3410`）**

1. 登录（admin / e2e-pass-123）→ 打开 `/admin/media`。
2. 预期：工具栏下方出现 chips「全部 cover 2 hero 1」样式（`cover` 计数为 1，`hero` 为 1；全部为实心选中态）。
3. 点击 `cover` → 列表只剩 `e2e-one.png`，chip 变实心；再点一次 → 恢复全部。
4. 搜索框输入 `hero` → 仅 `e2e-one.png`；输入 `e2e` → 三张。
5. 点开 `e2e-one.png` 灯箱 → 底部有「标签」行；输入 `showcase` 回车 → chip 出现；点 chip 上的 × 移除 `hero` → chip 消失；关闭灯箱，网格卡上标签随之变化。
6. 删除 `e2e-one.png`（唯一的 `cover` 图）时先选中 `cover` 筛选 → 删除后预期：列表回到未筛选（筛选条自动清空）而不是空列表 + 幽灵 chip。
7. 打开任一文章的编辑器 → 插入图片 → 弹窗内：搜索框存在、chips 可点、默认加载 24 条。
8. 用 API 循环再上传 22 张（`filename=bulk-01.png` 起）使库存 > 24 条 → 重开弹窗 → 预期底部出现「加载更多」，点击后追加下一页且按钮在末页消失。

- [ ] **Step 5: 回归 + 清理**

```bash
pnpm --filter @zlog/database test
pnpm --filter @zlog/web typecheck
pnpm --filter @zlog/web test
kill "$E2E_SERVER_PID"
rm -rf "$E2E_DIR"
```

预期：全部通过；临时目录删除，用户 Turso 未被读写（只用了 `file:` 库）。

- [ ] **Step 6: 提交（如有修复）**

无修复则跳过；有修复则按改动范围写英文 commit message。

---

## Self-Review

- **Spec 覆盖**：JSON 列迁移（Task 1）、规范化规则（Task 1/2）、`MediaFilter.tag` 精确筛选 + `q` 双字段（Task 1）、`insertMedia.tags`（Task 1）、`setMediaTags`/`countMediaTags`（Task 2）、GET 扩展 + `tagFacets` + 500 形状（Task 3）、PATCH 校验 400/404/200（Task 4）、i18n 键与 searchMedia 文案（Task 5）、hook 状态/自动清幽灵筛选/局部更新（Task 6）、筛选条与只读 chips（Task 7）、灯箱乐观保存 + 回滚 + 静默刷新 + 空态清除操作 + 移动端红点（Task 8）、网格/列表展示（Task 9）、选图弹窗搜索/筛选/加载更多/24 条（Task 10）、隔离实例端到端（Task 11）。
- **补充点**：`setMediaTags` 返回规范化数组（而非 spec 的 boolean）以支撑 PATCH 回显；DELETE 回滚保留 tags；新增 `admin.tagSaveFailed` 键；`AdminBlockEmpty` 增加可选 `action` 插槽。
- **类型一致性**：`MediaTagFacet` 唯一定义在 hook；`MediaFile.tags: string[]` 全程一致；`fetchMedia(targetPage, { silent })` 的可选参数不破坏既有调用；`MediaRecord.tags` 供 DELETE 回滚。

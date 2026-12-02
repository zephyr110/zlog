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

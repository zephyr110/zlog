// Postgres 集成 smoke：只在 ZLOG_TEST_PG_URL 指向一个空库时运行
// （本地开发用 `ZLOG_TEST_PG_URL=postgres://... pnpm --filter @zlog/database test`）。
// 覆盖每个模块 SQL 的 PG 路径：DDL 翻译、ON CONFLICT、RETURNING、
// ILIKE、命名参数、bytea、SUM(bigint) 解析、batch 事务。
import { afterAll, describe, expect, it } from "vitest"
import { type Post } from "@zlog/core"

const pgUrl = process.env.ZLOG_TEST_PG_URL?.trim()
const run = Boolean(pgUrl)

if (pgUrl) {
  process.env.DATABASE_URL = pgUrl
  delete process.env.ZLOG_DATABASE_URL
  delete process.env.POSTGRES_URL
  delete process.env.SQLITE_DATABASE_URL
}
process.env.ADMIN_USERNAME = "pgadmin"
process.env.ADMIN_PASSWORD_HASH = Buffer.from("hash-from-env").toString("base64")

const db = await import("../src/db")
const content = await import("../src/content")
const revisions = await import("../src/revisions")
const users = await import("../src/users")
const lockout = await import("../src/lockout")
const comments = await import("../src/comments")
const media = await import("../src/media")
const analytics = await import("../src/analytics")
const projects = await import("../src/projects")
const siteSettings = await import("../src/site-settings")
const refreshTokens = await import("../src/refresh-tokens")

function mkPost(slug: string, overrides: Partial<Post> = {}): Post {
  return {
    slug,
    title: slug,
    date: "2026-01-01",
    tags: [],
    description: "",
    draft: false,
    visible: true,
    pinnedAt: null,
    publishAt: null,
    content: "body",
    wordCount: 1,
    readingTime: 1,
    ...overrides,
  }
}

/** Neon 跨洋往返约 240ms，一个用例十几条查询，5s 默认超时不够。 */
const itPg = (name: string, fn: () => Promise<void>) => it(name, fn, 60_000)

describe.skipIf(!run)("Postgres 集成", () => {
  afterAll(async () => {
    await db.closeDb()
  })

  describe("content + revisions", () => {
    itPg("savePost / 发布可见性 / 搜索 ILIKE", async () => {
      expect(db.getDb()?.dialect).toBe("pg")
      const future = new Date(Date.now() + 86_400_000)
        .toISOString()
        .slice(0, 19)
        .replace("T", " ")
      await content.savePost(
        mkPost("alpha", {
          title: "Alpha Post",
          date: "2026-01-05",
          tags: ["Neon", "PG"],
          description: "desc",
          content: "hello postgres world",
        })
      )
      await content.savePost(
        mkPost("future", { date: "2026-01-03", publishAt: future })
      )
      await content.savePost(
        mkPost("draft", { date: "2026-01-02", draft: true })
      )

      const published = await content.getPublishedPosts()
      expect(published.map((p) => p.slug)).toEqual(["alpha"])
      expect(await content.getPublishedCount()).toBe(1)
      expect(await content.getPostBySlug("future")).toBeNull()
      expect((await content.getPostBySlug("future", true))?.slug).toBe("future")

      // 小写 content 用大写词搜 — 验证 ILIKE 等价于 SQLite 的 LIKE。
      const hits = await content.searchPublishedPosts(["POSTGRES"])
      expect(hits.map((p) => p.slug)).toEqual(["alpha"])
      expect(await content.searchPublishedPosts(["zzz"])).toEqual([])

      const latest = await content.getHomepageLatestPosts(5)
      expect(latest[0].slug).toBe("alpha")
      expect(await content.getAllTags()).toEqual(["neon", "pg"])
      expect(await content.listPostTitles()).toHaveLength(3)
    })

    itPg("savePost 覆盖生成历史；改名迁移历史；pinned/visible", async () => {
      const alpha = await content.getPostBySlug("alpha", true)
      expect(alpha).not.toBeNull()
      await content.savePost(
        mkPost("alpha", {
          title: "Alpha Post",
          date: "2026-01-05",
          tags: ["Neon", "PG"],
          description: "desc",
          content: "hello postgres world",
        })
      )
      // 内容未变 → 不产生快照
      expect(await revisions.listPostRevisions("alpha")).toHaveLength(0)

      await content.savePost({
        ...alpha!,
        content: "hello postgres world v2",
        wordCount: 4,
      })
      const list = await revisions.listPostRevisions("alpha")
      expect(list).toHaveLength(1)
      const rev = await revisions.getPostRevision(list[0].id)
      expect(rev?.content).toBe("hello postgres world")

      // 改名：旧行删除、历史迁到新 slug
      const current = await content.getPostBySlug("alpha", true)
      await content.savePost(
        { ...current!, slug: "alpha-renamed", title: "Alpha Renamed" },
        "alpha"
      )
      expect(await content.getPostBySlug("alpha", true)).toBeNull()
      const moved = await content.getPostBySlug("alpha-renamed", true)
      expect(moved?.title).toBe("Alpha Renamed")
      expect(await revisions.listPostRevisions("alpha")).toHaveLength(0)
      // 改名同时改了标题 → 又存了一份改名前的快照，加上迁移来的共 2 条
      const renamedRevs = await revisions.listPostRevisions("alpha-renamed")
      expect(renamedRevs).toHaveLength(2)
      expect(
        (await revisions.getPostRevision(renamedRevs[0].id))?.content
      ).toBe("hello postgres world v2")

      const pinned = await content.setPostPinned("alpha-renamed", true)
      expect(pinned?.pinnedAt).not.toBeNull()
      const pinnedAgain = await content.setPostPinned("alpha-renamed", true)
      expect(pinnedAgain?.pinnedAt).toBe(pinned?.pinnedAt)

      expect(await content.setPostVisible("alpha-renamed", false)).not.toBeNull()
      expect(await content.getPublishedCount()).toBe(0)
      expect(await content.setPostVisible("alpha-renamed", true)).not.toBeNull()
      expect(await content.getPublishedCount()).toBe(1)
      // 已经是该状态 → 原样返回且不报错
      expect(await content.setPostVisible("alpha-renamed", true)).not.toBeNull()
    })

    itPg("movePost / deletePost 级联删历史", async () => {
      const scheduled = await content.getPostBySlug("future", true)
      expect(scheduled?.publishAt).not.toBeNull()
      await content.movePost("future", false)
      const published = await content.getPostBySlug("future")
      expect(published?.publishAt).toBeNull()
      expect(await content.getPublishedCount()).toBe(2)

      expect(await content.deletePost("alpha-renamed")).toBe(true)
      expect(await content.getPostBySlug("alpha-renamed", true)).toBeNull()
      expect(await revisions.listPostRevisions("alpha-renamed")).toHaveLength(0)
      expect(await content.deletePost("missing")).toBe(false)
    })
  })

  describe("users", () => {
    itPg("env seed / recovery / setUserPassword", async () => {
      const seeded = await users.getUserByUsername("pgadmin")
      expect(seeded?.passwordHash).toBe("hash-from-env")
      expect(seeded?.recoveryHash).toBeNull()

      expect(await users.setUserRecoveryHash("pgadmin", "rec-hash")).toBe(true)
      expect((await users.getUserByUsername("pgadmin"))?.recoveryHash).toBe(
        "rec-hash"
      )

      const before = seeded!.passwordVersion
      expect(await users.setUserPassword("pgadmin", "new-hash")).toBe(true)
      const after = await users.getUserByUsername("pgadmin")
      expect(after?.passwordHash).toBe("new-hash")
      expect(after?.passwordVersion).not.toBe("")
      expect(after?.passwordVersion >= before).toBe(true)
      expect(await users.setUserPassword("ghost", "x")).toBe(false)
      expect(await users.getUserByUsername("ghost")).toBeNull()
    })
  })

  describe("lockout", () => {
    itPg("窗口计数 / 锁定 / 过期重置", async () => {
      await lockout.clearLoginFailures()
      const t0 = Date.parse("2026-12-22T00:00:00.000Z")
      const MIN = 60_000

      for (let i = 0; i < 4; i++) {
        await lockout.recordLoginFailure(t0 + i * 1000)
      }
      let state = await lockout.getLockoutState()
      expect(state?.failCount).toBe(4)
      expect(state?.lockedUntil).toBeNull()

      const t5 = t0 + 5_000
      await lockout.recordLoginFailure(t5)
      state = await lockout.getLockoutState()
      expect(state?.failCount).toBe(5)
      expect(state?.firstFailedAt).toBe(new Date(t0).toISOString())
      expect(state?.lockedUntil).toBe(new Date(t5 + 15 * MIN).toISOString())

      // 锁定期内的失败不计数也不延长锁定
      await lockout.recordLoginFailure(t5 + 1000)
      expect(await lockout.getLockoutState()).toEqual(state)

      // 锁定过期 + 窗口已花掉 → 重新从 1 计
      const tLater = t5 + 16 * MIN
      await lockout.recordLoginFailure(tLater)
      state = await lockout.getLockoutState()
      expect(state?.failCount).toBe(1)
      expect(state?.lockedUntil).toBeNull()
      expect(state?.firstFailedAt).toBe(new Date(tLater).toISOString())

      // 窗口内第 2 次
      await lockout.recordLoginFailure(tLater + 1000)
      expect((await lockout.getLockoutState())?.failCount).toBe(2)

      await lockout.clearLoginFailures()
      state = await lockout.getLockoutState()
      expect(state).toEqual({
        failCount: 0,
        firstFailedAt: null,
        lockedUntil: null,
      })
    })
  })

  describe("comments", () => {
    itPg("评论/回复/后台列表/已读/删除/限流", async () => {
      const root = await comments.createComment({
        postSlug: "future",
        authorName: "Alice",
        authorEmail: "a@example.com",
        content: "hello",
        ipHash: "iphash-a",
        parentId: null,
      })
      expect(root.id).toBeGreaterThan(0)
      expect(root.parentId).toBeNull()
      expect(root.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

      const reply = await comments.createReply({
        postSlug: "future",
        authorName: "Bob",
        authorEmail: "",
        content: "reply",
        ipHash: "iphash-b",
        parentId: root.id,
      })
      expect(reply?.parentId).toBe(root.id)

      // 回复不能挂在回复上；跨文章也不行
      expect(
        await comments.createReply({
          postSlug: "future",
          authorName: "C",
          authorEmail: "",
          content: "x",
          ipHash: "h",
          parentId: reply!.id,
        })
      ).toBeNull()
      expect(
        await comments.createReply({
          postSlug: "other-post",
          authorName: "C",
          authorEmail: "",
          content: "x",
          ipHash: "h",
          parentId: root.id,
        })
      ).toBeNull()

      const thread = await comments.getCommentsByPost("future")
      expect(thread.map((c) => c.authorName)).toEqual(["Alice", "Bob"])
      expect(await comments.getReplyTarget(root.id)).toEqual({
        postSlug: "future",
        parentId: null,
      })
      expect(await comments.getReplyTarget(99999)).toBeNull()
      expect(
        (await comments.getRepliesToComments([root.id])).map((c) => c.id)
      ).toEqual([reply!.id])
      expect(await comments.getRepliesToComments([])).toEqual([])

      const page = await comments.listAdminComments({ page: 1, pageSize: 10 })
      expect(page.total).toBe(2)
      expect(page.unreadCount).toBe(2)
      const replyRow = page.items.find((c) => c.id === reply!.id)
      expect(replyRow?.parentName).toBe("Alice")

      expect(await comments.countUnreadComments()).toBe(2)
      expect(await comments.markCommentRead(root.id)).toBe(true)
      expect(await comments.countUnreadComments()).toBe(1)
      expect(await comments.markCommentRead(99999)).toBe(false)

      // 限流：window_start 是毫秒时间戳（BIGINT）
      const scope = comments.ipRateScope("iphash-x")
      expect(await comments.consumeRateLimit(scope, 900_000, 2)).toBe(true)
      expect(await comments.consumeRateLimit(scope, 900_000, 2)).toBe(true)
      expect(await comments.consumeRateLimit(scope, 900_000, 2)).toBe(false)

      // 删根评论连同回复一起删
      expect(await comments.deleteComment(root.id)).toEqual({
        removed: 2,
        removedUnread: 1,
      })
      expect(await comments.getCommentsByPost("future")).toEqual([])
      expect(await comments.countUnreadComments()).toBe(0)
    })
  })

  describe("media", () => {
    itPg("bytea 往返 / ILIKE 过滤 / 标签", async () => {
      const bytes = new Uint8Array([1, 2, 3, 250])
      await media.insertMedia({
        filename: "pic.png",
        contentType: "image/png",
        size: bytes.length,
        data: bytes,
        githubSha: "sha1",
        tags: ["Cat", "Photo"],
      })

      const full = await media.getMediaData("pic.png")
      expect(full).not.toBeNull()
      expect(Array.from(full!.data)).toEqual([1, 2, 3, 250])
      expect(full!.githubSha).toBe("sha1")
      expect(full!.tags).toEqual(["cat", "photo"])

      expect(await media.listMedia(10, 0, { q: "PIC" })).toHaveLength(1)
      expect(await media.listMedia(10, 0, { q: "CAT" })).toHaveLength(1)
      expect(await media.listMedia(10, 0, { q: "nope" })).toHaveLength(0)
      expect(await media.listMedia(10, 0, { tag: "cat" })).toHaveLength(1)
      expect(await media.listMedia(10, 0, { tag: "ca" })).toHaveLength(0)
      expect(
        await media.listMedia(10, 0, {
          from: "2000-01-01 00:00:00",
          to: "2999-01-01 00:00:00",
        })
      ).toHaveLength(1)
      expect(
        await media.listMedia(10, 0, { to: "2000-01-01 00:00:00" })
      ).toHaveLength(0)
      expect(await media.countMedia()).toBe(1)
      expect(await media.countMedia({ q: "cat" })).toBe(1)
      expect(await media.countMediaTags()).toEqual([
        { tag: "cat", count: 1 },
        { tag: "photo", count: 1 },
      ])

      expect(await media.setMediaTags("pic.png", ["Cat", "New"])).toEqual([
        "cat",
        "new",
      ])
      expect(await media.setMediaTags("missing.png", [])).toBeNull()
      await media.setMediaSha("pic.png", "sha2")
      expect((await media.getMediaData("pic.png"))?.githubSha).toBe("sha2")

      const deleted = await media.deleteMedia("pic.png")
      expect(deleted?.filename).toBe("pic.png")
      expect(await media.getMediaData("pic.png")).toBeNull()
      expect(await media.deleteMedia("pic.png")).toBeNull()
    })
  })

  describe("analytics", () => {
    itPg("upsert 幂等 / SUM 返回 number / 区间聚合", async () => {
      await analytics.upsertMonthlyAnalytics("ga", "2026-11", [
        {
          dimension: "pages",
          rows: [
            { itemKey: "/a", users: 10, views: 100 },
            { itemKey: "/b", users: 3, views: 30 },
          ],
        },
        { dimension: "countries", rows: [{ itemKey: "CN", users: 8, views: 80 }] },
      ])
      await analytics.upsertMonthlyAnalytics("ga", "2026-11", [
        {
          dimension: "pages",
          rows: [
            { itemKey: "/a", users: 5, views: 50 },
            { itemKey: "/c", users: 1, views: 10 },
          ],
        },
      ])
      await analytics.upsertMonthlyAnalytics("ga", "2026-12", [
        { dimension: "pages", rows: [{ itemKey: "/a", users: 7, views: 70 }] },
      ])
      await analytics.upsertMonthlyAnalytics("vercel", "2026-10", [
        { dimension: "paths", rows: [{ itemKey: "/", users: 2, views: 20 }] },
      ])

      expect(await analytics.listArchivedMonths("ga")).toEqual([
        "2026-11",
        "2026-12",
      ])
      expect(await analytics.listArchivedMonths("vercel")).toEqual(["2026-10"])
      expect(await analytics.earliestArchivedMonth("ga")).toBe("2026-11")
      expect(await analytics.earliestArchivedMonth("none")).toBeNull()

      const rows = await analytics.monthlyDimensionRows(
        "ga",
        "pages",
        "2026-11",
        "2026-11"
      )
      expect(rows.map((r) => r.itemKey)).toEqual(["/a", "/b", "/c"])
      expect(typeof rows[0].views).toBe("number")
      expect(rows[0].views).toBe(50)
      expect(rows[1].views).toBe(30)
      expect(rows[2].views).toBe(10)

      const agg = await analytics.aggregateMonthlyAnalytics(
        "ga",
        "2026-11",
        "2026-12"
      )
      const pages = agg.get("pages")!
      expect(pages.map((r) => r.itemKey)).toEqual(["/a", "/b", "/c"])
      expect(pages[0]).toEqual({ itemKey: "/a", users: 12, views: 120 })
      expect(typeof pages[0].users).toBe("number")
      expect(agg.get("countries")).toEqual([
        { itemKey: "CN", users: 8, views: 80 },
      ])
    })
  })

  describe("projects", () => {
    itPg("CRUD / 排序 / batch 事务", async () => {
      expect(await projects.listProjects()).toEqual([])
      const p1 = await projects.createProject({
        title: "P1",
        description: "",
        repoUrl: "",
        demoUrl: "",
        cover: "",
        tags: [],
        visible: true,
      })
      const p2 = await projects.createProject({
        title: "P2",
        description: "",
        repoUrl: "",
        demoUrl: "",
        cover: "",
        tags: [],
        visible: true,
      })
      expect(p2.sortOrder).toBe(p1.sortOrder - 1)
      expect((await projects.listProjects()).map((p) => p.title)).toEqual([
        "P2",
        "P1",
      ])
      expect(
        (await projects.listVisibleProjects()).map((p) => p.title)
      ).toEqual(["P2", "P1"])

      const updated = await projects.updateProject(p1.id, {
        title: "P1b",
        tags: ["x", "x", "y"],
        visible: false,
      })
      expect(updated?.title).toBe("P1b")
      expect(updated?.tags).toEqual(["x", "y"])
      expect(updated?.visible).toBe(false)
      expect(updated?.updatedAt).not.toBe("")
      // 空 patch 原样返回
      expect((await projects.updateProject(p1.id, {}))?.title).toBe("P1b")
      expect(await projects.updateProject(99999, { title: "nope" })).toBeNull()

      expect((await projects.listVisibleProjects()).map((p) => p.title)).toEqual(
        ["P2"]
      )

      // 上移：与 P2 交换后整表 sort_order 规范化为 0..n-1
      expect(await projects.moveProject(p1.id, "up")).toBe(true)
      expect((await projects.listProjects()).map((p) => p.title)).toEqual([
        "P1b",
        "P2",
      ])
      expect(await projects.moveProject(p1.id, "up")).toBe(false)
      expect(await projects.moveProject(99999, "down")).toBe(false)

      expect(await projects.deleteProject(p2.id)).toBe(true)
      expect(await projects.deleteProject(p2.id)).toBe(false)
      expect(await projects.listProjects()).toHaveLength(1)
    })
  })

  describe("site-settings", () => {
    itPg("首次为 null；局部 upsert 保留其它列", async () => {
      expect(await siteSettings.getSiteSettings()).toBeNull()
      const first = await siteSettings.upsertSiteSettings({
        name: "Zlog",
        title: "Title",
        navCategories: [
          {
            key: "tech",
            labelZh: "技术",
            labelEn: "Tech",
            descZh: "d",
            descEn: "d",
            icon: "cpu",
          },
        ],
      })
      expect(first.name).toBe("Zlog")
      expect(first.title).toBe("Title")
      expect(first.themeColor).toBe("default")
      expect(first.gitWrappedUsername).toBe("zephyr110")
      expect(first.commentEnabled).toBe(true)
      expect(first.projectsEnabled).toBe(false)
      expect(first.navCategories).toHaveLength(1)

      const second = await siteSettings.upsertSiteSettings({
        themeColor: "blue",
        aboutContent: "关于",
      })
      expect(second.themeColor).toBe("blue")
      expect(second.aboutContent).toBe("关于")
      expect(second.name).toBe("Zlog")
      expect(second.navCategories).toHaveLength(1)

      const cleared = await siteSettings.upsertSiteSettings({
        navCategories: null,
      })
      expect(cleared.navCategories).toBeNull()
      expect(cleared.themeColor).toBe("blue")
    })
  })

  describe("refresh-tokens", () => {
    itPg("插入 / 原子认领 / 吊销 / 清理", async () => {
      const t0 = "2026-12-22T00:00:00.000Z"
      const t1 = "2026-12-23T00:00:00.000Z"
      const t2 = "2026-12-24T00:00:00.000Z"
      const a = await refreshTokens.insertRefreshToken({
        familyId: "fam-1",
        username: "pgadmin",
        passwordVersion: "v1",
        tokenHash: "hash-a",
        createdAt: t0,
        expiresAt: t1,
      })
      const b = await refreshTokens.insertRefreshToken({
        familyId: "fam-1",
        username: "pgadmin",
        passwordVersion: "v1",
        tokenHash: "hash-b",
        createdAt: t0,
        expiresAt: t1,
      })
      const c = await refreshTokens.insertRefreshToken({
        familyId: "fam-2",
        username: "other",
        passwordVersion: "v1",
        tokenHash: "hash-c",
        createdAt: t0,
        expiresAt: t1,
      })
      const expired = await refreshTokens.insertRefreshToken({
        familyId: "fam-3",
        username: "other",
        passwordVersion: "v1",
        tokenHash: "hash-expired",
        createdAt: t0,
        expiresAt: t0,
      })

      const found = await refreshTokens.findRefreshTokenByHash("hash-a")
      expect(found?.id).toBe(a.id)
      expect(found?.rotatedAt).toBeNull()
      expect(await refreshTokens.findRefreshTokenByHash("nope")).toBeNull()

      expect(await refreshTokens.claimRefreshToken(a.id, t0)).toBe(true)
      expect(await refreshTokens.claimRefreshToken(a.id, t0)).toBe(false)
      expect(await refreshTokens.claimRefreshToken(expired.id, t1)).toBe(false)

      await refreshTokens.revokeRefreshFamily("fam-1", t0)
      expect(
        (await refreshTokens.findRefreshTokenByHash("hash-b"))?.revokedAt
      ).toBe(t0)
      expect(await refreshTokens.claimRefreshToken(b.id, t0)).toBe(false)
      expect(
        (await refreshTokens.findRefreshTokenByHash("hash-c"))?.revokedAt
      ).toBeNull()

      await refreshTokens.revokeUserRefreshTokens("other", t0)
      expect(
        (await refreshTokens.findRefreshTokenByHash("hash-c"))?.revokedAt
      ).toBe(t0)

      await refreshTokens.pruneExpiredRefreshTokens(t0)
      expect(await refreshTokens.findRefreshTokenByHash("hash-expired")).toBeNull()
      expect(await refreshTokens.findRefreshTokenByHash("hash-c")).not.toBeNull()

      // 留个未来时间点给后续清理
      await refreshTokens.pruneExpiredRefreshTokens(t2)
      expect(await refreshTokens.findRefreshTokenByHash("hash-c")).toBeNull()
    })
  })
})

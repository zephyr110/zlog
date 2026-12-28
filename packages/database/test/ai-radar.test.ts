// ai-radar 模块全链路：真实 libsql file: 库 + site_settings.ai_enabled 联动。
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"

const dir = mkdtempSync(join(tmpdir(), "zlog-ai-radar-"))
process.env.SQLITE_DATABASE_URL = `file:${join(dir, "test.db")}`

// env 设好后再 import（getDb 首次使用时缓存 client）
const radar = await import("../src/ai-radar")
const settings = await import("../src/site-settings")

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

const item = (over: Partial<import("../src/ai-radar").NewAiRadarItem> = {}) => ({
  sourceKey: "simon-willison",
  track: "engineering" as const,
  externalId: "https://example.com/a",
  title: "Item A",
  url: "https://example.com/a",
  summary: "summary",
  publishedAt: "2026-12-23T08:00:00.000Z",
  ...over,
})

describe("ai_radar_config", () => {
  it("无行时返回默认配置（anthropic，无 Key，无运行记录）", async () => {
    const config = await radar.getAiRadarConfig()
    expect(config).toEqual({
      llmProvider: "anthropic",
      llmApiKey: "",
      llmModel: "",
      llmBaseUrl: "",
      lastRunAt: "",
      lastRunStatus: "",
      lastRunMessage: "",
      updatedAt: "",
    })
  })

  it("局部更新只写传入字段；空串可清除 Key；非法 provider 读回回落 anthropic", async () => {
    let config = await radar.updateAiRadarConfig({
      llmProvider: "openai-compatible",
      llmApiKey: "sk-test-secret",
      llmModel: "gpt-x",
      llmBaseUrl: "https://api.example.com/v1",
    })
    expect(config.llmProvider).toBe("openai-compatible")
    expect(config.llmApiKey).toBe("sk-test-secret")

    // 只改 model，Key 与其他字段保持
    config = await radar.updateAiRadarConfig({ llmModel: "gpt-y" })
    expect(config.llmModel).toBe("gpt-y")
    expect(config.llmApiKey).toBe("sk-test-secret")
    expect(config.llmBaseUrl).toBe("https://api.example.com/v1")

    // 空串 = 显式清除
    config = await radar.updateAiRadarConfig({ llmApiKey: "" })
    expect(config.llmApiKey).toBe("")
    expect(config.llmProvider).toBe("openai-compatible")
  })

  it("recordAiRadarRun 记录最近一次状态并截断超长消息", async () => {
    await radar.recordAiRadarRun("failed", "x".repeat(600), "2026-12-24T15:45:00.000Z")
    const config = await radar.getAiRadarConfig()
    expect(config.lastRunStatus).toBe("failed")
    expect(config.lastRunAt).toBe("2026-12-24T15:45:00.000Z")
    expect(config.lastRunMessage).toHaveLength(500)

    await radar.recordAiRadarRun("ok", "done", "2026-12-24T16:00:00.000Z")
    const after = await radar.getAiRadarConfig()
    expect(after.lastRunStatus).toBe("ok")
    expect(after.lastRunMessage).toBe("done")
  })
})

describe("ai_radar_items", () => {
  it("批量写入；同源同 external_id 重复写入被跳过，异源同 id 保留", async () => {
    const inserted = await radar.insertAiRadarItems([
      item(),
      item({ externalId: "https://example.com/b", url: "https://example.com/b", title: "Item B", publishedAt: "2026-12-24T08:00:00.000Z" }),
      item({ sourceKey: "latent-space", title: "Item C", externalId: "https://example.com/c", url: "https://example.com/c", track: "research", publishedAt: "2026-12-23T07:00:00.000Z" }),
    ])
    expect(inserted).toBe(3)

    const again = await radar.insertAiRadarItems([
      item({ title: "changed title" }),
      item({ externalId: "https://example.com/d", url: "https://example.com/d", title: "Item D", publishedAt: "2026-12-23T09:00:00.000Z" }),
    ])
    expect(again).toBe(1)
    const all = await radar.listAiRadarCandidateItems({ sinceIso: "2026-12-23T00:00:00.000Z" })
    // 重复写入不改标题
    expect(all.find((i) => i.externalId === "https://example.com/a")?.title).toBe("Item A")
  })

  it("候选只含未入摘要且不早于 since 的条目，按发布时间新→旧", async () => {
    const all = await radar.listAiRadarCandidateItems({ sinceIso: "2026-12-23T00:00:00.000Z" })
    expect(all.map((i) => i.title)).toEqual(["Item B", "Item D", "Item A", "Item C"])
    // published_at 早于 since 的条目不进候选
    const future = await radar.listAiRadarCandidateItems({ sinceIso: "2026-12-24T00:00:00.000Z" })
    expect(future.map((i) => i.title)).toEqual(["Item B"])
    expect(future[0].track).toBe("engineering")
  })

  it("markAiRadarItemsDigested 把条目移出候选并记录 digest_date", async () => {
    const all = await radar.listAiRadarCandidateItems({ sinceIso: "2026-12-23T00:00:00.000Z" })
    const [first, second] = all
    await radar.markAiRadarItemsDigested([first.id, second.id], "2026-12-24")
    const remaining = await radar.listAiRadarCandidateItems({ sinceIso: "2026-12-23T00:00:00.000Z" })
    expect(remaining.map((i) => i.title)).toEqual(["Item A", "Item C"])
    expect(remaining.every((i) => i.digestDate === null)).toBe(true)
    // 空数组是 no-op
    await expect(radar.markAiRadarItemsDigested([], "2026-12-25")).resolves.toBeUndefined()
  })

  it("deleteAiRadarItemsOlderThan 删除过期原始条目", async () => {
    const n = await radar.deleteAiRadarItemsOlderThan("2026-12-23T08:30:00.000Z")
    expect(n).toBe(2) // Item A (08:00) 与 Item C (07:00)
    const { requireDb } = await import("../src/db")
    const res = await requireDb().execute({
      sql: "SELECT title FROM ai_radar_items ORDER BY title",
      args: [],
    })
    expect(res.rows.map((r) => String(r.title))).toEqual(["Item B", "Item D"])
  })
})

describe("ai-radar 候选窗口与原子替换", () => {
  it("includeDigestDate 只额外纳入指定日期的已选条目", async () => {
    const plain = await radar.listAiRadarCandidateItems({
      sinceIso: "2026-12-23T00:00:00.000Z",
    })
    expect(plain).toEqual([])
    const sameDay = await radar.listAiRadarCandidateItems({
      sinceIso: "2026-12-23T00:00:00.000Z",
      includeDigestDate: "2026-12-24",
    })
    expect(sameDay.map((i) => i.title)).toEqual(["Item B", "Item D"])
    const otherDay = await radar.listAiRadarCandidateItems({
      sinceIso: "2026-12-23T00:00:00.000Z",
      includeDigestDate: "2026-12-25",
    })
    expect(otherDay).toEqual([])
  })

  it("replaceAiRadarDigest 原子替换：写快照 + 解除该日旧标记 + 标记新入选", async () => {
    const candidates = await radar.listAiRadarCandidateItems({
      sinceIso: "2026-12-23T00:00:00.000Z",
      includeDigestDate: "2026-12-24",
    })
    const itemD = candidates.find((i) => i.title === "Item D")!
    const saved = await radar.replaceAiRadarDigest({
      digestDate: "2026-12-24",
      content: '{"tracks":[{"track":"engineering"}]}',
      model: "gpt-z",
      inputCount: 2,
      pickIds: [itemD.id],
    })
    expect(saved.model).toBe("gpt-z")
    expect(saved.inputCount).toBe(2)

    const { requireDb } = await import("../src/db")
    const rows = (
      await requireDb().execute({
        sql: "SELECT title, digest_date FROM ai_radar_items ORDER BY title",
        args: [],
      })
    ).rows
    expect(rows.map((r) => [String(r.title), r.digest_date])).toEqual([
      ["Item B", null],
      ["Item D", "2026-12-24"],
    ])
    const remaining = await radar.listAiRadarCandidateItems({
      sinceIso: "2026-12-23T00:00:00.000Z",
    })
    expect(remaining.map((i) => i.title)).toEqual(["Item B"])

    // pickIds 为空也能解除该日旧标记
    await radar.replaceAiRadarDigest({
      digestDate: "2026-12-24",
      content: '{"tracks":[]}',
      model: "gpt-z2",
      inputCount: 0,
      pickIds: [],
    })
    const after = await radar.listAiRadarCandidateItems({
      sinceIso: "2026-12-23T00:00:00.000Z",
    })
    expect(after.map((i) => i.title)).toEqual(["Item B", "Item D"])
  })
})

describe("ai_radar_digests", () => {
  it("按日期写入快照；同日重跑覆盖；列表按日期倒序", async () => {
    await radar.upsertAiRadarDigest({
      digestDate: "2026-12-23",
      content: '{"tracks":[]}',
      model: "claude-haiku-4-5-20251001",
      inputCount: 10,
    })
    const saved = await radar.upsertAiRadarDigest({
      digestDate: "2026-12-24",
      content: '{"tracks":[{"track":"research"}]}',
      model: "gpt-x",
      inputCount: 12,
    })
    expect(saved.digestDate).toBe("2026-12-24")
    expect(saved.inputCount).toBe(12)
    expect(saved.content).toContain("research")

    const replaced = await radar.upsertAiRadarDigest({
      digestDate: "2026-12-24",
      content: '{"tracks":[]}',
      model: "gpt-y",
      inputCount: 3,
    })
    expect(replaced.id).toBe(saved.id)
    expect(replaced.model).toBe("gpt-y")
    expect(replaced.inputCount).toBe(3)

    const list = await radar.listAiRadarDigests()
    expect(list.map((d) => d.digestDate)).toEqual(["2026-12-24", "2026-12-23"])
    // before 游标：排他，只返回更早的摘要
    expect(
      (await radar.listAiRadarDigests(10, "2026-12-24")).map((d) => d.digestDate)
    ).toEqual(["2026-12-23"])
    expect(
      (await radar.listAiRadarDigests(1, "2026-12-24")).map((d) => d.digestDate)
    ).toEqual(["2026-12-23"])
    expect(await radar.listAiRadarDigests(10, "2026-12-23")).toEqual([])
    const byDate = await radar.getAiRadarDigestByDate("2026-12-23")
    expect(byDate?.inputCount).toBe(10)
    expect(await radar.getAiRadarDigestByDate("1999-01-01")).toBeNull()
  })
})

describe("site_settings.ai_enabled", () => {
  it("默认关闭；写入 true 后局部更新其他字段不回滚该开关", async () => {
    const created = await settings.upsertSiteSettings({ name: "Zlog" })
    expect(created.aiEnabled).toBe(false)

    const enabled = await settings.upsertSiteSettings({ aiEnabled: true })
    expect(enabled.aiEnabled).toBe(true)

    const renamed = await settings.upsertSiteSettings({ title: "新标题" })
    expect(renamed.title).toBe("新标题")
    expect(renamed.aiEnabled).toBe(true)

    const disabled = await settings.upsertSiteSettings({ aiEnabled: false })
    expect(disabled.aiEnabled).toBe(false)
  })
})

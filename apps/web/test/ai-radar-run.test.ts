// runAiRadar 全链路：临时 SQLite 真库 + mock fetch（源与 LLM）。
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

const dir = mkdtempSync(join(tmpdir(), "zlog-web-ai-radar-"))
for (const key of ["ZLOG_DATABASE_URL", "DATABASE_URL", "POSTGRES_URL"]) {
  delete process.env[key]
}
process.env.SQLITE_DATABASE_URL = `file:${join(dir, "test.db")}`

const dbModule = await import("@zlog/database")
const { runAiRadar } = await import("@/lib/ai-radar/run")
const { getAiRadarSource } = await import("@/lib/ai-radar/sources")

const NOW = new Date("2026-12-24T15:45:00.000Z")
const TODAY = "2026-12-24"
const QBITAI = getAiRadarSource("qbitai")!
const SIMON = getAiRadarSource("simon-willison")!
const ARXIV = getAiRadarSource("arxiv-cl")!
const LLM_URL = "https://api.anthropic.com/v1/messages"

function rss(
  items: Array<{ title: string; link: string; guid: string; date: string; desc: string }>
): string {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>${items
    .map(
      (i) =>
        `<item><title>${i.title}</title><link>${i.link}</link><guid>${i.guid}</guid><pubDate>${i.date}</pubDate><description>${i.desc}</description></item>`
    )
    .join("")}</channel></rss>`
}

const QBITAI_FEED = rss([
  {
    title: "Agent 新框架发布",
    link: "https://www.qbitai.com/2026/12/1.html",
    guid: "qbitai-1",
    date: "Thu, 24 Dec 2026 09:00:00 +0000",
    desc: "团队发布新框架",
  },
  {
    title: "Old news",
    link: "https://www.qbitai.com/2026/12/old.html",
    guid: "qbitai-old",
    date: "Mon, 15 Dec 2026 09:00:00 +0000",
    desc: "超过 72 小时窗口",
  },
])

const ARXIV_FEED = rss([
  {
    title: "Better Agents",
    link: "https://arxiv.org/abs/2612.00001",
    guid: "arxiv-1",
    date: "Thu, 24 Dec 2026 05:00:00 +0000",
    desc: "arXiv:2612.00001v1 Announce Type: new\nAbstract: We study agents.",
  },
])

const OLD_ONLY_FEED = rss([
  {
    title: "Old news",
    link: "https://www.qbitai.com/2026/12/old.html",
    guid: "qbitai-old",
    date: "Mon, 15 Dec 2026 09:00:00 +0000",
    desc: "超过 72 小时窗口",
  },
])

type FetchCall = { url: string; init?: RequestInit }
type RouteHandler = (init?: RequestInit) => Response | Promise<Response>

function makeFetch(routes: Record<string, RouteHandler>) {
  const calls: FetchCall[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    const handler = routes[url]
    if (!handler) throw new Error(`unexpected fetch: ${url}`)
    return handler(init)
  }) as typeof fetch
  return { calls, fetchImpl }
}

function anthropicResponse(content: unknown): Response {
  return new Response(
    JSON.stringify({
      content: [{ type: "text", text: JSON.stringify(content) }],
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  )
}

function testDb() {
  const db = dbModule.getDb()
  if (!db) throw new Error("test db not configured")
  return db
}

async function itemIdByExternalId(externalId: string): Promise<number> {
  const res = await testDb().execute({
    sql: "SELECT id FROM ai_radar_items WHERE external_id = ?",
    args: [externalId],
  })
  return Number(res.rows[0]?.id)
}

function authHeaders(call: FetchCall | undefined): Record<string, string> {
  return (call?.init?.headers ?? {}) as Record<string, string>
}

beforeAll(async () => {
  // 建表（后续测试直接 DELETE 清数据）
  await dbModule.getSiteSettings()
  await dbModule.getAiRadarConfig()
})

beforeEach(async () => {
  const db = testDb()
  await db.execute("DELETE FROM ai_radar_items")
  await db.execute("DELETE FROM ai_radar_digests")
  await db.execute("DELETE FROM ai_radar_config")
  await db.execute("DELETE FROM site_settings")
})

afterAll(async () => {
  await dbModule.closeDb()
  rmSync(dir, { recursive: true, force: true })
})

describe("runAiRadar", () => {
  it("栏目未启用且非 force：不抓源、不记运行状态", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: false })
    const { calls, fetchImpl } = makeFetch({})
    const result = await runAiRadar({ now: NOW, fetchImpl, sources: [QBITAI] })
    expect(result.status).toBe("skipped")
    expect(result.message).toContain("未启用")
    expect(calls).toHaveLength(0)
    expect((await dbModule.getAiRadarConfig()).lastRunStatus).toBe("")
  })

  it("未配置 Key：照常抓取入库（窗口外条目丢弃、重复抓取去重），跳过摘要", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: true })
    const { calls, fetchImpl } = makeFetch({
      [QBITAI.url]: () => new Response(QBITAI_FEED, { status: 200 }),
    })
    const result = await runAiRadar({ now: NOW, fetchImpl, sources: [QBITAI] })
    expect(result.status).toBe("skipped")
    expect(result.fetched).toBe(1)
    expect(result.inserted).toBe(1)
    expect(result.message).toContain("未配置 LLM API Key")
    expect(calls.some((c) => c.url === LLM_URL)).toBe(false)
    expect((await dbModule.getAiRadarConfig()).lastRunStatus).toBe("skipped")

    const again = await runAiRadar({ now: NOW, fetchImpl, sources: [QBITAI] })
    expect(again.fetched).toBe(1)
    expect(again.inserted).toBe(0)
    expect(again.message).toContain("新增 0 条")
  })

  it("Anthropic 成功：按 id 回填 DB 标题/链接、标记入选条目、单源失败被记录", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: true })
    await dbModule.updateAiRadarConfig({
      llmProvider: "anthropic",
      llmApiKey: "sk-ant-secret-123",
      llmModel: "claude-test",
    })
    let llmBody: {
      model: string
      messages: Array<{ content: string }>
    } | null = null
    const { calls, fetchImpl } = makeFetch({
      [QBITAI.url]: () => new Response(QBITAI_FEED, { status: 200 }),
      [SIMON.url]: () => new Response("down", { status: 503 }),
      [ARXIV.url]: () => new Response(ARXIV_FEED, { status: 200 }),
      [LLM_URL]: async (init) => {
        llmBody = JSON.parse(String(init?.body))
        const qbitaiId = await itemIdByExternalId("qbitai-1")
        const arxivId = await itemIdByExternalId("arxiv-1")
        return anthropicResponse({
          tracks: {
            engineering: {
              summary: "工程线今日聚焦 Agent 框架",
              picks: [
                {
                  id: qbitaiId,
                  comment: "新框架值得试用",
                  title: "伪造标题",
                  url: "https://evil.example",
                },
              ],
            },
            research: {
              summary: "研究线关注 Agent 评测",
              picks: [{ id: arxivId, comment: "评测方法有参考价值" }],
            },
          },
        })
      },
    })

    const result = await runAiRadar({
      now: NOW,
      fetchImpl,
      sources: [QBITAI, SIMON, ARXIV],
    })

    expect(result.status).toBe("ok")
    expect(result.digestDate).toBe(TODAY)
    expect(result.fetched).toBe(2)
    expect(result.inserted).toBe(2)
    expect(result.digestItemCount).toBe(2)
    expect(result.model).toBe("claude-test")
    expect(result.llmUsed).toBe(true)
    expect(result.sourceErrors).toEqual(["simon-willison: HTTP 503"])
    expect(result.message).toContain("2 条线、2 条精选")
    expect(result.message).toContain("1 个源失败")

    const llmCall = calls.find((c) => c.url === LLM_URL)
    expect(authHeaders(llmCall)["x-api-key"]).toBe("sk-ant-secret-123")
    expect(llmBody!.model).toBe("claude-test")
    expect(llmBody!.messages[0].content).toContain("Agent 新框架发布")
    expect(llmBody!.messages[0].content).toContain(
      `id=${await itemIdByExternalId("qbitai-1")}`
    )

    const digest = await dbModule.getAiRadarDigestByDate(TODAY)
    expect(digest).not.toBeNull()
    const content = JSON.parse(digest!.content) as {
      tracks: Array<{
        track: string
        summary: string
        items: Array<Record<string, unknown>>
      }>
    }
    expect(content.tracks.map((t) => t.track)).toEqual([
      "engineering",
      "research",
    ])
    expect(content.tracks[0].items[0]).toEqual({
      itemId: await itemIdByExternalId("qbitai-1"),
      title: "Agent 新框架发布",
      url: "https://www.qbitai.com/2026/12/1.html",
      sourceKey: "qbitai",
      sourceName: "量子位",
      comment: "新框架值得试用",
    })
    expect(digest!.inputCount).toBe(2)
    expect(digest!.model).toBe("claude-test")

    const rows = (
      await testDb().execute(
        "SELECT external_id, digest_date FROM ai_radar_items ORDER BY external_id"
      )
    ).rows
    expect(
      rows.map((r) => ({
        externalId: String(r.external_id),
        digestDate: r.digest_date,
      }))
    ).toEqual([
      { externalId: "arxiv-1", digestDate: TODAY },
      { externalId: "qbitai-1", digestDate: TODAY },
    ])
    expect((await dbModule.getAiRadarConfig()).lastRunStatus).toBe("ok")
  })

  it("OpenAI 兼容：走 /chat/completions + Bearer；代码块包 JSON、字符串 id 可解析", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: true })
    await dbModule.updateAiRadarConfig({
      llmProvider: "openai-compatible",
      llmApiKey: "sk-openai-999",
      llmModel: "",
      llmBaseUrl: "https://api.deepseek.com",
    })
    const { calls, fetchImpl } = makeFetch({
      [QBITAI.url]: () => new Response(QBITAI_FEED, { status: 200 }),
      "https://api.deepseek.com/v1/chat/completions": async () => {
        const id = await itemIdByExternalId("qbitai-1")
        const json = JSON.stringify({
          tracks: {
            engineering: {
              summary: "s",
              picks: [{ id: String(id), comment: "点评" }],
            },
          },
        })
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "```json\n" + json + "\n```" } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      },
    })

    const result = await runAiRadar({ now: NOW, fetchImpl, sources: [QBITAI] })
    expect(result.status).toBe("ok")
    expect(result.model).toBe("gpt-4o-mini")
    const llmCall = calls.find((c) => c.url.endsWith("/chat/completions"))
    expect(llmCall).toBeDefined()
    expect(authHeaders(llmCall).authorization).toBe("Bearer sk-openai-999")
    const digest = await dbModule.getAiRadarDigestByDate(TODAY)
    expect(JSON.parse(digest!.content).tracks[0].items[0].comment).toBe("点评")
  })

  it("当日已有摘要：抓取照常，但不调 LLM、不覆盖摘要", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: true })
    await dbModule.updateAiRadarConfig({
      llmProvider: "anthropic",
      llmApiKey: "sk-ant-secret-123",
    })
    const routes: Record<string, RouteHandler> = {
      [QBITAI.url]: () => new Response(QBITAI_FEED, { status: 200 }),
      [LLM_URL]: async () =>
        anthropicResponse({
          tracks: {
            engineering: {
              summary: "s",
              picks: [
                { id: await itemIdByExternalId("qbitai-1"), comment: "首版点评" },
              ],
            },
          },
        }),
    }
    const first = await runAiRadar({
      now: NOW,
      fetchImpl: makeFetch(routes).fetchImpl,
      sources: [QBITAI],
    })
    expect(first.status).toBe("ok")
    const firstDigest = await dbModule.getAiRadarDigestByDate(TODAY)

    const second = makeFetch({
      [QBITAI.url]: () => new Response(QBITAI_FEED, { status: 200 }),
    })
    const again = await runAiRadar({
      now: NOW,
      fetchImpl: second.fetchImpl,
      sources: [QBITAI],
    })
    expect(again.status).toBe("skipped")
    expect(again.message).toContain("摘要已存在")
    expect(second.calls).toHaveLength(1)

    const after = await dbModule.getAiRadarDigestByDate(TODAY)
    expect(after!.content).toBe(firstDigest!.content)
  })

  it("force 绕过显示开关（后台手动触发）", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: false })
    await dbModule.updateAiRadarConfig({
      llmProvider: "anthropic",
      llmApiKey: "sk-ant-secret-123",
    })
    const { fetchImpl } = makeFetch({
      [QBITAI.url]: () => new Response(QBITAI_FEED, { status: 200 }),
      [LLM_URL]: async () =>
        anthropicResponse({
          tracks: {
            engineering: {
              summary: "s",
              picks: [
                { id: await itemIdByExternalId("qbitai-1"), comment: "手动触发" },
              ],
            },
          },
        }),
    })
    const result = await runAiRadar({
      force: true,
      now: NOW,
      fetchImpl,
      sources: [QBITAI],
    })
    expect(result.status).toBe("ok")
    expect(await dbModule.getAiRadarDigestByDate(TODAY)).not.toBeNull()
  })

  it("LLM 报错回显 Key：记录 failed、消息脱敏、摘要不落库、条目不标记", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: true })
    await dbModule.updateAiRadarConfig({
      llmProvider: "anthropic",
      llmApiKey: "sk-ant-very-secret-xyz",
    })
    const { fetchImpl } = makeFetch({
      [QBITAI.url]: () => new Response(QBITAI_FEED, { status: 200 }),
      [LLM_URL]: () =>
        new Response(
          JSON.stringify({ error: { message: "bad key sk-ant-very-secret-xyz" } }),
          { status: 401, headers: { "content-type": "application/json" } }
        ),
    })
    const result = await runAiRadar({ now: NOW, fetchImpl, sources: [QBITAI] })
    expect(result.status).toBe("failed")
    expect(result.message).toContain("401")
    expect(result.message).toContain("[redacted]")
    expect(result.message).not.toContain("sk-ant-very-secret-xyz")
    expect(result.fetched).toBe(1)
    expect(await dbModule.getAiRadarDigestByDate(TODAY)).toBeNull()
    const config = await dbModule.getAiRadarConfig()
    expect(config.lastRunStatus).toBe("failed")
    expect(config.lastRunMessage).not.toContain("sk-ant-very-secret-xyz")
    const rows = (
      await testDb().execute("SELECT digest_date FROM ai_radar_items")
    ).rows
    expect(rows.every((r) => r.digest_date === null)).toBe(true)
  })

  it("全部源失败（HTTP 错 + 无法解析）：failed，不调用 LLM", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: true })
    await dbModule.updateAiRadarConfig({ llmApiKey: "sk-ant-secret-123" })
    const { calls, fetchImpl } = makeFetch({
      [QBITAI.url]: () => new Response("err", { status: 500 }),
      [SIMON.url]: () => new Response("<html><body>bad</body></html>", { status: 200 }),
    })
    const result = await runAiRadar({
      now: NOW,
      fetchImpl,
      sources: [QBITAI, SIMON],
    })
    expect(result.status).toBe("failed")
    expect(result.message).toContain("全部源抓取失败")
    expect(result.sourceErrors).toHaveLength(2)
    expect(result.sourceErrors[0]).toBe("qbitai: HTTP 500")
    expect(result.sourceErrors[1]).toContain("simon-willison")
    expect(result.sourceErrors[1]).toContain("Unrecognized feed format")
    expect(calls.some((c) => c.url === LLM_URL)).toBe(false)
    expect((await dbModule.getAiRadarConfig()).lastRunStatus).toBe("failed")
  })

  it("窗口内没有候选条目：skipped，不调用 LLM", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: true })
    await dbModule.updateAiRadarConfig({ llmApiKey: "sk-ant-secret-123" })
    const { calls, fetchImpl } = makeFetch({
      [QBITAI.url]: () => new Response(OLD_ONLY_FEED, { status: 200 }),
    })
    const result = await runAiRadar({ now: NOW, fetchImpl, sources: [QBITAI] })
    expect(result.status).toBe("skipped")
    expect(result.message).toContain("没有可摘要的候选条目")
    expect(result.fetched).toBe(0)
    expect(calls.some((c) => c.url === LLM_URL)).toBe(false)
  })

  it("模型只返回编造 id：归一化为空 → failed，不写摘要", async () => {
    await dbModule.upsertSiteSettings({ aiEnabled: true })
    await dbModule.updateAiRadarConfig({ llmApiKey: "sk-ant-secret-123" })
    const { fetchImpl } = makeFetch({
      [QBITAI.url]: () => new Response(QBITAI_FEED, { status: 200 }),
      [LLM_URL]: () =>
        anthropicResponse({
          tracks: {
            engineering: {
              summary: "s",
              picks: [{ id: 999999, comment: "编造的条目" }],
            },
          },
        }),
    })
    const result = await runAiRadar({ now: NOW, fetchImpl, sources: [QBITAI] })
    expect(result.status).toBe("failed")
    expect(result.message).toContain("模型未返回有效的精选条目")
    expect(await dbModule.getAiRadarDigestByDate(TODAY)).toBeNull()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { NextRequest } from "next/server"
import type { AiRadarDigest } from "@zlog/database"
import {
  appendOlderPage,
  initialFeedState,
  toggleCollapsedDate,
} from "@/lib/ai-radar/feed"
import type { PublicAiDigest } from "@/lib/ai-radar/public-digest"

const db = vi.hoisted(() => ({ listAiRadarDigests: vi.fn() }))
const site = vi.hoisted(() => ({ getSiteConfig: vi.fn() }))

vi.mock("@zlog/database", () => ({
  listAiRadarDigests: db.listAiRadarDigests,
}))
vi.mock("@/lib/get-site-config", () => ({
  getSiteConfig: site.getSiteConfig,
}))

const { GET } = await import("@/app/api/ai/digests/route")

function request(url: string): NextRequest {
  return new Request(`http://localhost${url}`) as unknown as NextRequest
}

function digestRow(date: string, empty = false): AiRadarDigest {
  const content = empty
    ? '{"tracks":[]}'
    : JSON.stringify({
        tracks: [
          {
            track: "engineering",
            summary: "summary",
            items: [
              {
                itemId: 1,
                title: "Title",
                url: `https://example.com/${date}`,
                sourceKey: "qbitai",
                sourceName: "量子位",
                comment: "comment",
              },
            ],
          },
        ],
      })
  return {
    id: 1,
    digestDate: date,
    content,
    model: "test-model",
    inputCount: 10,
    generatedAt: `${date}T06:00:00.000Z`,
  }
}

const EIGHT_DATES = [
  "2026-12-26",
  "2026-12-25",
  "2026-12-24",
  "2026-12-23",
  "2026-12-22",
  "2026-12-21",
  "2026-12-20",
  "2026-12-19",
]

beforeEach(() => {
  db.listAiRadarDigests.mockReset()
  site.getSiteConfig.mockReset()
  site.getSiteConfig.mockResolvedValue({ aiEnabled: true })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("GET /api/ai/digests", () => {
  it("咨讯未启用 → 404，不查库", async () => {
    site.getSiteConfig.mockResolvedValue({ aiEnabled: false })
    const res = await GET(request("/api/ai/digests"))
    expect(res.status).toBe(404)
    expect(db.listAiRadarDigests).not.toHaveBeenCalled()
  })

  it("before 格式非法 → 400，不查库", async () => {
    for (const bad of ["abc", "2026-1-1", "2026-12-25T00:00:00Z", ""]) {
      const res = await GET(
        request(`/api/ai/digests?before=${encodeURIComponent(bad)}`)
      )
      expect(res.status, bad).toBe(400)
    }
    expect(db.listAiRadarDigests).not.toHaveBeenCalled()
  })

  it("无 before：多取 1 行，返回 7 条并把第 7 条日期当游标", async () => {
    db.listAiRadarDigests.mockResolvedValue(EIGHT_DATES.map((d) => digestRow(d)))
    const res = await GET(request("/api/ai/digests"))
    expect(res.status).toBe(200)
    expect(db.listAiRadarDigests).toHaveBeenCalledWith(8, undefined)
    const body = await res.json()
    expect(body.digests.map((d: PublicAiDigest) => d.digestDate)).toEqual(
      EIGHT_DATES.slice(0, 7)
    )
    expect(body.nextBefore).toBe("2026-12-20")
    expect(body.digests[0].tracks[0].track).toBe("engineering")
    expect(res.headers.get("cache-control")).toContain("max-age=60")
  })

  it("带 before：透传游标；不足 8 行时 nextBefore 为 null", async () => {
    db.listAiRadarDigests.mockResolvedValue([digestRow("2026-12-19")])
    const res = await GET(request("/api/ai/digests?before=2026-12-20"))
    expect(db.listAiRadarDigests).toHaveBeenCalledWith(8, "2026-12-20")
    const body = await res.json()
    expect(body.digests.map((d: PublicAiDigest) => d.digestDate)).toEqual([
      "2026-12-19",
    ])
    expect(body.nextBefore).toBeNull()
  })

  it("剔除无内容摘要，游标仍按原始行推进", async () => {
    const rows = EIGHT_DATES.map((d, i) => digestRow(d, i === 1 || i === 6))
    db.listAiRadarDigests.mockResolvedValue(rows)
    const body = await (await GET(request("/api/ai/digests"))).json()
    // 第 2 行（12-25）与第 7 行（12-20）被剔除；游标仍是第 7 行原始日期
    expect(body.digests.map((d: PublicAiDigest) => d.digestDate)).toEqual([
      "2026-12-26",
      "2026-12-24",
      "2026-12-23",
      "2026-12-22",
      "2026-12-21",
    ])
    expect(body.nextBefore).toBe("2026-12-20")
  })

  it("查库异常 → 500", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    db.listAiRadarDigests.mockRejectedValue(new Error("boom"))
    const res = await GET(request("/api/ai/digests"))
    expect(res.status).toBe(500)
    expect(errorSpy).toHaveBeenCalled()
  })
})

describe("AI 摘要列表折叠与追加状态", () => {
  const digest = (date: string): PublicAiDigest => ({
    digestDate: date,
    tracks: [],
  })

  it("默认只展开当天，其余日期全部折叠", () => {
    const state = initialFeedState(
      [digest("2026-12-28"), digest("2026-12-27"), digest("2026-12-26")],
      "2026-12-28"
    )
    expect([...state.collapsed].sort()).toEqual(["2026-12-26", "2026-12-27"])
  })

  it("没有当天摘要时全部折叠", () => {
    const state = initialFeedState([digest("2026-12-27")], "2026-12-28")
    expect(state.collapsed.has("2026-12-27")).toBe(true)
  })

  it("追加更早一页：按日期去重、新载入日期保持折叠；空页返回原状态", () => {
    const base = initialFeedState([digest("2026-12-28")], "2026-12-28")
    const next = appendOlderPage(base, [
      digest("2026-12-27"),
      digest("2026-12-28"),
      digest("2026-12-27"),
    ])
    expect(next.digests.map((d) => d.digestDate)).toEqual([
      "2026-12-28",
      "2026-12-27",
    ])
    expect(next.collapsed.has("2026-12-27")).toBe(true)
    expect(appendOlderPage(next, [])).toBe(next)
  })

  it("toggle 切换单日折叠状态，不修改原集合", () => {
    const set = new Set(["2026-12-27"])
    const opened = toggleCollapsedDate(set, "2026-12-27")
    expect(opened.has("2026-12-27")).toBe(false)
    expect(set.has("2026-12-27")).toBe(true)
    const closed = toggleCollapsedDate(opened, "2026-12-26")
    expect(closed.has("2026-12-26")).toBe(true)
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import type { NextRequest } from "next/server"
import { GET } from "@/app/api/cron/archive-analytics/route"

// 归档数据源全部替身化：这里只验证 cron 的鉴权、守卫与多轮补齐编排。
const ga = vi.hoisted(() => ({ ensure: vi.fn(), configured: vi.fn() }))
const vercel = vi.hoisted(() => ({ ensure: vi.fn(), configured: vi.fn() }))

vi.mock("@/lib/ga-analytics", () => ({
  ensureGaArchives: ga.ensure,
  isGaConfigured: ga.configured,
}))
vi.mock("@/lib/vercel-analytics", () => ({
  ensureVercelArchives: vercel.ensure,
  isVercelAnalyticsConfigured: vercel.configured,
}))

function cronRequest(authorization?: string): NextRequest {
  return new Request("http://localhost/api/cron/archive-analytics", {
    headers: authorization ? { authorization } : undefined,
  }) as unknown as NextRequest
}

beforeEach(() => {
  ga.ensure.mockReset()
  ga.configured.mockReset()
  vercel.ensure.mockReset()
  vercel.configured.mockReset()
  ga.configured.mockReturnValue(true)
  vercel.configured.mockReturnValue(true)
  vi.stubEnv("CRON_SECRET", "test-secret")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("GET /api/cron/archive-analytics", () => {
  it("CRON_SECRET 未配置 → 503，不触发归档", async () => {
    vi.stubEnv("CRON_SECRET", "")
    const res = await GET(cronRequest("Bearer test-secret"))
    expect(res.status).toBe(503)
    expect(ga.ensure).not.toHaveBeenCalled()
    expect(vercel.ensure).not.toHaveBeenCalled()
  })

  it("Bearer 不匹配 → 401", async () => {
    const res = await GET(cronRequest("Bearer wrong"))
    expect(res.status).toBe(401)
    expect(ga.ensure).not.toHaveBeenCalled()
    expect(vercel.ensure).not.toHaveBeenCalled()
  })

  it("鉴权通过 → GA 多轮补齐至无新归档，Vercel 一次归档", async () => {
    ga.ensure.mockResolvedValueOnce(3).mockResolvedValueOnce(0)
    vercel.ensure.mockResolvedValueOnce(2)
    const res = await GET(cronRequest("Bearer test-secret"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, ga: 3, vercel: 2, failed: [] })
    expect(ga.ensure).toHaveBeenCalledTimes(2)
    expect(vercel.ensure).toHaveBeenCalledTimes(1)
  })

  it("某个数据源失败 → 502，另一个照常归档", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    ga.ensure.mockRejectedValue(new Error("ga boom"))
    vercel.ensure.mockResolvedValueOnce(1)
    const res = await GET(cronRequest("Bearer test-secret"))
    expect(res.status).toBe(502)
    expect(await res.json()).toMatchObject({
      ok: false,
      failed: ["ga"],
      vercel: 1,
    })
    expect(vercel.ensure).toHaveBeenCalledTimes(1)
  })

  it("未配置的数据源跳过，不调用也不算失败", async () => {
    ga.configured.mockReturnValue(false)
    vercel.configured.mockReturnValue(false)
    const res = await GET(cronRequest("Bearer test-secret"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, ga: 0, vercel: 0, failed: [] })
    expect(ga.ensure).not.toHaveBeenCalled()
    expect(vercel.ensure).not.toHaveBeenCalled()
  })
})

describe("vercel.json 调度", () => {
  it("每日触发归档路由", () => {
    const json = JSON.parse(
      readFileSync(fileURLToPath(new URL("../vercel.json", import.meta.url)), "utf8")
    )
    expect(json.crons).toContainEqual({
      path: "/api/cron/archive-analytics",
      schedule: "17 3 * * *",
    })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import type { NextRequest } from "next/server"

const radarDb = vi.hoisted(() => ({
  getAiRadarConfig: vi.fn(),
  updateAiRadarConfig: vi.fn(),
}))
const run = vi.hoisted(() => ({ runAiRadar: vi.fn() }))
const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }))

vi.mock("@zlog/database", () => ({
  getAiRadarConfig: radarDb.getAiRadarConfig,
  updateAiRadarConfig: radarDb.updateAiRadarConfig,
}))
vi.mock("@/lib/ai-radar/run", () => ({ runAiRadar: run.runAiRadar }))
vi.mock("@/lib/api-auth", () => ({ requireAuth: auth.requireAuth }))
vi.mock("next/cache", () => ({ revalidatePath: cache.revalidatePath }))

const { GET: adminGet, PUT: adminPut } = await import(
  "@/app/api/admin/ai/route"
)
const { POST: adminRun } = await import("@/app/api/admin/ai/run/route")
const { GET: cronGet } = await import("@/app/api/cron/ai-news/route")

const SECRET = "sk-ant-super-secret-value"

const baseConfig = {
  llmProvider: "anthropic" as const,
  llmApiKey: SECRET,
  llmModel: "claude-test",
  llmBaseUrl: "",
  lastRunAt: "2026-12-24T15:45:00.000Z",
  lastRunStatus: "ok" as const,
  lastRunMessage: "生成 1 条",
  updatedAt: "2026-12-24T15:00:00.000Z",
}

const okResult = {
  status: "ok" as const,
  message: "已抓取 10 条",
  fetched: 10,
  inserted: 3,
  sourceErrors: [],
  digestDate: "2026-12-24",
  digestItemCount: 5,
  model: "claude-test",
  llmUsed: true,
  lastRunAt: "2026-12-24T15:45:00.000Z",
}

const failedResult = { ...okResult, status: "failed" as const, message: "boom", llmUsed: false }

function request(
  url: string,
  init?: { method?: string; body?: string; headers?: Record<string, string> }
): NextRequest {
  return new Request(`http://localhost${url}`, {
    method: init?.method,
    headers: init?.headers,
    body: init?.body,
  }) as unknown as NextRequest
}

function jsonRequest(url: string, body: unknown): NextRequest {
  return request(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  radarDb.getAiRadarConfig.mockReset()
  radarDb.updateAiRadarConfig.mockReset()
  run.runAiRadar.mockReset()
  auth.requireAuth.mockReset()
  cache.revalidatePath.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("GET/PUT /api/admin/ai", () => {
  it("GET 未登录 → 401，不读配置", async () => {
    auth.requireAuth.mockResolvedValue(null)
    const res = await adminGet(request("/api/admin/ai"))
    expect(res.status).toBe(401)
    expect(radarDb.getAiRadarConfig).not.toHaveBeenCalled()
  })

  it("GET 只回 apiKeySet，绝不回明文 Key", async () => {
    auth.requireAuth.mockResolvedValue({ id: 1 })
    radarDb.getAiRadarConfig.mockResolvedValue(baseConfig)
    const res = await adminGet(request("/api/admin/ai"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({
      config: {
        llmProvider: "anthropic",
        llmModel: "claude-test",
        llmBaseUrl: "",
        apiKeySet: true,
        lastRunAt: "2026-12-24T15:45:00.000Z",
        lastRunStatus: "ok",
        lastRunMessage: "生成 1 条",
        cronConfigured: null,
      },
    })
    expect(JSON.stringify(body)).not.toContain(SECRET)
  })

  it("GET 在 Vercel 上区分 CRON_SECRET 是否已配置", async () => {
    auth.requireAuth.mockResolvedValue({ id: 1 })
    radarDb.getAiRadarConfig.mockResolvedValue(baseConfig)

    vi.stubEnv("VERCEL", "1")
    vi.stubEnv("CRON_SECRET", "")
    const missing = await (await adminGet(request("/api/admin/ai"))).json()
    expect(missing.config.cronConfigured).toBe(false)

    vi.stubEnv("CRON_SECRET", "cron-secret")
    const configured = await (await adminGet(request("/api/admin/ai"))).json()
    expect(configured.config.cronConfigured).toBe(true)
  })

  it("GET 未配置 Key 时 apiKeySet=false", async () => {
    auth.requireAuth.mockResolvedValue({ id: 1 })
    radarDb.getAiRadarConfig.mockResolvedValue({ ...baseConfig, llmApiKey: "  " })
    const body = await (await adminGet(request("/api/admin/ai"))).json()
    expect(body.config.apiKeySet).toBe(false)
  })

  it("PUT 未登录 → 401，不写配置", async () => {
    auth.requireAuth.mockResolvedValue(null)
    const res = await adminPut(jsonRequest("/api/admin/ai", { llmProvider: "anthropic" }))
    expect(res.status).toBe(401)
    expect(radarDb.updateAiRadarConfig).not.toHaveBeenCalled()
  })

  it("PUT 全量字段：Key 只写；空 Key 保留原值", async () => {
    auth.requireAuth.mockResolvedValue({ id: 1 })
    radarDb.updateAiRadarConfig.mockImplementation(async (patch) => ({
      ...baseConfig,
      ...patch,
      llmApiKey: patch.llmApiKey ?? baseConfig.llmApiKey,
    }))

    const res = await adminPut(
      jsonRequest("/api/admin/ai", {
        llmProvider: "openai-compatible",
        llmModel: " deepseek-chat ",
        llmBaseUrl: " https://api.deepseek.com ",
        llmApiKey: " sk-new-key ",
      })
    )
    expect(res.status).toBe(200)
    expect(radarDb.updateAiRadarConfig).toHaveBeenLastCalledWith({
      llmProvider: "openai-compatible",
      llmModel: "deepseek-chat",
      llmBaseUrl: "https://api.deepseek.com",
      llmApiKey: "sk-new-key",
    })
    const body = await res.json()
    expect(body.config.apiKeySet).toBe(true)
    expect(JSON.stringify(body)).not.toContain("sk-new-key")

    await adminPut(
      jsonRequest("/api/admin/ai", { llmModel: "claude-next", llmApiKey: "   " })
    )
    expect(radarDb.updateAiRadarConfig).toHaveBeenLastCalledWith({
      llmModel: "claude-next",
    })
  })

  it("PUT clearApiKey 清空 Key（优先于同时传入的 llmApiKey）", async () => {
    auth.requireAuth.mockResolvedValue({ id: 1 })
    radarDb.updateAiRadarConfig.mockResolvedValue({ ...baseConfig, llmApiKey: "" })
    const res = await adminPut(
      jsonRequest("/api/admin/ai", {
        clearApiKey: true,
        llmApiKey: "sk-ignored",
      })
    )
    expect(res.status).toBe(200)
    expect(radarDb.updateAiRadarConfig).toHaveBeenCalledWith({ llmApiKey: "" })
    expect((await res.json()).config.apiKeySet).toBe(false)
  })

  it("PUT 非法 provider / baseUrl / JSON → 400", async () => {
    auth.requireAuth.mockResolvedValue({ id: 1 })
    const badProvider = await adminPut(
      jsonRequest("/api/admin/ai", { llmProvider: "gemini" })
    )
    expect(badProvider.status).toBe(400)

    for (const badUrl of [
      "ftp://proxy.example.com",
      "http://proxy.example.com",
      "https://user:pass@api.example.com/v1",
      "https://169.254.169.254/latest/meta-data",
      "http://[fe80::1]/v1",
      "http://0.0.0.0:8080",
    ]) {
      const res = await adminPut(
        jsonRequest("/api/admin/ai", { llmBaseUrl: badUrl })
      )
      expect(res.status, badUrl).toBe(400)
    }

    const badJson = await adminPut(
      request("/api/admin/ai", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: "{not json",
      })
    )
    expect(badJson.status).toBe(400)
    expect(radarDb.updateAiRadarConfig).not.toHaveBeenCalled()
  })

  it("PUT baseUrl 放行 https 与 loopback http", async () => {
    auth.requireAuth.mockResolvedValue({ id: 1 })
    radarDb.updateAiRadarConfig.mockImplementation(async (patch) => ({
      ...baseConfig,
      ...patch,
    }))
    for (const okUrl of [
      "https://api.example.com/v1",
      "http://127.0.0.1:59999",
      "http://localhost:11434/v1",
      "http://[::1]:8080",
    ]) {
      const res = await adminPut(
        jsonRequest("/api/admin/ai", { llmBaseUrl: okUrl })
      )
      expect(res.status, okUrl).toBe(200)
    }
  })
})

describe("POST /api/admin/ai/run", () => {
  it("未登录 → 401，不触发运行", async () => {
    auth.requireAuth.mockResolvedValue(null)
    const res = await adminRun(request("/api/admin/ai/run", { method: "POST" }))
    expect(res.status).toBe(401)
    expect(run.runAiRadar).not.toHaveBeenCalled()
  })

  it("已登录 → force 运行并 revalidate /ai", async () => {
    auth.requireAuth.mockResolvedValue({ id: 1 })
    run.runAiRadar.mockResolvedValue(okResult)
    const res = await adminRun(request("/api/admin/ai/run", { method: "POST" }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, result: okResult })
    expect(run.runAiRadar).toHaveBeenCalledWith({ force: true })
    expect(cache.revalidatePath).toHaveBeenCalledWith("/ai")
  })

  it("运行失败 → 200 + ok:false（结果在 body 里），不 revalidate", async () => {
    auth.requireAuth.mockResolvedValue({ id: 1 })
    run.runAiRadar.mockResolvedValue(failedResult)
    const res = await adminRun(request("/api/admin/ai/run", { method: "POST" }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: false, result: failedResult })
    expect(cache.revalidatePath).not.toHaveBeenCalled()
  })
})

describe("GET /api/cron/ai-news", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "cron-test-secret")
  })

  it("CRON_SECRET 未配置 → 503，不运行", async () => {
    vi.stubEnv("CRON_SECRET", "")
    const res = await cronGet(
      request("/api/cron/ai-news", { headers: { authorization: "Bearer cron-test-secret" } })
    )
    expect(res.status).toBe(503)
    expect(run.runAiRadar).not.toHaveBeenCalled()
  })

  it("Bearer 不匹配 → 401", async () => {
    const res = await cronGet(
      request("/api/cron/ai-news", { headers: { authorization: "Bearer wrong" } })
    )
    expect(res.status).toBe(401)
    expect(run.runAiRadar).not.toHaveBeenCalled()
  })

  it("鉴权通过且成功 → 200，revalidate /ai", async () => {
    run.runAiRadar.mockResolvedValue(okResult)
    const res = await cronGet(
      request("/api/cron/ai-news", { headers: { authorization: "Bearer cron-test-secret" } })
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, result: okResult })
    expect(run.runAiRadar).toHaveBeenCalledWith()
    expect(cache.revalidatePath).toHaveBeenCalledWith("/ai")
  })

  it("skipped 视为成功（200 ok:true）", async () => {
    run.runAiRadar.mockResolvedValue({ ...okResult, status: "skipped", message: "未启用" })
    const res = await cronGet(
      request("/api/cron/ai-news", { headers: { authorization: "Bearer cron-test-secret" } })
    )
    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
  })

  it("失败 → 502 且记录错误日志", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    run.runAiRadar.mockResolvedValue(failedResult)
    const res = await cronGet(
      request("/api/cron/ai-news", { headers: { authorization: "Bearer cron-test-secret" } })
    )
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ ok: false, result: failedResult })
    expect(errorSpy).toHaveBeenCalled()
    expect(cache.revalidatePath).not.toHaveBeenCalled()
  })
})

describe("vercel.json 调度", () => {
  it("每日 14:45 UTC（上海 22:45）触发 ai-news", () => {
    const json = JSON.parse(
      readFileSync(fileURLToPath(new URL("../vercel.json", import.meta.url)), "utf8")
    )
    expect(json.crons).toContainEqual({
      path: "/api/cron/ai-news",
      schedule: "45 14 * * *",
    })
  })
})

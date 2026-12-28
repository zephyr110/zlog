import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import {
  getAiRadarConfig,
  updateAiRadarConfig,
  type AiRadarConfig,
} from "@zlog/database"
import { requireAuth } from "@/lib/api-auth"

export const dynamic = "force-dynamic"

/** 空串走官方地址；否则拒绝内嵌凭据与非 loopback 的 http，并挡住云元数据地址。 */
function isAllowedBaseUrl(raw: string): boolean {
  if (raw === "") return true
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false
  if (url.username || url.password) return false
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (host === "0.0.0.0" || host === "::") return false
  if (host.startsWith("169.254.") || host.startsWith("fe80:")) return false
  if (url.protocol === "http:") {
    const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1"
    if (!loopback) return false
  }
  return true
}

const baseUrlSchema = z
  .string()
  .trim()
  .max(300)
  .refine(isAllowedBaseUrl, { message: "Invalid base URL" })

const putSchema = z.object({
  llmProvider: z.enum(["anthropic", "openai-compatible"]).optional(),
  /** 只写：空串或缺省都表示保留原 Key；清空须显式 clearApiKey。 */
  llmApiKey: z.string().trim().max(500).optional(),
  clearApiKey: z.boolean().optional(),
  llmModel: z.string().trim().max(120).optional(),
  llmBaseUrl: baseUrlSchema.optional(),
})

/** 未配 CRON_SECRET 时 Vercel Cron 的请求会被路由以 503 拒绝；本地没有 cron，返回 null 不报。 */
function cronConfigured(): boolean | null {
  if (process.env.CRON_SECRET?.trim()) return true
  return process.env.VERCEL === "1" ? false : null
}

/** 后台 LLM 配置（永不回传明文 Key，只给 apiKeySet）。 */
function configView(config: AiRadarConfig) {
  return {
    llmProvider: config.llmProvider,
    llmModel: config.llmModel,
    llmBaseUrl: config.llmBaseUrl,
    apiKeySet: Boolean(config.llmApiKey.trim()),
    lastRunAt: config.lastRunAt,
    lastRunStatus: config.lastRunStatus,
    lastRunMessage: config.lastRunMessage,
    cronConfigured: cronConfigured(),
  }
}

export async function GET(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const config = await getAiRadarConfig()
  return NextResponse.json({ config: configView(config) })
}

/** 更新 provider / 模型 / baseUrl / Key（clearApiKey 优先于 llmApiKey）。 */
export async function PUT(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }
  const parsed = putSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid input" },
      { status: 400 }
    )
  }
  const patch = parsed.data
  const update: {
    llmProvider?: "anthropic" | "openai-compatible"
    llmApiKey?: string
    llmModel?: string
    llmBaseUrl?: string
  } = {}
  if (patch.llmProvider !== undefined) update.llmProvider = patch.llmProvider
  if (patch.llmModel !== undefined) update.llmModel = patch.llmModel
  if (patch.llmBaseUrl !== undefined) update.llmBaseUrl = patch.llmBaseUrl
  if (patch.clearApiKey) {
    update.llmApiKey = ""
  } else if (patch.llmApiKey) {
    update.llmApiKey = patch.llmApiKey
  }

  const config = await updateAiRadarConfig(update)
  return NextResponse.json({ config: configView(config) })
}

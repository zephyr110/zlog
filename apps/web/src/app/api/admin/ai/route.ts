import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { getAiRadarConfig, updateAiRadarConfig } from "@zlog/database"
import { requireAuth } from "@/lib/api-auth"

export const dynamic = "force-dynamic"

const baseUrlSchema = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === "" || /^https?:\/\/[^\s]+$/i.test(v), {
    message: "Invalid base URL",
  })

const putSchema = z.object({
  llmProvider: z.enum(["anthropic", "openai-compatible"]).optional(),
  /** 只写：空串或缺省都表示保留原 Key；清空须显式 clearApiKey。 */
  llmApiKey: z.string().trim().max(500).optional(),
  clearApiKey: z.boolean().optional(),
  llmModel: z.string().trim().max(120).optional(),
  llmBaseUrl: baseUrlSchema.optional(),
})

/** 后台 LLM 配置（永不回传明文 Key，只给 apiKeySet）。 */
export async function GET(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const config = await getAiRadarConfig()
  return NextResponse.json({
    config: {
      llmProvider: config.llmProvider,
      llmModel: config.llmModel,
      llmBaseUrl: config.llmBaseUrl,
      apiKeySet: Boolean(config.llmApiKey.trim()),
      lastRunAt: config.lastRunAt,
      lastRunStatus: config.lastRunStatus,
      lastRunMessage: config.lastRunMessage,
    },
  })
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
  return NextResponse.json({
    config: {
      llmProvider: config.llmProvider,
      llmModel: config.llmModel,
      llmBaseUrl: config.llmBaseUrl,
      apiKeySet: Boolean(config.llmApiKey.trim()),
      lastRunAt: config.lastRunAt,
      lastRunStatus: config.lastRunStatus,
      lastRunMessage: config.lastRunMessage,
    },
  })
}

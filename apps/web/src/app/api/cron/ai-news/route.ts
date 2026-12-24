import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { validateSharedSecret } from "@/lib/desktop-auth"
import { runAiRadar } from "@/lib/ai-radar/run"

// 每日抓取 + 生成摘要；最坏情况 = 抓源 12s + LLM 25s，给 Vercel maxDuration 60s 留余量。
export const dynamic = "force-dynamic"
export const maxDuration = 60

/** Vercel Cron 入口（schedule 见 vercel.json）。 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) {
    return NextResponse.json({ error: "cron_not_configured" }, { status: 503 })
  }
  const auth = request.headers.get("authorization")
  const supplied = auth?.replace(/^Bearer\s+/i, "") ?? null
  if (!validateSharedSecret(supplied, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const result = await runAiRadar()
  if (result.status === "ok") revalidatePath("/ai")
  if (result.status === "failed") {
    console.error("[cron] ai-news failed:", result.message)
  }
  return NextResponse.json(
    { ok: result.status !== "failed", result },
    { status: result.status === "failed" ? 502 : 200 }
  )
}

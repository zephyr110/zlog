import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { requireAuth } from "@/lib/api-auth"
import { runAiRadar } from "@/lib/ai-radar/run"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/** 后台「立即生成今日摘要」：绕过前台显示开关，抓取 + 生成一次。 */
export async function POST(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const result = await runAiRadar({ force: true })
  if (result.status === "ok") revalidatePath("/ai")
  return NextResponse.json({ ok: result.status !== "failed", result })
}

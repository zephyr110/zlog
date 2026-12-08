import { NextResponse, type NextRequest } from "next/server"
import { ensureGaArchives, isGaConfigured } from "@/lib/ga-analytics"
import {
  ensureVercelArchives,
  isVercelAnalyticsConfigured,
} from "@/lib/vercel-analytics"
import { validateSharedSecret } from "@/lib/desktop-auth"

// 每日归档一次；首次补齐 14 个月 GA 历史需要多轮批量调用。
export const dynamic = "force-dynamic"
export const maxDuration = 60

/**
 * Vercel Cron 入口：在保留期内把 GA4 / Vercel 流量逐月落库——Vercel Web
 * Analytics 只有 30 天，过期即永久丢失。归档按 (source, month) 幂等，
 * 重复调用只补缺。Vercel 配置 CRON_SECRET 后自动以 Bearer 携带。
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) {
    // 无密钥时不暴露公网可触发的归档入口。
    return NextResponse.json({ error: "cron_not_configured" }, { status: 503 })
  }
  const auth = request.headers.get("authorization")
  const supplied = auth?.replace(/^Bearer\s+/i, "") ?? null
  if (!validateSharedSecret(supplied, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const result = { ga: 0, vercel: 0, failed: [] as string[] }
  if (isGaConfigured()) {
    try {
      // 每批最多归档 3 个月，补满 14 个月需要多轮；一批无新归档即止。
      for (let i = 0; i < 10; i++) {
        const done = await ensureGaArchives()
        result.ga += done
        if (done === 0) break
      }
    } catch (err) {
      console.error("[cron] GA archive failed:", err)
      result.failed.push("ga")
    }
  }
  if (isVercelAnalyticsConfigured()) {
    try {
      result.vercel = await ensureVercelArchives()
    } catch (err) {
      console.error("[cron] Vercel archive failed:", err)
      result.failed.push("vercel")
    }
  }

  return NextResponse.json(
    { ok: result.failed.length === 0, ...result },
    { status: result.failed.length === 0 ? 200 : 502 }
  )
}

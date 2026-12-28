import { NextRequest, NextResponse } from "next/server"
import { listAiRadarDigests } from "@zlog/database"
import { getSiteConfig } from "@/lib/get-site-config"
import {
  AI_DIGEST_PAGE_SIZE,
  paginatePublicDigests,
} from "@/lib/ai-radar/public-digest"

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** GET /api/ai/digests?before=YYYY-MM-DD — /ai 页滚动分页（公开）。 */
export async function GET(request: NextRequest) {
  const site = await getSiteConfig()
  if (!site.aiEnabled) {
    return NextResponse.json({ error: "Not found" }, { status: 404 })
  }

  const before = new URL(request.url).searchParams.get("before")
  if (before !== null && !DATE_RE.test(before)) {
    return NextResponse.json({ error: "Invalid before" }, { status: 400 })
  }

  try {
    // 多取 1 行判断是否还有更早的摘要
    const rows = await listAiRadarDigests(
      AI_DIGEST_PAGE_SIZE + 1,
      before ?? undefined
    )
    return NextResponse.json(paginatePublicDigests(rows), {
      headers: { "Cache-Control": "public, max-age=60" },
    })
  } catch (error) {
    console.error("AI digests error:", error)
    return NextResponse.json({ error: "Failed to load" }, { status: 500 })
  }
}

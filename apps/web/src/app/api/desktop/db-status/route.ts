import { NextRequest, NextResponse } from "next/server"
import { getDb } from "@zlog/database"
import { requireAuth } from "@/lib/api-auth"
import { validateDesktopKey } from "@/lib/desktop-auth"

/**
 * 数据库连接状态，桌面壳（x-zlog-desktop-key）与后台引导清单（登录 cookie）
 * 共用。configured 指是否接入了云端 Postgres（Neon）；没配就是本地 SQLite。
 */
export async function GET(request: NextRequest) {
  const keyOk = validateDesktopKey(
    request.headers.get("x-zlog-desktop-key"),
    process.env.ZLOG_DESKTOP_KEY
  )
  if (!keyOk && !(await requireAuth(request))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const db = getDb()
  if (!db) {
    return NextResponse.json(
      { configured: false, connected: false, dialect: null },
      { headers: { "Cache-Control": "no-store" } }
    )
  }

  let connected = false
  try {
    await db.execute("SELECT 1")
    connected = true
  } catch {
    // 连接失败也是有效状态，交给调用方展示
  }
  return NextResponse.json(
    { configured: db.dialect === "pg", connected, dialect: db.dialect },
    { headers: { "Cache-Control": "no-store" } }
  )
}

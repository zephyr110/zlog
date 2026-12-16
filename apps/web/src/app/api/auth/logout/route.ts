import { NextRequest, NextResponse } from "next/server"
import { revokeRefreshToken } from "@zlog/auth"
import { ADMIN_REFRESH_COOKIE } from "@/lib/auth-cookie"
import { clearAdminSessionCookies } from "@/lib/admin-session-cookies"

/** Revoke the refresh family and drop both HttpOnly session cookies.
 *  Client JS can't delete HttpOnly cookies itself, so logout must go
 *  through the server. */
export async function POST(request: NextRequest) {
  const raw = request.cookies.get(ADMIN_REFRESH_COOKIE)?.value
  if (raw) {
    try {
      await revokeRefreshToken(raw)
    } catch (error) {
      // 即使数据库不可用也必须清掉 cookie
      console.error("Logout revoke error:", error)
    }
  }
  const res = NextResponse.json({ success: true })
  clearAdminSessionCookies(res, request.nextUrl)
  return res
}

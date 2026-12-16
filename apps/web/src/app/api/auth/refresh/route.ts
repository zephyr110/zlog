import { NextRequest, NextResponse } from "next/server"
import { createToken, rotateRefreshToken } from "@zlog/auth"
import { ADMIN_REFRESH_COOKIE } from "@/lib/auth-cookie"
import {
  clearAdminSessionCookies,
  setAdminSessionCookies,
} from "@/lib/admin-session-cookies"

/** Exchange a valid refresh cookie for a fresh access + refresh pair.
 *  Deliberately skips requireAuth — the access token may already be expired. */
export async function POST(request: NextRequest) {
  try {
    const raw = request.cookies.get(ADMIN_REFRESH_COOKIE)?.value
    const result = raw ? await rotateRefreshToken(raw) : null

    if (!result) {
      const res = NextResponse.json(
        { error: "Invalid or expired refresh token" },
        { status: 401 }
      )
      clearAdminSessionCookies(res, request.nextUrl)
      return res
    }

    const accessToken = await createToken(result.user)
    const res = NextResponse.json({ user: result.user })
    setAdminSessionCookies(res, request.nextUrl, {
      accessToken,
      refreshToken: result.refreshToken,
    })
    return res
  } catch (error) {
    console.error("Refresh error:", error)
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    )
  }
}

import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { verifyToken, validateRefreshToken, type AuthUser } from "@zlog/auth"
import { ADMIN_REFRESH_COOKIE, ADMIN_TOKEN_COOKIE } from "@/lib/auth-cookie"
import {
  isAdminPath,
  isAppRouterRscRequest,
  shouldRedirectAdminToLogin,
} from "@/lib/admin-route-guard"

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Only protect admin routes; public routes and login are always accessible.
  if (!isAdminPath(pathname)) {
    return NextResponse.next()
  }

  if (pathname === "/admin/login") {
    return NextResponse.next()
  }

  // Server-set cookie (login route) — the cookies API already decodes
  // the value, so no manual decodeURIComponent (that was for the old
  // client-set cookie). verifyToken fails closed on a bad token.
  const token = request.cookies.get(ADMIN_TOKEN_COOKIE)?.value
  const refreshRaw = request.cookies.get(ADMIN_REFRESH_COOKIE)?.value

  let user: AuthUser | null = null
  let refreshedUser: AuthUser | null = null
  try {
    user = token ? await verifyToken(token) : null
    // 只读兜底：access 过期但 refresh 仍有效时先放行，客户端会静默调
    // /api/auth/refresh 换新；proxy 本身绝不轮换、不写库。
    refreshedUser =
      !user && refreshRaw ? await validateRefreshToken(refreshRaw) : null
  } catch (error) {
    // 数据库暂不可用 ≠ 未登录：放行让页面/接口各自报 5xx。在这里把
    // 抖动当「无会话」跳登录页，会配合客户端注销把管理员踢出后台。
    console.error("[proxy] auth check failed; letting request through:", error)
    return NextResponse.next()
  }

  // Document navigations without a session go to login. RSC client
  // navigations must not 302 — Next then renders the global error page
  // ("This page couldn’t load / Reload to try again, or go back").
  // The admin layout already redirects via localStorage when needed.
  if (
    shouldRedirectAdminToLogin({
      pathname,
      hasUser: !!user || !!refreshedUser,
      isRsc: isAppRouterRscRequest(request.headers),
    })
  ) {
    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = "/admin/login"
    loginUrl.search = ""
    return NextResponse.redirect(loginUrl)
  }

  return NextResponse.next()
}

export const config = {
  matcher: ["/admin/:path*"],
}

/**
 * Admin session cookies, set server-side so tokens never reach JS:
 * blog-admin-token (15m access JWT) + blog-admin-refresh (7-day sliding,
 * opaque). HttpOnly / Secure (loopback exempt) / SameSite=Lax. Client-safe
 * (no node: imports) — api-client imports this too.
 */

export const ADMIN_TOKEN_COOKIE = "blog-admin-token"
export const ADMIN_REFRESH_COOKIE = "blog-admin-refresh"

/** Access JWT lifetime — keep in lockstep with @zlog/auth's 15m TTL. */
export const ADMIN_ACCESS_MAX_AGE_SECONDS = 15 * 60

/** Refresh token lifetime — 7-day sliding, reset on every refresh. */
export const ADMIN_REFRESH_MAX_AGE_SECONDS = 7 * 24 * 60 * 60

export interface AdminCookieOptions {
  httpOnly: true
  secure: boolean
  sameSite: "lax"
  path: string
  maxAge: number
}

export function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  )
}

/**
 * Cookie flags for an admin session cookie. `Secure` is only safe to set
 * when the connection is https or the host is loopback — Chromium, Firefox
 * and Safari all accept Secure cookies from loopback origins, so the
 * desktop app and local dev keep working; any other plain-http host gets
 * an insecure cookie exactly like before.
 */
export function adminCookieOptions(
  protocol: string,
  hostname: string,
  maxAge: number
): AdminCookieOptions {
  return {
    httpOnly: true,
    secure: protocol === "https:" || isLoopbackHost(hostname),
    sameSite: "lax",
    path: "/",
    maxAge,
  }
}

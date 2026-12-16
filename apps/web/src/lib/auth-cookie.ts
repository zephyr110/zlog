/**
 * Admin session cookies — set server-side so the tokens never reach
 * JavaScript:
 *
 * - `blog-admin-token`: short-lived access JWT (15m).
 * - `blog-admin-refresh`: 7-day sliding refresh token (opaque, hashed
 *   at rest in the database).
 *
 * - `HttpOnly`: `document.cookie` can't read them, so any XSS on the blog
 *   (e.g. a hostile uploaded SVG opened as a document) can't exfiltrate
 *   the admin tokens.
 * - `Secure`: never sent in cleartext, except from loopback origins
 *   (localhost / 127.0.0.1 / ::1), which browsers treat as trustworthy
 *   — that keeps local dev and the desktop app (http://127.0.0.1)
 *   working.
 * - `SameSite=Lax`: the cookies are withheld from cross-site POSTs, which
 *   blocks the classic form-based CSRF against the admin APIs.
 *
 * This module is deliberately client-safe (no node: imports): the web
 * client imports ADMIN_SESSION_EVENT machinery from api-client, which
 * imports this file too.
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

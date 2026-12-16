import { type NextResponse } from "next/server"
import {
  ADMIN_ACCESS_MAX_AGE_SECONDS,
  ADMIN_REFRESH_COOKIE,
  ADMIN_REFRESH_MAX_AGE_SECONDS,
  ADMIN_TOKEN_COOKIE,
  adminCookieOptions,
} from "@/lib/auth-cookie"

type CookieOrigin = { protocol: string; hostname: string }

export function setAdminSessionCookies(
  res: NextResponse,
  origin: CookieOrigin,
  tokens: { accessToken: string; refreshToken: string }
): void {
  res.cookies.set(
    ADMIN_TOKEN_COOKIE,
    tokens.accessToken,
    adminCookieOptions(origin.protocol, origin.hostname, ADMIN_ACCESS_MAX_AGE_SECONDS)
  )
  res.cookies.set(
    ADMIN_REFRESH_COOKIE,
    tokens.refreshToken,
    adminCookieOptions(
      origin.protocol,
      origin.hostname,
      ADMIN_REFRESH_MAX_AGE_SECONDS
    )
  )
}

export function clearAdminSessionCookies(
  res: NextResponse,
  origin: CookieOrigin
): void {
  res.cookies.set(
    ADMIN_TOKEN_COOKIE,
    "",
    adminCookieOptions(origin.protocol, origin.hostname, 0)
  )
  res.cookies.set(
    ADMIN_REFRESH_COOKIE,
    "",
    adminCookieOptions(origin.protocol, origin.hostname, 0)
  )
}

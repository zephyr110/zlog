import { describe, expect, it } from "vitest"
import {
  ADMIN_ACCESS_MAX_AGE_SECONDS,
  ADMIN_REFRESH_COOKIE,
  ADMIN_REFRESH_MAX_AGE_SECONDS,
  ADMIN_TOKEN_COOKIE,
  adminCookieOptions,
  isLoopbackHost,
} from "@/lib/auth-cookie"

describe("adminCookieOptions", () => {
  it("sets HttpOnly, SameSite=Lax and root path", () => {
    const opts = adminCookieOptions("https:", "zephyr110.vercel.app", 60)
    expect(opts.httpOnly).toBe(true)
    expect(opts.sameSite).toBe("lax")
    expect(opts.path).toBe("/")
  })

  it("sets Secure on https regardless of host", () => {
    expect(adminCookieOptions("https:", "zephyr110.vercel.app", 60).secure).toBe(true)
    expect(adminCookieOptions("https:", "localhost", 60).secure).toBe(true)
  })

  it("sets Secure on loopback hosts over plain http (desktop / local dev)", () => {
    expect(adminCookieOptions("http:", "127.0.0.1", 60).secure).toBe(true)
    expect(adminCookieOptions("http:", "localhost", 60).secure).toBe(true)
    expect(adminCookieOptions("http:", "::1", 60).secure).toBe(true)
  })

  it("leaves Secure off for non-loopback http hosts", () => {
    expect(adminCookieOptions("http:", "192.168.1.10", 60).secure).toBe(false)
    expect(adminCookieOptions("http:", "blog.example.com", 60).secure).toBe(false)
  })

  it("uses the caller-supplied max-age", () => {
    expect(
      adminCookieOptions("https:", "x.com", ADMIN_ACCESS_MAX_AGE_SECONDS).maxAge
    ).toBe(15 * 60)
    expect(
      adminCookieOptions("https:", "x.com", ADMIN_REFRESH_MAX_AGE_SECONDS).maxAge
    ).toBe(7 * 24 * 60 * 60)
    expect(adminCookieOptions("https:", "x.com", 0).maxAge).toBe(0)
  })
})

describe("isLoopbackHost", () => {
  it("matches localhost and loopback IPs", () => {
    expect(isLoopbackHost("localhost")).toBe(true)
    expect(isLoopbackHost("127.0.0.1")).toBe(true)
    expect(isLoopbackHost("::1")).toBe(true)
  })

  it("rejects other hosts", () => {
    expect(isLoopbackHost("example.com")).toBe(false)
    expect(isLoopbackHost("127.0.0.2")).toBe(false)
    expect(isLoopbackHost("")).toBe(false)
  })
})

describe("admin session cookie names and lifetimes", () => {
  it("keeps the historical access cookie name (proxy/desktop depend on it)", () => {
    expect(ADMIN_TOKEN_COOKIE).toBe("blog-admin-token")
  })

  it("uses a separate refresh cookie", () => {
    expect(ADMIN_REFRESH_COOKIE).toBe("blog-admin-refresh")
  })

  it("keeps cookie max-ages in lockstep with the token lifetimes", () => {
    expect(ADMIN_ACCESS_MAX_AGE_SECONDS).toBe(15 * 60)
    expect(ADMIN_REFRESH_MAX_AGE_SECONDS).toBe(7 * 24 * 60 * 60)
  })
})

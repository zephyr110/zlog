import { describe, expect, it } from "vitest"
import { optionalHttpUrl, optionalImageUrl } from "@/lib/url-validation"

describe("optionalHttpUrl", () => {
  it("接受空串（可选字段的清除语义）", () => {
    expect(optionalHttpUrl.safeParse("").success).toBe(true)
  })

  it("接受 http/https URL", () => {
    expect(optionalHttpUrl.safeParse("https://github.com/zephyr110/zlog").success).toBe(true)
    expect(optionalHttpUrl.safeParse("http://localhost:3000/x").success).toBe(true)
  })

  it("拒绝 javascript: / data: / 相对路径", () => {
    expect(optionalHttpUrl.safeParse("javascript:alert(1)").success).toBe(false)
    expect(optionalHttpUrl.safeParse("data:text/html,x").success).toBe(false)
    expect(optionalHttpUrl.safeParse("/relative/path").success).toBe(false)
    expect(optionalHttpUrl.safeParse("ftp://example.com").success).toBe(false)
  })

  it("拒绝超长（>300）", () => {
    expect(optionalHttpUrl.safeParse(`https://e.com/${"a".repeat(300)}`).success).toBe(false)
  })
})

describe("optionalImageUrl", () => {
  it("接受空串、http(s) 与站内路径（桌面端媒体库 /api/media/…）", () => {
    expect(optionalImageUrl.safeParse("").success).toBe(true)
    expect(optionalImageUrl.safeParse("https://cdn.jsdelivr.net/gh/x/y.png").success).toBe(true)
    expect(optionalImageUrl.safeParse("/api/media/1735000000000-cover.webp").success).toBe(true)
    expect(optionalImageUrl.safeParse("/images/logo.png").success).toBe(true)
  })

  it("拒绝协议相对 URL、危险协议、无前导斜杠与超长（>500）", () => {
    expect(optionalImageUrl.safeParse("//evil.com/x.png").success).toBe(false)
    expect(optionalImageUrl.safeParse("/\\evil.com/x.png").success).toBe(false)
    expect(optionalImageUrl.safeParse("/\t/evil.com/x.png").success).toBe(false)
    expect(optionalImageUrl.safeParse("/\n/evil.com/x.png").success).toBe(false)
    expect(optionalImageUrl.safeParse("javascript:alert(1)").success).toBe(false)
    expect(optionalImageUrl.safeParse("data:image/png;base64,AAAA").success).toBe(false)
    expect(optionalImageUrl.safeParse("api/media/x.webp").success).toBe(false)
    expect(optionalImageUrl.safeParse("ftp://example.com/x.png").success).toBe(false)
    expect(optionalImageUrl.safeParse(`/${"a".repeat(500)}`).success).toBe(false)
  })
})

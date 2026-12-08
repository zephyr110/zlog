import { describe, expect, it } from "vitest"
import { slugifyHeading } from "@/lib/slug"

describe("slugifyHeading", () => {
  it("keeps the old ASCII slug shape", () => {
    expect(slugifyHeading("Hello World")).toBe("hello-world")
    expect(slugifyHeading("What's New in 2026?")).toBe("whats-new-in-2026")
  })

  it("keeps CJK characters instead of stripping them", () => {
    expect(slugifyHeading("部署指南")).toBe("部署指南")
    expect(slugifyHeading("配置 Next.js 项目")).toBe("配置-nextjs-项目")
  })

  it("collapses whitespace and hyphen runs and trims edges", () => {
    expect(slugifyHeading("  A -- B  ")).toBe("a-b")
  })

  it("returns an empty string when nothing linkable remains", () => {
    expect(slugifyHeading("✨ ?!")).toBe("")
  })
})

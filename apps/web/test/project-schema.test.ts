import { describe, expect, it } from "vitest"
import { projectCreateSchema, projectUpdateSchema } from "@/lib/project-schema"

describe("projectCreateSchema", () => {
  it("接受桌面端媒体库的站内封面路径与 https 外链", () => {
    expect(
      projectCreateSchema.safeParse({
        title: "Zlog",
        cover: "/api/media/1735000000000-cover.webp",
      }).success
    ).toBe(true)
    expect(
      projectCreateSchema.safeParse({
        title: "Zlog",
        cover: "https://cdn.jsdelivr.net/gh/x/y.png",
      }).success
    ).toBe(true)
  })

  it("拒绝协议相对、反斜杠/控制字符与危险协议的封面", () => {
    const bad = [
      "//evil.com/x.png",
      "/\\evil.com/x.png",
      "/\t/evil.com/x.png",
      "/\n/evil.com/x.png",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "api/media/x.webp",
    ]
    for (const cover of bad) {
      expect(
        projectCreateSchema.safeParse({ title: "Zlog", cover }).success,
        cover
      ).toBe(false)
    }
  })

  it("repoUrl / demoUrl 仍只接受空串或 http(s)", () => {
    expect(
      projectCreateSchema.safeParse({
        title: "Zlog",
        repoUrl: "https://github.com/a/b",
        demoUrl: "",
      }).success
    ).toBe(true)
    expect(
      projectCreateSchema.safeParse({ title: "Zlog", repoUrl: "/api/media/x" }).success
    ).toBe(false)
    expect(
      projectCreateSchema.safeParse({ title: "Zlog", demoUrl: "javascript:alert(1)" }).success
    ).toBe(false)
  })

  it("标题必填且 trim 后非空", () => {
    expect(projectCreateSchema.safeParse({ title: "  " }).success).toBe(false)
    expect(projectCreateSchema.safeParse({}).success).toBe(false)
    expect(projectCreateSchema.safeParse({ title: " Zlog " }).data?.title).toBe("Zlog")
  })
})

describe("projectUpdateSchema", () => {
  it("允许只提交部分字段（如仅 visible）", () => {
    expect(projectUpdateSchema.safeParse({ visible: false }).success).toBe(true)
  })

  it("部分更新同样校验封面与 URL", () => {
    expect(projectUpdateSchema.safeParse({ cover: "/api/media/1-cover.webp" }).success).toBe(true)
    expect(projectUpdateSchema.safeParse({ cover: "//evil.com/x.png" }).success).toBe(false)
    expect(projectUpdateSchema.safeParse({ repoUrl: "not-a-url" }).success).toBe(false)
  })
})

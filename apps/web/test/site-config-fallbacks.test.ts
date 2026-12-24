import { describe, it, expect, vi, beforeEach } from "vitest"
import type { SiteSettingsRecord } from "@zlog/database"
import { getSiteConfig } from "@/lib/get-site-config"

// get-site-config 在模块级调用 unstable_cache，且内部调用 getSiteSettings。
// 两个 mock 工厂会被提升到 import 之上，可控状态用 vi.hoisted 提前声明。
const state = vi.hoisted(() => ({
  // 用例 1：DB 里的完整行（13 字段，含配色与 Wrapped 用户名）。
  record: null as SiteSettingsRecord | null,
  // 用例 2：模拟跨部署遗留的旧缓存条目（缺 baseColor/themeColor）。
  staleCache: null as Record<string, unknown> | null,
}))

vi.mock("@zlog/database", () => ({
  getSiteSettings: vi.fn(async () => state.record),
}))

// unstable_cache 替换为：staleCache 有值（旧部署写进 Data Cache 的条目）
// 就直接返回；否则透传真实 loadCachedConfig（内部读 mock 的 getSiteSettings）。
vi.mock("next/cache", () => ({
  unstable_cache: (fn: unknown) => async () =>
    state.staleCache ?? (fn as () => Promise<unknown>)(),
}))

const fullRow: SiteSettingsRecord = {
  name: "Zlog",
  title: "Zlog",
  description: "desc",
  authorName: "Admin",
  logoUrl: "",
  logoInvertDark: false,
  githubUrl: "",
  twitterUrl: "",
  gitWrappedUsername: "octocat",
  commentEnabled: true,
  projectsEnabled: false,
  aiEnabled: true,
  baseColor: "slate",
  themeColor: "blue",
  aboutContent: "自定义中文正文",
  aboutContentEn: "Custom English copy",
  navCategories: null,
}

beforeEach(() => {
  state.record = null
  state.staleCache = null
})

describe("getSiteConfig：缓存链路的新增字段", () => {
  it("DB 行的 baseColor/themeColor 经 loadCachedConfig 透传后原样读出", async () => {
    state.record = fullRow
    const config = await getSiteConfig()
    expect(config.baseColor).toBe("slate")
    expect(config.themeColor).toBe("blue")
  })

  it("DB 行的 About 正文经 loadCachedConfig 透传后原样读出", async () => {
    state.record = fullRow
    const config = await getSiteConfig()
    expect(config.aboutContent).toBe("自定义中文正文")
    expect(config.aboutContentEn).toBe("Custom English copy")
  })

  it("DB 行的 gitWrappedUsername 经 loadCachedConfig 透传后原样读出", async () => {
    state.record = fullRow
    const config = await getSiteConfig()
    expect(config.gitWrappedUsername).toBe("octocat")
  })

  it("DB 行的 aiEnabled 经 loadCachedConfig 透传后原样读出", async () => {
    state.record = fullRow
    const config = await getSiteConfig()
    expect(config.aiEnabled).toBe(true)
  })

  it("nav_categories 为 NULL → 内置分类（未自定义）", async () => {
    state.record = fullRow
    const config = await getSiteConfig()
    expect(config.navCategoriesCustomized).toBe(false)
    expect(config.navCategories.length).toBeGreaterThan(0)
    expect(config.navCategories[0].key).toBe("frontend")
  })

  it("自定义分类（含空数组）透传并标记 customized", async () => {
    const custom = [
      {
        key: "web",
        labelZh: "网页",
        labelEn: "Web",
        descZh: "",
        descEn: "",
        icon: "globe",
      },
    ]
    state.record = { ...fullRow, navCategories: custom }
    let config = await getSiteConfig()
    expect(config.navCategoriesCustomized).toBe(true)
    expect(config.navCategories).toEqual(custom)

    state.record = { ...fullRow, navCategories: [] }
    config = await getSiteConfig()
    expect(config.navCategoriesCustomized).toBe(true)
    expect(config.navCategories).toEqual([])
  })

  it("旧缓存条目缺新字段 → ?? 兜底（不得渲染 undefined）", async () => {
    // 先按当前版本完整读一次拿缓存对象的真实形状（cachedLoad 不产出
    // siteUrl/ogImage），再剥掉旧部署写入 Data Cache 时没有的字段。
    state.record = fullRow
    const current = await getSiteConfig()
    const stale: Record<string, unknown> = { ...current }
    delete stale.baseColor
    delete stale.themeColor
    delete stale.aboutContent
    delete stale.aboutContentEn
    delete stale.gitWrappedUsername
    delete stale.navCategories
    delete stale.navCategoriesCustomized
    delete stale.aiEnabled
    delete stale.siteUrl
    delete stale.ogImage

    state.staleCache = stale
    const config = await getSiteConfig()
    expect(config.aiEnabled).toBe(false)
    expect(config.baseColor).toBe("neutral")
    expect(config.themeColor).toBe("default")
    expect(config.aboutContent).toBe("")
    expect(config.aboutContentEn).toBe("")
    expect(config.gitWrappedUsername).toBe("zephyr110")
    expect(config.navCategoriesCustomized).toBe(false)
    expect(config.navCategories[0].key).toBe("frontend")
  })
})

import { describe, it, expect, vi } from "vitest"
import type { SiteSettingsRecord } from "@zlog/database"
import {
  CATEGORY_DESC_MAX,
  CATEGORY_KEY_MAX,
  CATEGORY_KEY_RE,
  CATEGORY_LABEL_MAX,
  CATEGORY_MAX_COUNT,
  DEFAULT_NAV_CATEGORIES,
  findCategoryDef,
  getCategoryLabel,
  localizedCategoryDesc,
  localizedCategoryLabel,
  resolveCategory,
  slugifyCategoryKey,
  type NavCategoryDef,
} from "@/lib/categories"
import {
  CATEGORY_ICON_NAMES,
  CATEGORY_ICONS,
  DEFAULT_CATEGORY_ICON,
  getCategoryIcon,
  isCategoryIconName,
} from "@/lib/category-icons"
import { siteConfigFromRow, toSettingsDto } from "@/lib/get-site-config"
import { updateSchema } from "@/lib/site-settings-schema"

// get-site-config 在模块级调用 unstable_cache —— 测试里透传为恒等函数。
vi.mock("next/cache", () => ({
  unstable_cache: (fn: unknown) => fn,
}))

function category(overrides: Partial<NavCategoryDef> = {}): NavCategoryDef {
  return {
    key: "frontend",
    labelZh: "前端开发",
    labelEn: "Frontend",
    descZh: "",
    descEn: "",
    icon: "monitor",
    ...overrides,
  }
}

function row(overrides: Partial<SiteSettingsRecord> = {}): SiteSettingsRecord {
  return {
    name: "Zlog",
    title: "Zlog",
    description: "",
    authorName: "Admin",
    logoUrl: "",
    logoInvertDark: false,
    githubUrl: "",
    twitterUrl: "",
    gitWrappedUsername: "zephyr110",
    commentEnabled: true,
    projectsEnabled: false,
    aiEnabled: false,
    baseColor: "neutral",
    themeColor: "default",
    aboutContent: "",
    aboutContentEn: "",
    navCategories: null,
    ...overrides,
  }
}

describe("内置分类", () => {
  it("保持历史 key 与顺序（无自定义配置时的旧行为）", () => {
    expect(DEFAULT_NAV_CATEGORIES.map((c) => c.key)).toEqual([
      "frontend",
      "backend",
      "automator",
      "components",
      "gear",
      "miniprogram",
      "summary",
    ])
  })

  it("每个内置项都有合法 key、双语名称与白名单图标", () => {
    for (const def of DEFAULT_NAV_CATEGORIES) {
      expect(def.key).toMatch(CATEGORY_KEY_RE)
      expect(def.labelZh.length).toBeGreaterThan(0)
      expect(def.labelEn.length).toBeGreaterThan(0)
      expect(isCategoryIconName(def.icon)).toBe(true)
    }
  })
})

describe("resolveCategory", () => {
  it("按标签前缀归组，且大小写不敏感", () => {
    expect(resolveCategory("frontend-react")).toBe("frontend")
    expect(resolveCategory("frontend")).toBe("frontend")
    expect(resolveCategory("Frontend-React")).toBe("frontend")
  })

  it("只有连字符边界才算前缀；未知标签原样返回", () => {
    expect(resolveCategory("frontendly")).toBe("frontendly")
    expect(resolveCategory("misc")).toBe("misc")
  })

  it("自定义 key 重叠时更长的 key 优先", () => {
    const defs = [
      category({ key: "dev", labelZh: "开发", labelEn: "Dev" }),
      category({ key: "devops", labelZh: "运维", labelEn: "DevOps" }),
    ]
    expect(resolveCategory("devops-ci", defs)).toBe("devops")
    expect(resolveCategory("dev-tools", defs)).toBe("dev")
    expect(resolveCategory("dev", defs)).toBe("dev")
  })

  it("自定义列表是权威列表：不再命中未配置的内置 key", () => {
    const defs = [category({ key: "web" })]
    expect(resolveCategory("frontend-react", defs)).toBe("frontend-react")
    expect(resolveCategory("web-vue", defs)).toBe("web")
  })
})

describe("分类文案", () => {
  it("按语言取名称/描述，缺失时回退另一种语言或 key", () => {
    expect(localizedCategoryLabel(category(), "zh")).toBe("前端开发")
    expect(localizedCategoryLabel(category(), "en")).toBe("Frontend")
    expect(
      localizedCategoryLabel(category({ labelEn: "" }), "en")
    ).toBe("前端开发")
    expect(
      localizedCategoryLabel(
        category({ labelZh: "", labelEn: "" }),
        "en"
      )
    ).toBe("frontend")
    expect(
      localizedCategoryDesc(
        category({ descZh: "中文描述", descEn: "" }),
        "en"
      )
    ).toBe("中文描述")
  })

  it("getCategoryLabel：自定义 → 内置 → 原始 key", () => {
    const defs = [
      category({ key: "web", labelZh: "网页", labelEn: "Web" }),
    ]
    expect(getCategoryLabel("web", "zh", defs)).toBe("网页")
    // 自定义列表里没有的内置 key，仍能给出历史名称。
    expect(getCategoryLabel("frontend", "zh", defs)).toBe("前端")
    expect(getCategoryLabel("unknown-key", "zh", defs)).toBe("unknown-key")
  })

  it("findCategoryDef 按 key 精确查找", () => {
    expect(findCategoryDef("frontend", DEFAULT_NAV_CATEGORIES)?.labelEn).toBe(
      "Frontend"
    )
    expect(findCategoryDef("web", DEFAULT_NAV_CATEGORIES)).toBeUndefined()
  })
})

describe("slugifyCategoryKey", () => {
  it("英文名生成合法 key", () => {
    expect(slugifyCategoryKey("Frontend Dev")).toBe("frontend-dev")
    expect(slugifyCategoryKey("  React / Vue  ")).toBe("react-vue")
    expect(slugifyCategoryKey("Café & Bar")).toBe("cafe-bar")
    expect(slugifyCategoryKey("C++")).toBe("c")
    expect(slugifyCategoryKey("")).toBe("")
    expect(slugifyCategoryKey("纯中文")).toBe("")
  })

  it("输出始终满足 key 规则且不超过长度上限", () => {
    const long = slugifyCategoryKey("a".repeat(31) + " b")
    expect(long.length).toBeLessThanOrEqual(CATEGORY_KEY_MAX)
    expect(long.endsWith("-")).toBe(false)
    expect(long).toMatch(CATEGORY_KEY_RE)
    expect(slugifyCategoryKey("a".repeat(40))).toHaveLength(CATEGORY_KEY_MAX)
  })
})

describe("图标白名单", () => {
  it("包含大模型/编码图标行（含 cpu-ai），且总数仍是 8 列的整行", () => {
    for (const name of [
      "cpu-ai",
      "brain-circuit",
      "sparkles",
      "message-square-code",
      "code-xml",
      "braces",
      "git-branch",
      "bug",
    ]) {
      expect(isCategoryIconName(name), name).toBe(true)
    }
    // 对话框是 8 列网格，方向键按 8 取模移动；多一个少一个都会让上下键错位。
    expect(CATEGORY_ICON_NAMES.length % 8).toBe(0)
  })

  it("未知/缺失名字回退 file-text，不抛错", () => {
    expect(isCategoryIconName("monitor")).toBe(true)
    expect(isCategoryIconName("not-a-real-icon")).toBe(false)
    expect(isCategoryIconName(null)).toBe(false)
    expect(getCategoryIcon("not-a-real-icon")).toBe(
      CATEGORY_ICONS[DEFAULT_CATEGORY_ICON]
    )
    expect(getCategoryIcon(undefined)).toBe(CATEGORY_ICONS[DEFAULT_CATEGORY_ICON])
  })
})

describe("updateSchema：导航分类校验（400 路径）", () => {
  it("接受合法列表、空列表与 null（恢复内置）", () => {
    expect(
      updateSchema.safeParse({ navCategories: [category()] }).success
    ).toBe(true)
    expect(updateSchema.safeParse({ navCategories: [] }).success).toBe(true)
    expect(updateSchema.safeParse({ navCategories: null }).success).toBe(true)
    expect(updateSchema.safeParse({}).success).toBe(true)
  })

  it("保存时 trim 名称", () => {
    const parsed = updateSchema.safeParse({
      navCategories: [
        category({ labelZh: "  前端开发  ", labelEn: "  Frontend  " }),
      ],
    })
    expect(parsed.success && parsed.data.navCategories?.[0].labelZh).toBe(
      "前端开发"
    )
    expect(parsed.success && parsed.data.navCategories?.[0].labelEn).toBe(
      "Frontend"
    )
  })

  it("拒绝非法 key 与重复 key", () => {
    for (const bad of ["Frontend", "-a", "a-", "a--b", "a b", "a".repeat(33)]) {
      expect(
        updateSchema.safeParse({
          navCategories: [category({ key: bad })],
        }).success,
        bad
      ).toBe(false)
    }
    expect(
      updateSchema.safeParse({
        navCategories: [category(), category({ key: "frontend" })],
      }).success
    ).toBe(false)
  })

  it("拒绝空名称、超长文案与未知图标", () => {
    expect(
      updateSchema.safeParse({
        navCategories: [category({ labelZh: "  " })],
      }).success
    ).toBe(false)
    expect(
      updateSchema.safeParse({
        navCategories: [category({ labelEn: "x".repeat(CATEGORY_LABEL_MAX + 1) })],
      }).success
    ).toBe(false)
    expect(
      updateSchema.safeParse({
        navCategories: [category({ descZh: "x".repeat(CATEGORY_DESC_MAX + 1) })],
      }).success
    ).toBe(false)
    expect(
      updateSchema.safeParse({
        navCategories: [category({ icon: "not-a-real-icon" })],
      }).success
    ).toBe(false)
  })

  it("最多 20 个分类", () => {
    const make = (n: number) =>
      Array.from({ length: n }, (_, i) => category({ key: `c${i}` }))
    expect(
      updateSchema.safeParse({
        navCategories: make(CATEGORY_MAX_COUNT),
      }).success
    ).toBe(true)
    expect(
      updateSchema.safeParse({
        navCategories: make(CATEGORY_MAX_COUNT + 1),
      }).success
    ).toBe(false)
  })
})

describe("siteConfigFromRow：导航分类语义", () => {
  it("无行 / null 列 → 内置分类，未自定义", () => {
    for (const input of [null, row()]) {
      const config = siteConfigFromRow(input)
      expect(config.navCategoriesCustomized).toBe(false)
      expect(config.navCategories.map((c) => c.key)).toEqual(
        DEFAULT_NAV_CATEGORIES.map((c) => c.key)
      )
      expect(toSettingsDto(config).navCategories).toBeNull()
    }
  })

  it("数组（含空数组）→ 自定义并原样透传", () => {
    const custom = [category({ key: "web", icon: "globe" })]
    const withCustom = siteConfigFromRow(row({ navCategories: custom }))
    expect(withCustom.navCategoriesCustomized).toBe(true)
    expect(withCustom.navCategories).toEqual(custom)
    expect(toSettingsDto(withCustom).navCategories).toEqual(custom)

    const empty = siteConfigFromRow(row({ navCategories: [] }))
    expect(empty.navCategoriesCustomized).toBe(true)
    expect(empty.navCategories).toEqual([])
    expect(toSettingsDto(empty).navCategories).toEqual([])
  })
})

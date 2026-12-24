import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const src = readFileSync(join(__dirname, "../src/site-settings.ts"), "utf8")

// 这些断言校验的是「新表默认值 + 部分更新」两个不变量：
// - DDL 默认值决定首次插入时未提供列的值；
// - upsert 只写补丁里出现的列，SET 子句由列名动态拼出，避免整行覆盖
//   并发面板刚写过的列。
const dynamicSet = /`\$\{column\} = excluded\.\$\{column\}`/

describe("site settings invert default", () => {
  it("fresh tables default logo_invert_dark to off (colorful built-in mark)", () => {
    expect(src).toMatch(/logo_invert_dark INTEGER NOT NULL DEFAULT 0/)
    expect(src).toMatch(
      /patch\.logoInvertDark !== undefined\)\s*\n\s*add\("logo_invert_dark", patch\.logoInvertDark \? 1 : 0\)/
    )
  })
})

describe("projects showcase default", () => {
  it("fresh tables default projects_enabled to off (no empty public page)", () => {
    expect(src).toMatch(/projects_enabled INTEGER NOT NULL DEFAULT 0/)
    expect(src).toMatch(
      /patch\.projectsEnabled !== undefined\)\s*\n\s*add\("projects_enabled", patch\.projectsEnabled \? 1 : 0\)/
    )
  })
})

describe("ai radar default", () => {
  it("fresh tables default ai_enabled to off (no public /ai page or cron work)", () => {
    expect(src).toMatch(/ai_enabled INTEGER NOT NULL DEFAULT 0/)
    expect(src).toMatch(
      /patch\.aiEnabled !== undefined\) add\("ai_enabled", patch\.aiEnabled \? 1 : 0\)/
    )
  })
})

describe("about content default", () => {
  it("fresh tables default about content to empty (front end falls back to i18n)", () => {
    expect(src).toMatch(/\n {2}about_content TEXT NOT NULL DEFAULT '',/)
    expect(src).toMatch(/\n {2}about_content_en TEXT NOT NULL DEFAULT '',/)
    expect(src).toMatch(
      /patch\.aboutContent !== undefined\)\s*\n\s*add\("about_content", patch\.aboutContent\)/
    )
    expect(src).toMatch(
      /patch\.aboutContentEn !== undefined\)\s*\n\s*add\("about_content_en", patch\.aboutContentEn\)/
    )
    expect(src).toMatch(dynamicSet)
  })
})

describe("github wrapped username default", () => {
  it("fresh tables keep the historical zephyr110 card; upsert writes only patched columns", () => {
    expect(src).toMatch(
      /\n {2}git_wrapped_username TEXT NOT NULL DEFAULT 'zephyr110',/
    )
    expect(src).toMatch(
      /patch\.gitWrappedUsername !== undefined\)\s*\n\s*add\("git_wrapped_username", patch\.gitWrappedUsername\)/
    )
    // 返回落库后的真实行，而非内存中的补丁。
    expect(src).toMatch(/const saved = await getSiteSettings\(\)/)
  })
})

describe("nav categories default", () => {
  it("fresh tables store an empty string (= built-in list); upsert keeps null semantics", () => {
    expect(src).toMatch(/\n {2}nav_categories TEXT NOT NULL DEFAULT '',/)
    expect(src).toMatch(/patch\.navCategories !== undefined/)
    // 显式 null（恢复内置）写空串；undefined 则完全不动该列。
    expect(src).toMatch(
      /patch\.navCategories \? JSON\.stringify\(patch\.navCategories\) : ""/
    )
    expect(src).toMatch(dynamicSet)
  })
})

describe("theme colors default", () => {
  it("fresh tables default base_color/theme_color to neutral/default", () => {
    expect(src).toMatch(/\n {2}base_color TEXT NOT NULL DEFAULT 'neutral',/)
    expect(src).toMatch(/\n {2}theme_color TEXT NOT NULL DEFAULT 'default',/)
  })

  it("upsert 只写补丁列，读取仍兜底旧行缺列/NULL", () => {
    expect(src).toMatch(/ADD COLUMN base_color TEXT NOT NULL DEFAULT 'neutral'/)
    expect(src).toMatch(/ADD COLUMN theme_color TEXT NOT NULL DEFAULT 'default'/)
    expect(src).toMatch(
      /patch\.baseColor !== undefined\) add\("base_color", patch\.baseColor\)/
    )
    expect(src).toMatch(
      /patch\.themeColor !== undefined\) add\("theme_color", patch\.themeColor\)/
    )
    expect(src).toMatch(/row\.base_color \?\? "neutral"/)
    expect(src).toMatch(/row\.theme_color \?\? "default"/)
    expect(src).toMatch(dynamicSet)
  })
})

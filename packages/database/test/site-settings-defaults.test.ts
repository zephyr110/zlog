import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const src = readFileSync(join(__dirname, "../src/site-settings.ts"), "utf8")

describe("site settings invert default", () => {
  it("fresh tables default logo_invert_dark to off (colorful built-in mark)", () => {
    expect(src).toMatch(/logo_invert_dark INTEGER NOT NULL DEFAULT 0/)
    expect(src).toMatch(
      /logoInvertDark: patch\.logoInvertDark \?\? existing\?\.logoInvertDark \?\? false/
    )
  })
})

describe("projects showcase default", () => {
  it("fresh tables default projects_enabled to off (no empty public page)", () => {
    expect(src).toMatch(/projects_enabled INTEGER NOT NULL DEFAULT 0/)
    expect(src).toMatch(
      /projectsEnabled: patch\.projectsEnabled \?\? existing\?\.projectsEnabled \?\? false/
    )
  })
})

describe("about content default", () => {
  it("fresh tables default about content to empty (front end falls back to i18n)", () => {
    expect(src).toMatch(/\n {2}about_content TEXT NOT NULL DEFAULT '',/)
    expect(src).toMatch(/\n {2}about_content_en TEXT NOT NULL DEFAULT '',/)
    expect(src).toMatch(
      /aboutContent: patch\.aboutContent \?\? existing\?\.aboutContent \?\? ""/
    )
    expect(src).toMatch(
      /aboutContentEn: patch\.aboutContentEn \?\? existing\?\.aboutContentEn \?\? ""/
    )
    expect(src).toMatch(/about_content = excluded\.about_content,/)
    expect(src).toMatch(/about_content_en = excluded\.about_content_en,/)
  })
})

describe("github wrapped username default", () => {
  it("fresh tables keep the historical zephyr110 card; upsert merges partial patches", () => {
    expect(src).toMatch(
      /\n {2}git_wrapped_username TEXT NOT NULL DEFAULT 'zephyr110',/
    )
    expect(src).toMatch(
      /gitWrappedUsername:\s*\n\s*patch\.gitWrappedUsername \?\? existing\?\.gitWrappedUsername \?\? "zephyr110"/
    )
    expect(src).toMatch(/git_wrapped_username = excluded\.git_wrapped_username,/)
  })
})

describe("nav categories default", () => {
  it("fresh tables store an empty string (= built-in list); upsert keeps null semantics", () => {
    expect(src).toMatch(/\n {2}nav_categories TEXT NOT NULL DEFAULT '',/)
    expect(src).toMatch(/patch\.navCategories !== undefined/)
    expect(src).toMatch(/existing\?\.navCategories \?\? null/)
    expect(src).toMatch(/JSON\.stringify\(next\.navCategories\) : ""/)
    expect(src).toMatch(/nav_categories = excluded\.nav_categories,/)
  })
})

describe("theme colors default", () => {
  it("fresh tables default base_color/theme_color to neutral/default", () => {
    expect(src).toMatch(/\n {2}base_color TEXT NOT NULL DEFAULT 'neutral',/)
    expect(src).toMatch(/\n {2}theme_color TEXT NOT NULL DEFAULT 'default',/)
  })

  it("upsert 局部合并链与旧行缺列/NULL 兜底", () => {
    expect(src).toMatch(/ADD COLUMN base_color TEXT NOT NULL DEFAULT 'neutral'/)
    expect(src).toMatch(/ADD COLUMN theme_color TEXT NOT NULL DEFAULT 'default'/)
    expect(src).toMatch(
      /baseColor: patch\.baseColor \?\? existing\?\.baseColor \?\? "neutral"/
    )
    expect(src).toMatch(
      /themeColor: patch\.themeColor \?\? existing\?\.themeColor \?\? "default"/
    )
    expect(src).toMatch(/row\.base_color \?\? "neutral"/)
    expect(src).toMatch(/row\.theme_color \?\? "default"/)
    expect(src).toMatch(/base_color = excluded\.base_color,/)
    expect(src).toMatch(/theme_color = excluded\.theme_color,/)
  })
})

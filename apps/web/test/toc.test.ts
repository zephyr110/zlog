import { describe, expect, it } from "vitest"
import {
  extractTocHeadings,
  resolveActiveHeadingId,
  type TocHeading,
} from "@/lib/toc"

describe("extractTocHeadings", () => {
  it("collects h2/h3 only and dedupes repeated slugs", () => {
    const md = [
      "# Title",
      "## Intro",
      "### Details",
      "#### Skipped",
      "## Intro",
    ].join("\n")
    expect(extractTocHeadings(md)).toEqual([
      { id: "intro", text: "Intro", level: 2 },
      { id: "details", text: "Details", level: 3 },
      { id: "intro-2", text: "Intro", level: 2 },
    ])
  })

  it("strips inline markdown and closing hashes", () => {
    const md = "## Use `useState` with **bold** [link](https://x.dev) ##"
    expect(extractTocHeadings(md)[0]).toEqual({
      id: "use-usestate-with-bold-link",
      text: "Use useState with bold link",
      level: 2,
    })
  })

  it("ignores headings inside fenced code blocks", () => {
    const md = [
      "```md",
      "## Not a heading",
      "```",
      "## Real",
      "~~~",
      "### Also not",
      "~~~",
      "### Real child",
    ].join("\n")
    expect(extractTocHeadings(md).map((h) => h.text)).toEqual([
      "Real",
      "Real child",
    ])
  })

  it("keeps CJK headings and falls back to section for symbol-only text", () => {
    expect(extractTocHeadings("## 部署指南\n### ???")).toEqual([
      { id: "部署指南", text: "部署指南", level: 2 },
      { id: "section", text: "???", level: 3 },
    ])
  })
})

describe("resolveActiveHeadingId", () => {
  const headings: TocHeading[] = [
    { id: "a", text: "A", level: 2 },
    { id: "b", text: "B", level: 2 },
    { id: "c", text: "C", level: 3 },
  ]

  it("returns null for an empty outline", () => {
    expect(resolveActiveHeadingId([], () => 0)).toBeNull()
  })

  it("falls back to the first heading when all are below the fold", () => {
    expect(resolveActiveHeadingId(headings, () => 400)).toBe("a")
  })

  it("selects the last heading at or above the threshold", () => {
    const tops: Record<string, number | null> = { a: -300, b: 120, c: 300 }
    expect(resolveActiveHeadingId(headings, (id) => tops[id])).toBe("b")
  })

  it("skips headings whose element is missing", () => {
    const tops: Record<string, number | null> = { a: -10, b: null, c: 100 }
    expect(resolveActiveHeadingId(headings, (id) => tops[id])).toBe("c")
  })

  it("honours a custom threshold", () => {
    const tops: Record<string, number | null> = { a: 0, b: 90, c: 120 }
    expect(resolveActiveHeadingId(headings, (id) => tops[id], 100)).toBe("b")
  })
})

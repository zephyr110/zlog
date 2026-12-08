import { slugifyHeading } from "@/lib/slug"

export type TocHeading = { id: string; text: string; level: 2 | 3 }

/** 从已渲染正文收集 h2/h3，并就地补齐/去重 id。
 *  直接读 DOM 而不是再解析一遍 MDX，目录锚点与页内标题天然一致；
 *  中文标题的旧 slug 为空、重复标题会撞 id，都在这里修好。 */
export function collectTocHeadings(root: ParentNode): TocHeading[] {
  const used = new Set<string>()
  const headings: TocHeading[] = []

  for (const el of Array.from(
    root.querySelectorAll<HTMLHeadingElement>("h2, h3")
  )) {
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim()
    if (!text) continue

    const base = el.id || slugifyHeading(text) || "section"
    let id = base
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`
    used.add(id)

    if (el.id !== id) {
      el.id = id
      el.querySelector<HTMLAnchorElement>('a[href^="#"]')?.setAttribute(
        "href",
        `#${id}`
      )
    }

    headings.push({ id, text, level: el.tagName === "H2" ? 2 : 3 })
  }

  return headings
}

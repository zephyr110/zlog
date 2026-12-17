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

/** 滚动位置的当前小节：最后一个越过阈值线的标题；都在线下时取第一个。 */
export function resolveActiveHeadingId(
  headings: TocHeading[],
  getTop: (id: string) => number | null,
  threshold = 140
): string | null {
  let current = headings[0]?.id ?? null
  for (const heading of headings) {
    const top = getTop(heading.id)
    if (top !== null && top <= threshold) current = heading.id
  }
  return current
}

function headingText(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*\s][^*]*?)\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}

/** 从原始 Markdown 提取 h2/h3，供首帧 SSR 渲染目录
 *  （水合后目录才出现会把正文横向挤一下）。DOM 收集仍是最终事实来源，
 *  这里只认围栏代码之外的 ATX 标题。 */
export function extractTocHeadings(markdown: string): TocHeading[] {
  const used = new Set<string>()
  const headings: TocHeading[] = []
  let fence: { char: string; len: number } | null = null

  for (const line of markdown.split(/\r?\n/)) {
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!fence) {
        fence = { char: marker[0], len: marker.length }
      } else if (
        marker[0] === fence.char &&
        marker.length >= fence.len &&
        line.slice(fenceMatch[0].length).trim() === ""
      ) {
        fence = null
      }
      continue
    }
    if (fence) continue

    const match = line.match(/^ {0,3}(#{2,3})[ \t]+(.*?)[ \t]*$/)
    if (!match) continue

    const text = headingText(match[2].replace(/[ \t]+#+[ \t]*$/, ""))
    if (!text) continue

    const base = slugifyHeading(text) || "section"
    let id = base
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`
    used.add(id)

    headings.push({ id, text, level: match[1].length === 2 ? 2 : 3 })
  }

  return headings
}

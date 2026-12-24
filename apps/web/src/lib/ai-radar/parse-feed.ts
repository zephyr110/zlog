import { XMLParser } from "fast-xml-parser"

export interface ParsedFeedItem {
  externalId: string
  title: string
  url: string
  summary: string
  /** ISO-8601 UTC（toISOString 固定格式，便于字符串比较）。 */
  publishedAt: string
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  htmlEntities: true,
  // 归一化结构：item / entry / link 永远是数组，后面不用到处判单值
  isArray: (name) => name === "item" || name === "entry" || name === "link",
})

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
}

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,
    (match, body: string) => {
      if (body[0] === "#") {
        const hex = body[1] === "x" || body[1] === "X"
        const code = hex
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10)
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? match
    }
  )
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function toArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

/** XML 节点 → 纯文本：混合内容（`Hello <b>world</b>`）与 Atom xhtml 子节点都要拼全。 */
export function textOf(value: unknown): string {
  if (typeof value === "string") return value
  if (typeof value === "number") return String(value)
  if (Array.isArray(value)) {
    return value
      .map((part) => textOf(part).trim())
      .filter(Boolean)
      .join(" ")
  }
  const rec = asRecord(value)
  if (!rec) return ""
  const parts: string[] = []
  if ("#text" in rec) parts.push(textOf(rec["#text"]))
  for (const [key, val] of Object.entries(rec)) {
    if (key === "#text" || key.startsWith("@_")) continue
    const text = textOf(val).trim()
    if (text) parts.push(text)
  }
  return parts.join(" ").trim()
}

/** 跨源去重用的 URL 归一化：忽略 hash、尾斜杠与主机大小写。 */
export function normalizeDedupeUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl.trim())
    url.hash = ""
    const href = url.toString()
    return href.endsWith("/") && url.pathname !== "/" ? href.slice(0, -1) : href
  } catch {
    return rawUrl.trim()
  }
}

/** 去脚本/标签、解实体、折叠空白。先剥标签再解实体：`&#038;` 这类数字实体
 *  在解析后仍原样保留，解完不能当作标签再剥一遍。 */
export function cleanHtmlText(raw: string): string {
  const stripped = raw
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
  return decodeHtmlEntities(stripped).replace(/\s+/g, " ").trim()
}

export function truncateText(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  const lastSpace = cut.lastIndexOf(" ")
  // 拉丁文本尽量在词边界截断；中文没有空格就按长度硬截
  const head = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut
  return `${head.trimEnd()}…`
}

const ARXIV_PREFIX =
  /^arXiv:\S+\s+Announce Type:\s*\S+\s+Abstract:\s*/i

export function cleanSummary(raw: string, max = 500): string {
  const text = cleanHtmlText(raw).replace(ARXIV_PREFIX, "")
  return truncateText(text, max)
}

function pickUrl(rawLink: unknown, fallback: string): string {
  const candidates = toArray(rawLink)
  let firstHref = ""
  for (const entry of candidates) {
    if (typeof entry === "string") {
      const value = entry.trim()
      if (value) return value
      continue
    }
    const rec = asRecord(entry)
    if (!rec) continue
    const href = textOf(rec["@_href"]).trim()
    if (!href) continue
    const rel = textOf(rec["@_rel"])
    if (!rel || rel === "alternate") return href
    if (!firstHref) firstHref = href
  }
  return firstHref || fallback
}

function validHttpUrl(value: string): string | null {
  try {
    const url = new URL(value)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    return url.toString()
  } catch {
    return null
  }
}

function parsePublished(raw: string): string | null {
  if (!raw) return null
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

/** 解析 RSS 2.0 / Atom / RDF(RSS 1.0)。格式无法识别时抛错，让调用方记源失败。 */
export function parseFeed(xml: string): ParsedFeedItem[] {
  const doc = asRecord(parser.parse(xml))
  if (!doc) throw new Error("Unrecognized feed format")

  let rawItems: unknown[] = []
  const rss = asRecord(doc.rss)
  const feed = asRecord(doc.feed)
  const rdf = asRecord(doc["rdf:RDF"])
  if (rss) {
    rawItems = toArray(asRecord(rss.channel)?.item)
  } else if (feed) {
    rawItems = toArray(feed.entry)
  } else if (rdf) {
    rawItems = toArray(rdf.item)
  } else {
    throw new Error("Unrecognized feed format")
  }

  const items: ParsedFeedItem[] = []
  for (const raw of rawItems) {
    const rec = asRecord(raw)
    if (!rec) continue
    const title = truncateText(cleanHtmlText(textOf(rec.title)), 200)
    if (!title) continue
    const url = validHttpUrl(pickUrl(rec.link, ""))
    if (!url) continue
    const publishedRaw =
      textOf(rec.pubDate) ||
      textOf(rec["dc:date"]) ||
      textOf(rec.published) ||
      textOf(rec.updated) ||
      textOf(rec.date)
    const publishedAt = parsePublished(publishedRaw)
    if (!publishedAt) continue
    const guid = textOf(rec.guid) || textOf(rec.id) || url
    const summaryRaw =
      textOf(rec.description) ||
      textOf(rec.summary) ||
      textOf(rec["content:encoded"]) ||
      textOf(rec.content)
    items.push({
      externalId: truncateText(guid.trim(), 500),
      title,
      url,
      summary: cleanSummary(summaryRaw),
      publishedAt,
    })
  }
  return items
}

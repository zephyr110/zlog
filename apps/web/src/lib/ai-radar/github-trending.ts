import type { ParsedFeedItem } from "./parse-feed"
import { cleanHtmlText, truncateText } from "./parse-feed"

const ARTICLE_RE = /<article[^>]*class="[^"]*\bBox-row\b[^"]*"[^>]*>([\s\S]*?)<\/article>/g
const H2_RE = /<h2[^>]*>([\s\S]*?)<\/h2>/
const REPO_HREF_RE = /href="\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)"/
const DESC_RE = /<p[^>]*class="[^"]*col-9[^"]*"[^>]*>([\s\S]*?)<\/p>/
const STARS_TODAY_RE = /([\d,]+)\s*stars today/i

/**
 * GitHub Trending 没有 RSS，只能解析页面里的 `article.Box-row`。
 * 标题用 href 里的 owner/repo（页面文本带 "owner / repo" 空格）；发布时间取抓取时刻。
 */
export function parseGithubTrending(
  html: string,
  nowIso: string
): ParsedFeedItem[] {
  const items: ParsedFeedItem[] = []
  for (const match of html.matchAll(ARTICLE_RE)) {
    const body = match[1]
    const heading = body.match(H2_RE)?.[1] ?? ""
    const repoPath = heading.match(REPO_HREF_RE)?.[1]
    if (!repoPath) continue
    const url = `https://github.com/${repoPath}`
    const descRaw = body.match(DESC_RE)?.[1] ?? ""
    const desc = cleanHtmlText(descRaw)
    const stars = body.match(STARS_TODAY_RE)?.[1]
    const summary = truncateText(
      stars ? `${desc ? `${desc} · ` : ""}+${stars} stars today` : desc,
      500
    )
    items.push({
      externalId: `gh-trending:${repoPath}`,
      title: repoPath,
      url,
      summary,
      publishedAt: nowIso,
    })
  }
  return items
}

import type { AiRadarTrack } from "@zlog/database"

export type AiRadarSourceKind = "feed" | "github-trending"

export interface AiRadarSource {
  key: string
  name: string
  track: AiRadarTrack
  kind: AiRadarSourceKind
  url: string
  /** 默认 12s；大 feed / 慢站单独放宽，但仍要给后续 LLM 调用留余量。 */
  timeoutMs?: number
}

/**
 * 三线信息源清单（代码内维护，后台不提供源编辑）。
 * 只收稳定 RSS/Atom/固定页面；没有稳定 feed 的站点（36氪、晚点、智源等）不上。
 */
export const AI_RADAR_SOURCES: AiRadarSource[] = [
  // 应用开发
  {
    key: "simon-willison",
    name: "Simon Willison",
    track: "engineering",
    kind: "feed",
    url: "https://simonwillison.net/atom/everything/",
  },
  {
    key: "latent-space",
    name: "Latent Space",
    track: "engineering",
    kind: "feed",
    url: "https://www.latent.space/feed",
    timeoutMs: 20_000, // feed ~1MB
  },
  {
    key: "baoyu",
    name: "宝玉",
    track: "engineering",
    kind: "feed",
    url: "https://baoyu.io/feed.xml",
  },
  {
    key: "qbitai",
    name: "量子位",
    track: "engineering",
    kind: "feed",
    url: "https://www.qbitai.com/feed",
  },
  {
    key: "github-trending",
    name: "GitHub Trending",
    track: "engineering",
    kind: "github-trending",
    url: "https://github.com/trending?since=daily",
    timeoutMs: 20_000, // 完整页面约 600KB
  },
  // 学术研究
  {
    key: "arxiv-cl",
    name: "arXiv cs.CL",
    track: "research",
    kind: "feed",
    url: "https://rss.arxiv.org/rss/cs.CL",
    timeoutMs: 20_000,
  },
  {
    key: "arxiv-cv",
    name: "arXiv cs.CV",
    track: "research",
    kind: "feed",
    url: "https://rss.arxiv.org/rss/cs.CV",
    timeoutMs: 20_000,
  },
  {
    key: "arxiv-ai",
    name: "arXiv cs.AI",
    track: "research",
    kind: "feed",
    url: "https://rss.arxiv.org/rss/cs.AI",
    timeoutMs: 20_000,
  },
  {
    key: "hf-blog",
    name: "Hugging Face Blog",
    track: "research",
    kind: "feed",
    url: "https://huggingface.co/blog/feed.xml",
  },
  {
    key: "import-ai",
    name: "Import AI",
    track: "research",
    kind: "feed",
    url: "https://importai.substack.com/feed",
  },
  {
    key: "deepmind-blog",
    name: "Google DeepMind",
    track: "research",
    kind: "feed",
    url: "https://deepmind.google/blog/rss.xml",
  },
  // 投资商业
  {
    key: "sv101",
    name: "硅谷101",
    track: "investment",
    kind: "feed",
    url: "https://feeds.fireside.fm/sv101/rss",
    timeoutMs: 20_000, // feed ~4MB
  },
  {
    key: "crunchbase-news",
    name: "Crunchbase News",
    track: "investment",
    kind: "feed",
    url: "https://news.crunchbase.com/feed/",
  },
]

const BY_KEY = new Map(AI_RADAR_SOURCES.map((s) => [s.key, s]))

export function getAiRadarSource(key: string): AiRadarSource | undefined {
  return BY_KEY.get(key)
}

export function sourceDisplayName(key: string): string {
  return BY_KEY.get(key)?.name ?? key
}

import type { AiRadarDigest } from "@zlog/database"
import { parseDigestContent, type AiDigestTrack } from "./digest"

/** 公开页每页 7 份摘要（约一周）。 */
export const AI_DIGEST_PAGE_SIZE = 7

export interface PublicAiDigest {
  digestDate: string
  tracks: AiDigestTrack[]
}

export function toPublicDigest(row: AiRadarDigest): PublicAiDigest | null {
  const { tracks } = parseDigestContent(row.content)
  if (tracks.length === 0) return null
  return { digestDate: row.digestDate, tracks }
}

/**
 * 把已多取 1 行的原始行切成公开页：剔除坏内容摘要，游标按原始行推进
 * （被剔除的行下次查询也因 digest_date < before 自然跳过）。
 */
export function paginatePublicDigests(rows: AiRadarDigest[]): {
  digests: PublicAiDigest[]
  nextBefore: string | null
} {
  const hasMore = rows.length > AI_DIGEST_PAGE_SIZE
  const page = hasMore ? rows.slice(0, AI_DIGEST_PAGE_SIZE) : rows
  const digests = page
    .map(toPublicDigest)
    .filter((d): d is PublicAiDigest => d !== null)
  return {
    digests,
    nextBefore: hasMore ? page[page.length - 1].digestDate : null,
  }
}

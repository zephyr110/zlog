import type { PublicAiDigest } from "./public-digest"

export interface DigestFeedState {
  digests: PublicAiDigest[]
  /** 折叠中的日期集合：默认只有当天展开。 */
  collapsed: Set<string>
}

export function initialFeedState(
  digests: PublicAiDigest[],
  today: string
): DigestFeedState {
  return {
    digests,
    collapsed: new Set(
      digests
        .filter((d) => d.digestDate !== today)
        .map((d) => d.digestDate)
    ),
  }
}

/** 追加更早一页：按日期去重，新载入的旧日期一律折叠。 */
export function appendOlderPage(
  state: DigestFeedState,
  incoming: PublicAiDigest[]
): DigestFeedState {
  const seen = new Set(state.digests.map((d) => d.digestDate))
  const fresh: PublicAiDigest[] = []
  for (const digest of incoming) {
    if (seen.has(digest.digestDate)) continue
    seen.add(digest.digestDate)
    fresh.push(digest)
  }
  if (fresh.length === 0) return state
  return {
    digests: [...state.digests, ...fresh],
    collapsed: new Set([
      ...state.collapsed,
      ...fresh.map((d) => d.digestDate),
    ]),
  }
}

export function toggleCollapsedDate(
  collapsed: Set<string>,
  date: string
): Set<string> {
  const next = new Set(collapsed)
  if (next.has(date)) next.delete(date)
  else next.add(date)
  return next
}

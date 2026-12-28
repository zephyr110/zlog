// ai — zh/en translation dictionary (public AI Radar page)

import type { LocaleMessages } from "./locale-messages"

const zh = {
  title: "咨讯",
  description: "每日 AI 行业精选：应用开发、学术研究与投资商业。",
  empty: "暂无咨讯",
  emptyHint: "每日精选摘要生成后会出现在这里。",
  trackEngineering: "应用开发",
  trackResearch: "学术研究",
  trackInvestment: "投资商业",
  digestCount: (n: number) => `${n} 条`,
  loadMore: "加载更早的咨讯",
  loading: "加载中…",
  loadError: "加载失败，请重试",
  retry: "重试",
  allLoaded: "已显示全部咨讯",
} as const

const en = {
  title: "AI Radar",
  description: "Daily AI highlights across engineering, research, and investment.",
  empty: "No AI Radar digests yet",
  emptyHint: "Daily highlights will appear here once the first digest is generated.",
  trackEngineering: "Engineering",
  trackResearch: "Research",
  trackInvestment: "Investment",
  digestCount: (n: number) => (n === 1 ? "1 item" : `${n} items`),
  loadMore: "Load older digests",
  loading: "Loading...",
  loadError: "Failed to load. Please try again.",
  retry: "Retry",
  allLoaded: "All digests loaded",
} as const satisfies LocaleMessages<typeof zh>

export const ai = { zh, en }

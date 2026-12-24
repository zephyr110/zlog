// ai — zh/en translation dictionary (public AI Radar page)

import type { LocaleMessages } from "./locale-messages"

const zh = {
  title: "AI 情报",
  description: "每日 AI 行业精选：应用开发、学术研究与投资商业。",
  empty: "暂无 AI 情报",
  emptyHint: "每日精选摘要生成后会出现在这里。",
  trackEngineering: "应用开发",
  trackResearch: "学术研究",
  trackInvestment: "投资商业",
} as const

const en = {
  title: "AI Radar",
  description: "Daily AI highlights across engineering, research, and investment.",
  empty: "No AI Radar digests yet",
  emptyHint: "Daily highlights will appear here once the first digest is generated.",
  trackEngineering: "Engineering",
  trackResearch: "Research",
  trackInvestment: "Investment",
} as const satisfies LocaleMessages<typeof zh>

export const ai = { zh, en }

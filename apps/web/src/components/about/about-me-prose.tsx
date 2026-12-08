"use client"

import { useT } from "@/components/layout/trans"

/**
 * /about「关于我」正文：优先用后台按语言保存的文本（空一行分段），
 * 未填时回退 i18n 默认段落。语言切换在客户端，所以要 "use client"。
 */
export function AboutMeProse({ zh, en }: { zh: string; en: string }) {
  const { locale, t } = useT()
  const custom = (locale === "en" ? en : zh).replace(/\r\n?/g, "\n").trim()
  const paragraphs = custom
    ? custom
        .split(/\n\s*\n/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean)
    : [t("about.aboutMeContent"), t("about.aboutMeContent2")]

  return (
    <>
      {paragraphs.map((text, index) => (
        <p key={index} className="whitespace-pre-line">
          {text}
        </p>
      ))}
    </>
  )
}

"use client"

import { useLocale } from "@/components/layout/i18n-provider"

/** 服务端组件里的双语分类文案：语言存在 localStorage，只能在客户端选。 */
export function LocalizedText({ zh, en }: { zh: string; en: string }) {
  const { locale } = useLocale()
  return <>{locale === "en" ? en || zh : zh || en}</>
}

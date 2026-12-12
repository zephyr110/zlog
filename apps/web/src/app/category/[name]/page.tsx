import { permanentRedirect } from "next/navigation"
import { categoryKeys } from "@/lib/categories"
import { getSiteConfig } from "@/lib/get-site-config"

interface LegacyCategoryPageProps {
  params: Promise<{ name: string }>
}

/** Permanent move: /category/* → /topics/*. Kept so old links and the
 *  static export still resolve known topic keys. Uses permanentRedirect
 *  (308 / instant meta-refresh on export) to match next.config + vercel.json. */
export async function generateStaticParams() {
  const site = await getSiteConfig()
  // 保留内置 key：即使后台移除了某分类，历史外链也该跳到 /topics 再看 404。
  const keys = new Set([
    ...categoryKeys,
    ...site.navCategories.map((def) => def.key),
  ])
  return [...keys].map((name) => ({ name }))
}

export default async function LegacyCategoryRedirect({
  params,
}: LegacyCategoryPageProps) {
  const { name } = await params
  permanentRedirect(`/topics/${name}`)
}

import { notFound, permanentRedirect } from "next/navigation"
import { findCategoryDef } from "@/lib/categories"
import { getSiteConfig } from "@/lib/get-site-config"

interface LegacyCategoryPageProps {
  params: Promise<{ name: string }>
}

/** Permanent move: /category/* → /topics/*. Uses permanentRedirect
 *  (308 / instant meta-refresh on export) so the redirect also works in
 *  the desktop/static builds where next.config redirects are not emitted.
 *  This page is the only redirect source: deleted categories 404 here,
 *  matching /topics instead of hopping to a second 404. */
export async function generateStaticParams() {
  // 静态导出只生成当前配置里的分类；删除分类后旧链接直接 404。
  const site = await getSiteConfig()
  return site.navCategories.map((def) => ({ name: def.key }))
}

export default async function LegacyCategoryRedirect({
  params,
}: LegacyCategoryPageProps) {
  const { name } = await params
  const site = await getSiteConfig()
  if (!findCategoryDef(name, site.navCategories)) notFound()
  permanentRedirect(`/topics/${name}`)
}

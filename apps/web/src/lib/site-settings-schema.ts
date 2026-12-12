import { z } from "zod"
import { BASE_COLOR_IDS, THEME_COLOR_IDS } from "@/lib/theme-catalog"
import { optionalHttpUrl } from "@/lib/url-validation"
import {
  CATEGORY_DESC_MAX,
  CATEGORY_KEY_MAX,
  CATEGORY_KEY_RE,
  CATEGORY_LABEL_MAX,
  CATEGORY_MAX_COUNT,
} from "@/lib/categories"
import {
  CATEGORY_ICON_NAMES,
  type CategoryIconName,
} from "@/lib/category-icons"

/** Empty, site-relative path, or http(s) — safe for <img src>. */
const optionalLogoUrl = z
  .string()
  .max(500)
  .refine(
    (v) => v === "" || v.startsWith("/") || /^https?:\/\//i.test(v),
    { message: "Logo must be a relative path or http(s) URL" }
  )

/** GitHub 用户名（字母数字与单个连字符，首尾非连字符，≤39 位）；空串 = 隐藏卡片。 */
const optionalGitWrappedUsername = z
  .string()
  .trim()
  .max(39)
  .refine((v) => v === "" || /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(v), {
    message: "Invalid GitHub username",
  })

const categoryIconSchema = z.enum(
  CATEGORY_ICON_NAMES as [CategoryIconName, ...CategoryIconName[]]
)

const navCategorySchema = z.object({
  /** 标签前缀；创建后不可改（改了既有标签就失配）。 */
  key: z.string().trim().max(CATEGORY_KEY_MAX).regex(CATEGORY_KEY_RE, {
    message: "Invalid category key",
  }),
  labelZh: z.string().trim().min(1).max(CATEGORY_LABEL_MAX),
  labelEn: z.string().trim().min(1).max(CATEGORY_LABEL_MAX),
  descZh: z.string().trim().max(CATEGORY_DESC_MAX),
  descEn: z.string().trim().max(CATEGORY_DESC_MAX),
  icon: categoryIconSchema,
})

const navCategoriesSchema = z
  .array(navCategorySchema)
  .max(CATEGORY_MAX_COUNT)
  .superRefine((list, ctx) => {
    const seen = new Set<string>()
    list.forEach((item, index) => {
      if (seen.has(item.key)) {
        ctx.addIssue({
          code: "custom",
          message: "Duplicate category key",
          path: [index, "key"],
        })
      }
      seen.add(item.key)
    })
  })

/** PUT /api/site-settings 的部分更新载荷。配色枚举由目录数组派生——
 *  新增颜色只改 theme-catalog.ts 一处。 */
export const updateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  authorName: z.string().max(100).optional(),
  logoUrl: optionalLogoUrl.optional(),
  logoInvertInDark: z.boolean().optional(),
  githubUrl: optionalHttpUrl.optional(),
  twitterUrl: optionalHttpUrl.optional(),
  /** GitHub Wrapped 用户名 — 首页横幅与 /about 年度卡片的 URL 变量。 */
  gitWrappedUsername: optionalGitWrappedUsername.optional(),
  commentEnabled: z.boolean().optional(),
  projectsEnabled: z.boolean().optional(),
  baseColor: z.enum(BASE_COLOR_IDS).optional(),
  themeColor: z.enum(THEME_COLOR_IDS).optional(),
  /** /about「关于我」正文（中/英）。空行分段；空串 = 前台用内置默认文案。 */
  aboutContent: z.string().max(4000).optional(),
  aboutContentEn: z.string().max(4000).optional(),
  /** null = 恢复内置分类；数组（可为空）= 自定义列表。 */
  navCategories: navCategoriesSchema.nullable().optional(),
})

import { getSiteConfig } from "@/lib/get-site-config"
import { escapeXml } from "@/lib/xml"
import { getPublishedPosts } from "@zlog/database"

/** 线上 ISR：新文章/改标题最长 10 分钟后进入 feed（60s 窗口会吃满 Vercel Hobby
 *  的 Fluid Active CPU；后台写入会 revalidatePath 即时失效，只有直写 Turso 的
 *  桌面同步要等窗口）。桌面 standalone 构建注入 force-dynamic，优先级更高、
 *  每请求实时，不受此影响。 */
export const revalidate = 600

/** Escape the CDATA terminator so a description containing "]]>" can't
 *  truncate the CDATA block and break the whole feed's XML. */
function escapeCdata(str: string): string {
  return str.replace(/]]>/g, "]]]]><![CDATA[>")
}

export async function GET() {
  const [posts, site] = await Promise.all([
    getPublishedPosts(),
    getSiteConfig(),
  ])
  const siteUrl = site.siteUrl.replace(/\/+$/, "")

  const feedEntries = posts
    .map((post) => {
      const postUrl = `${siteUrl}/posts/${encodeURIComponent(post.slug)}`
      const published = new Date(post.date).toISOString()
      const updated = new Date(post.updated || post.date).toISOString()

      return `
  <entry>
    <id>${escapeXml(postUrl)}</id>
    <title>${escapeXml(post.title)}</title>
    <link href="${escapeXml(postUrl)}" />
    <published>${published}</published>
    <updated>${updated}</updated>
    <summary type="html">${escapeXml(post.description || "")}</summary>
    <content type="html" xml:base="${escapeXml(siteUrl)}">
      <![CDATA[
        <p>${escapeCdata(post.description || "")}</p>
        <p><a href="${postUrl}">Read more</a></p>
      ]]>
    </content>
    <author>
      <name>${escapeXml(site.author.name)}</name>
    </author>
    ${post.tags.map((tag) => `<category term="${escapeXml(tag)}" />`).join("\n    ")}
  </entry>`
    })
    .join("")

  const atomFeed = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeXml(site.title)}</title>
  <subtitle>${escapeXml(site.description)}</subtitle>
  <link href="${escapeXml(siteUrl)}/feed.xml" rel="self" />
  <link href="${escapeXml(siteUrl)}" />
  <updated>${posts.length > 0 ? new Date(posts[0].date).toISOString() : new Date().toISOString()}</updated>
  <id>${escapeXml(siteUrl)}/</id>
  <author>
    <name>${escapeXml(site.author.name)}</name>
  </author>
  ${feedEntries}
</feed>`

  return new Response(atomFeed, {
    headers: {
      "Content-Type": "application/atom+xml; charset=utf-8",
    },
  })
}

import { describe, expect, it } from "vitest"
import {
  cleanHtmlText,
  cleanSummary,
  normalizeDedupeUrl,
  parseFeed,
  textOf,
  truncateText,
} from "@/lib/ai-radar/parse-feed"
import { parseGithubTrending } from "@/lib/ai-radar/github-trending"
import { AI_RADAR_SOURCES } from "@/lib/ai-radar/sources"

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
  <title>量子位</title>
  <item>
    <title>海信E8T发布：致敬电影&#038;游戏</title>
    <link>https://www.qbitai.com/2026/12/519330.html</link>
    <guid isPermaLink="false">https://www.qbitai.com/?p=519330</guid>
    <pubDate>Thu, 24 Dec 2026 10:35:52 +0000</pubDate>
    <description><![CDATA[<p>12月23日，海信举办发布会。<script>alert(1)</script><strong>十年最强</strong>旗舰登场</p>]]></description>
  </item>
  <item>
    <title>No link item</title>
    <pubDate>Thu, 24 Dec 2026 09:00:00 +0000</pubDate>
  </item>
  <item>
    <title>Bad date item</title>
    <link>https://www.qbitai.com/2026/12/1.html</link>
    <pubDate>not a date</pubDate>
  </item>
  <item>
    <title>Bad scheme</title>
    <link>javascript:alert(1)</link>
    <pubDate>Thu, 24 Dec 2026 09:00:00 +0000</pubDate>
  </item>
</channel>
</rss>`

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Simon Willison's Weblog</title>
  <entry>
    <title>Datasette Edit</title>
    <link href="http://simonwillison.net/about/" rel="self"/>
    <link href="https://simonwillison.net/2026/Dec/23/datasette-edit/" rel="alternate"/>
    <id>https://simonwillison.net/2026/Dec/23/datasette-edit/</id>
    <published>2026-12-23T23:55:15+00:00</published>
    <summary type="html">&lt;p&gt;A &amp;amp; B tool.&lt;/p&gt;</summary>
  </entry>
  <entry>
    <title>Updated only</title>
    <link href="https://simonwillison.net/2026/Dec/22/updated/"/>
    <id>tag:simonwillison.net,2026:updated</id>
    <updated>2026-12-22T10:00:00+00:00</updated>
    <summary>Plain summary</summary>
  </entry>
</feed>`

const RDF = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel rdf:about="https://example.com/"><title>RDF feed</title></channel>
  <item rdf:about="https://example.com/a">
    <title>RDF item</title>
    <link>https://example.com/a</link>
    <dc:date>2026-12-23T12:00:00+00:00</dc:date>
    <description>RDF summary</description>
  </item>
</rdf:RDF>`

const ARXIV = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:arxiv="http://arxiv.org/schemas/atom">
<channel>
  <item>
    <title>Decision Assistants</title>
    <link>https://arxiv.org/abs/2612.37771</link>
    <guid isPermaLink="false">oai:arXiv.org:2612.37771v1</guid>
    <pubDate>Thu, 24 Dec 2026 00:00:00 -0500</pubDate>
    <description>arXiv:2612.37771v1 Announce Type: new
Abstract: As execution gets faster with AI agents, we study the bottlenecks.</description>
  </item>
</channel>
</rss>`

describe("parseFeed", () => {
  it("RSS 2.0：解数字实体、剥 HTML/script、跳过缺链接/坏日期/非 http 链接", () => {
    const items = parseFeed(RSS)
    expect(items).toHaveLength(1)
    expect(items[0]).toEqual({
      externalId: "https://www.qbitai.com/?p=519330",
      title: "海信E8T发布：致敬电影&游戏",
      url: "https://www.qbitai.com/2026/12/519330.html",
      summary: "12月23日，海信举办发布会。 十年最强 旗舰登场",
      publishedAt: "2026-12-24T10:35:52.000Z",
    })
  })

  it("Atom：link 取 rel=alternate；无链接时用 updated；实体 HTML 被清洗", () => {
    const items = parseFeed(ATOM)
    expect(items).toHaveLength(2)
    expect(items[0].url).toBe(
      "https://simonwillison.net/2026/Dec/23/datasette-edit/"
    )
    expect(items[0].summary).toBe("A & B tool.")
    expect(items[0].publishedAt).toBe("2026-12-23T23:55:15.000Z")
    expect(items[1].url).toBe("https://simonwillison.net/2026/Dec/22/updated/")
    expect(items[1].externalId).toBe("tag:simonwillison.net,2026:updated")
    expect(items[1].publishedAt).toBe("2026-12-22T10:00:00.000Z")
  })

  it("RDF (RSS 1.0) 用 dc:date", () => {
    const items = parseFeed(RDF)
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe("RDF item")
    expect(items[0].url).toBe("https://example.com/a")
    expect(items[0].publishedAt).toBe("2026-12-23T12:00:00.000Z")
    expect(items[0].summary).toBe("RDF summary")
  })

  it("arXiv：去掉 Announce Type/Abstract 前缀；-0500 时区转 UTC", () => {
    const items = parseFeed(ARXIV)
    expect(items[0].summary).toBe(
      "As execution gets faster with AI agents, we study the bottlenecks."
    )
    expect(items[0].publishedAt).toBe("2026-12-24T05:00:00.000Z")
  })

  it("无法识别的文档抛错（源失败可被记录）", () => {
    expect(() => parseFeed("<html><body>error</body></html>")).toThrow(
      "Unrecognized feed format"
    )
  })
})

describe("文本清洗", () => {
  it("去标签与脚本、解实体、折叠空白", () => {
    expect(
      cleanHtmlText("<p>A&nbsp;&#8217;s &amp; <b>B</b></p><style>x{}</style>")
    ).toBe("A ’s & B")
    expect(cleanHtmlText("plain   text\n\there")).toBe("plain text here")
  })

  it("truncateText 拉丁文本优先在词边界截断，中文硬截", () => {
    const latin = truncateText("hello world ".repeat(20), 30)
    expect(latin.length).toBeLessThanOrEqual(30)
    expect(latin.endsWith("…")).toBe(true)
    expect(latin).not.toMatch(/ …$/)
    const cjk = truncateText("中".repeat(600), 500)
    expect(cjk).toHaveLength(500)
    expect(cjk.endsWith("…")).toBe(true)
    expect(truncateText("short", 10)).toBe("short")
  })

  it("cleanSummary 截到 500 字", () => {
    expect(cleanSummary("x".repeat(700))).toHaveLength(500)
  })

  it("textOf 拼接混合内容与嵌套子节点文本", () => {
    expect(textOf({ "#text": "Hello", b: "world" })).toBe("Hello world")
    expect(textOf({ div: { p: ["a", { b: "b" }] } })).toBe("a b")
    expect(textOf(["x", " y "])).toBe("x y")
    expect(textOf(null)).toBe("")
    expect(textOf({ "@_href": "https://x.example" })).toBe("")
  })

  it("normalizeDedupeUrl 忽略 hash、尾斜杠与主机大小写，非法输入原样返回", () => {
    expect(normalizeDedupeUrl("https://Example.COM/a/b/#frag")).toBe(
      "https://example.com/a/b"
    )
    expect(normalizeDedupeUrl("https://example.com/a/")).toBe(
      "https://example.com/a"
    )
    expect(normalizeDedupeUrl("https://example.com/")).toBe(
      "https://example.com/"
    )
    expect(normalizeDedupeUrl("not a url")).toBe("not a url")
  })
})

describe("parseGithubTrending", () => {
  const now = "2026-12-24T15:45:00.000Z"
  const html = `
  <article class="Box-row">
    <div class="float-right"><a href="/login?return_to=..." class="btn">Star</a></div>
    <h2 class="h3 lh-condensed">
      <a data-hydro-click="{&quot;payload&quot;:{&quot;url&quot;:&quot;https://github.com/trending&quot;}}" href="/nextlevelbuilder/ui-ux-pro-max-skill" class="Link">
        <span class="text-normal">nextlevelbuilder /</span> ui-ux-pro-max-skill</a>
    </h2>
    <p class="col-9 color-fg-muted my-1 tmp-pr-4">An AI skill that provides <em>design</em> intelligence.</p>
    <span>1,249 stars today</span>
  </article>
  <article class="Box-row">
    <h2 class="h3 lh-condensed"><a href="/acme/no-desc">acme / no-desc</a></h2>
    <span>550 stars today</span>
  </article>
  <article class="Box-row">
    <h2 class="h3 lh-condensed"><a href="/acme/plain">acme / plain</a></h2>
    <p class="col-9 color-fg-muted my-1 tmp-pr-4">Just a repo</p>
  </article>
  <div class="not-an-article">noise</div>`

  it("解析 owner/repo、描述与 stars today，发布时间取抓取时刻", () => {
    const items = parseGithubTrending(html, now)
    expect(items).toHaveLength(3)
    expect(items[0]).toEqual({
      externalId: "gh-trending:nextlevelbuilder/ui-ux-pro-max-skill",
      title: "nextlevelbuilder/ui-ux-pro-max-skill",
      url: "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill",
      summary: "An AI skill that provides design intelligence. · +1,249 stars today",
      publishedAt: now,
    })
    expect(items[1].summary).toBe("+550 stars today")
    expect(items[2].summary).toBe("Just a repo")
  })

  it("非 Trending 页面返回空数组", () => {
    expect(parseGithubTrending("<html><body>nope</body></html>", now)).toEqual([])
  })
})

describe("AI_RADAR_SOURCES", () => {
  it("key 唯一、URL 为 https、每条线都有源", () => {
    const keys = AI_RADAR_SOURCES.map((s) => s.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const source of AI_RADAR_SOURCES) {
      expect(source.url.startsWith("https://")).toBe(true)
    }
    for (const track of ["engineering", "research", "investment"]) {
      expect(AI_RADAR_SOURCES.some((s) => s.track === track)).toBe(true)
    }
  })

  it("投资商业线 = 硅谷101 + Crunchbase News；应用开发含量子位与 GitHub Trending", () => {
    expect(
      AI_RADAR_SOURCES.filter((s) => s.track === "investment").map((s) => s.key)
    ).toEqual(["sv101", "crunchbase-news"])
    const eng = AI_RADAR_SOURCES.filter((s) => s.track === "engineering")
    expect(eng.map((s) => s.key)).toContain("qbitai")
    expect(eng.filter((s) => s.kind === "github-trending").map((s) => s.key)).toEqual([
      "github-trending",
    ])
  })
})

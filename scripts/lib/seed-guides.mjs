/** 中英双语部署指南系列的种子数据，seed-prod-guides / seed-demo-guides 共用。 */
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

// 与正式站一致的系列文章（docs/guides/series/）
export const guidePosts = [
  {
    slug: "zlog-deployment-guide",
    title: "Zlog 部署指南（一）：三种方式怎么选",
    tags: ["Zlog", "指南", "部署"],
    description:
      "本地使用、连接 Neon 云端数据库、一键发布 Vercel——三种方式怎么选？一张对比表 + 决策树，5 分钟上手。",
    file: "docs/guides/series/zlog-deployment-guide.md",
  },
  {
    slug: "zlog-deployment-guide-sync",
    title: "Zlog 部署指南（二）：连接 Neon 云端数据库",
    tags: ["Zlog", "指南", "Neon"],
    description:
      "把博客数据放到 Neon 云端库：创建 Neon 数据库、在桌面端填入连接串、验证连接，数据安全与多端一致。",
    file: "docs/guides/series/zlog-deployment-guide-sync.md",
  },
  {
    slug: "zlog-deployment-guide-vercel",
    title: "Zlog 部署指南（三）：一键部署到 Vercel，发布公网",
    tags: ["Zlog", "指南", "Vercel"],
    description:
      "注册 Vercel、生成 Token、桌面端一键部署——无需 Git 和命令行，2-5 分钟把博客发布成公开网站。",
    file: "docs/guides/series/zlog-deployment-guide-vercel.md",
  },
  {
    slug: "zlog-deployment-guide-en",
    title: "Zlog Deployment Guide (1/3): Which Mode Should You Choose?",
    tags: ["Zlog", "guide", "deploy"],
    description:
      "Local use, Neon cloud database, or one-click Vercel publish? A comparison table and a decision tree to get started in 5 minutes.",
    file: "docs/guides/series/zlog-deployment-guide.en.md",
  },
  {
    slug: "zlog-deployment-guide-sync-en",
    title: "Zlog Deployment Guide (2/3): Connect a Neon Cloud Database",
    tags: ["Zlog", "guide", "Neon"],
    description:
      "Put your blog on a Neon cloud database: create a Neon DB, paste the connection string into the desktop app, and verify the connection.",
    file: "docs/guides/series/zlog-deployment-guide-sync.en.md",
  },
  {
    slug: "zlog-deployment-guide-vercel-en",
    title: "Zlog Deployment Guide (3/3): One-Click Deploy to Vercel",
    tags: ["Zlog", "guide", "Vercel"],
    description:
      "Sign up for Vercel, create a token, and one-click deploy from the desktop app — no Git or terminal, public in 2–5 minutes.",
    file: "docs/guides/series/zlog-deployment-guide-vercel.en.md",
  },
]

const cjk = /[一-龥぀-ゟ゠-ヿ가-힯]/g
function stats(content) {
  const cjkCount = (content.match(cjk) || []).length
  const nonCjk = content.replace(cjk, " ").split(/\s+/).filter(Boolean).length
  const wordCount = cjkCount + nonCjk
  return { wordCount, readingTime: Math.max(1, Math.ceil(wordCount / 200)) }
}

// posts 表由应用 ensureTable 惰性创建——全新库（未启动过 app）直接
// INSERT 会报错，这里先行建表（SQLite DDL，PG 由 openScriptDb 改写）
const CREATE_POSTS = `CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL DEFAULT 'Untitled',
  date TEXT NOT NULL,
  updated TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  description TEXT NOT NULL DEFAULT '',
  cover TEXT,
  draft INTEGER NOT NULL DEFAULT 0,
  pinned_at TEXT,
  content TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  reading_time INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`

const DELETE_SQL = "DELETE FROM posts WHERE slug = ?"
const INSERT_SQL = `INSERT INTO posts (slug, title, date, updated, tags, description, cover, draft, pinned_at, content, word_count, reading_time)
VALUES (?, ?, ?, ?, ?, ?, NULL, 0, NULL, ?, ?, ?)`

/** 插入（或刷新）6 篇指南文章；幂等：已存在的 slug 先删除再插入。 */
export async function seedGuides(db, date) {
  await db.ddl(CREATE_POSTS)
  for (const g of guidePosts) {
    const content = readFileSync(join(ROOT, g.file), "utf8")
    const { wordCount, readingTime } = stats(content)
    await db.query(DELETE_SQL, [g.slug])
    await db.query(INSERT_SQL, [
      g.slug,
      g.title,
      date,
      date,
      JSON.stringify(g.tags),
      g.description,
      content,
      wordCount,
      readingTime,
    ])
    console.log(`seeded ${g.slug} (${wordCount} words, ${readingTime} min)`)
  }
  console.log("seeded", guidePosts.length, "guide posts ✓")
}

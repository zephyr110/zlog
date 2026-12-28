import { revalidatePath } from "next/cache"
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireAuth } from "@/lib/api-auth"
import { safeSlug } from "@zlog/core"
import {
  getAllPosts,
  savePost,
  getPublishedPosts,
  getPostBySlug,
  deletePost,
  movePost,
  setPostPinned,
  setPostVisible,
  slugify,
} from "@zlog/database"
import { computeReadingStats } from "@zlog/database"
import { type Post } from "@zlog/database"

const postBodySchema = z.object({
  title: z.string().min(1).max(200).optional(),
  slug: z.string().max(100).optional(),
  description: z.string().max(500).optional(),
  content: z.string().optional(),
  tags: z.array(z.string()).optional(),
  cover: z.string().max(500).optional().or(z.literal("")),
  draft: z.boolean().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  updated: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  /** UTC "YYYY-MM-DD HH:MM:SS" (what the editor converts the local
   *  datetime-local picker to), "" or null = publish immediately. */
  publishAt: z
    .string()
    .regex(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/,
      "publishAt must be YYYY-MM-DD HH:MM:SS (UTC)"
    )
    // Shape alone is not enough: '2026-13-45 10:00:00' matches the regex
    // but never becomes due (stored format compares as a string), and the
    // editor would show the post as unscheduled. Round-trip through Date
    // to reject impossible instants (also catches V8's day-overflow
    // rollover, e.g. 02-30).
    .refine((s) => {
      const parsed = new Date(`${s.replace(" ", "T")}Z`)
      return (
        !Number.isNaN(parsed.getTime()) &&
        parsed.toISOString().slice(0, 19).replace("T", " ") === s
      )
    }, "publishAt must be a real UTC timestamp")
    .nullable()
    .optional()
    .or(z.literal("")),
})

export async function GET(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)

  // Single post query
  const slug = searchParams.get("slug")
  if (slug) {
    const post = await getPostBySlug(slug, true)
    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 })
    }
    return NextResponse.json({ post })
  }

  // List query — default to published only for safety.
  const includeDrafts = searchParams.get("includeDrafts") === "true"
  const posts = includeDrafts ? await getAllPosts(true) : await getPublishedPosts()
  return NextResponse.json({ posts })
}

export async function POST(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const parseResult = postBodySchema.safeParse(await request.json())
  if (!parseResult.success) {
    return NextResponse.json(
      { error: parseResult.error.issues[0]?.message || "Invalid input" },
      { status: 400 }
    )
  }

  const body = parseResult.data
  const slug = body.slug || slugify(body.title || "")

  if (!slug) {
    return NextResponse.json(
      { error: "Slug could not be generated" },
      { status: 400 }
    )
  }

  // Check for duplicate slug
  const existing = await getPostBySlug(slug, true)
  if (existing) {
    return NextResponse.json(
      { error: "A post with this slug already exists" },
      { status: 409 }
    )
  }

  const content = body.content || ""
  const stats = computeReadingStats(content)

  const post: Post = {
    slug,
    title: body.title || "Untitled",
    date: body.date || new Date().toISOString().split("T")[0],
    updated: body.updated || undefined,
    tags: body.tags || [],
    description: body.description || "",
    cover: body.cover || undefined,
    draft: body.draft ?? true,
    visible: true,
    pinnedAt: null,
    publishAt: body.publishAt || null,
    content,
    wordCount: stats.wordCount,
    readingTime: stats.readingTime,
  }

  await savePost(post)
  // 公开页面是 ISR 缓存（revalidate=600）：写操作后立即全站失效，
  // 不等 10 分钟窗口 —— 与 api/site-settings 同款（桌面端为动态渲染，无副作用）。
  revalidatePath("/", "layout")
  return NextResponse.json({ post }, { status: 201 })
}

// PUT /api/posts?slug=xxx — update a post
export async function PUT(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const slug = searchParams.get("slug")
  if (!slug) {
    return NextResponse.json({ error: "Slug is required" }, { status: 400 })
  }

  const existingPost = await getPostBySlug(slug, true)
  if (!existingPost) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 })
  }

  const parseResult = postBodySchema.safeParse(await request.json())
  if (!parseResult.success) {
    return NextResponse.json(
      { error: parseResult.error.issues[0]?.message || "Invalid input" },
      { status: 400 }
    )
  }

  const body = parseResult.data
  // The client sends the raw input ("HELLO-WORLD", stray spaces) while
  // stored slugs are safeSlug-normalized — normalize BEFORE comparing,
  // or a slug that sanitizes back to the current one looks like a rename
  // and the conflict lookup finds the post itself (bogus 409).
  const newSlug = safeSlug(body.slug || slug)
  if (!newSlug) {
    return NextResponse.json(
      { error: "Slug could not be generated" },
      { status: 400 }
    )
  }
  if (newSlug !== existingPost.slug) {
    // Check for duplicate slug on rename
    const conflict = await getPostBySlug(newSlug, true)
    if (conflict) {
      return NextResponse.json(
        { error: "A post with this slug already exists" },
        { status: 409 }
      )
    }
    // 旧行不在这里删：savePost(previousSlug) 要先给旧内容存历史快照、
    // 把旧 slug 的历史迁到新 slug，然后才删旧行——这里先删会把两者
    // 一起弄丢。
  }

  const content = body.content ?? existingPost.content
  const stats = computeReadingStats(content)

  const updatedPost: Post = {
    ...existingPost,
    title: body.title ?? existingPost.title,
    slug: newSlug,
    date: body.date ?? existingPost.date,
    updated: new Date().toISOString().split("T")[0],
    tags: body.tags ?? existingPost.tags,
    description: body.description ?? existingPost.description,
    cover: body.cover ?? existingPost.cover,
    draft: body.draft ?? existingPost.draft,
    publishAt:
      body.publishAt !== undefined
        ? body.publishAt || null
        : existingPost.publishAt,
    content,
    wordCount: stats.wordCount,
    readingTime: stats.readingTime,
  }

  await savePost(updatedPost, slug)
  revalidatePath("/", "layout")
  return NextResponse.json({ post: updatedPost })
}

// DELETE /api/posts?slug=xxx — delete a post
export async function DELETE(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const slug = searchParams.get("slug")
  if (!slug) {
    return NextResponse.json({ error: "Slug is required" }, { status: 400 })
  }

  const deleted = await deletePost(slug)
  if (!deleted) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 })
  }

  revalidatePath("/", "layout")
  return NextResponse.json({ success: true })
}

// PATCH /api/posts?slug=xxx — publish / unpublish, pin / unpin, and/or show / hide
export async function PATCH(request: NextRequest) {
  const user = await requireAuth(request)
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const slug = searchParams.get("slug")
  if (!slug) {
    return NextResponse.json({ error: "Slug is required" }, { status: 400 })
  }

  const existingPost = await getPostBySlug(slug, true)
  if (!existingPost) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 })
  }

  const parseResult = z
    .object({
      draft: z.boolean().optional(),
      pinned: z.boolean().optional(),
      visible: z.boolean().optional(),
    })
    .refine(
      (b) =>
        b.draft !== undefined ||
        b.pinned !== undefined ||
        b.visible !== undefined,
      {
        message: "draft, pinned or visible is required",
      }
    )
    .safeParse(await request.json())
  if (!parseResult.success) {
    return NextResponse.json(
      { error: parseResult.error.issues[0]?.message || "Invalid input" },
      { status: 400 }
    )
  }

  const { draft, pinned, visible } = parseResult.data

  // Validate before any setter runs. Applying draft first meant
  // {draft:true,pinned:true} unpublished the post and then returned 400,
  // leaving the client to believe nothing changed. A pin on a draft or a
  // hidden post would sit invisible until it goes public, then silently
  // jump to the top of the homepage — reject both.
  if (pinned === true) {
    const willBeDraft = draft ?? existingPost.draft
    const willBeVisible = visible ?? existingPost.visible
    if (willBeDraft || !willBeVisible) {
      return NextResponse.json(
        { error: "Publish and show the post before pinning it" },
        { status: 400 }
      )
    }
  }

  let updatedPost: Post | null = existingPost

  if (draft !== undefined) {
    updatedPost = await movePost(slug, draft)
    if (!updatedPost) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 })
    }
  }

  // Visibility first, pin last: if this request both shows and pins a
  // post, the pin must be applied to the row that is already public.
  if (visible !== undefined) {
    updatedPost = await setPostVisible(slug, visible)
    if (!updatedPost) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 })
    }
  }

  if (pinned !== undefined) {
    updatedPost = await setPostPinned(slug, pinned)
    if (!updatedPost) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 })
    }
  }

  revalidatePath("/", "layout")
  return NextResponse.json({ post: updatedPost })
}

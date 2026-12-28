import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { getClientIp, hashIp } from "@/lib/comment-ip"
import {
  verifyCommentSession,
  isBeforeMinSubmitDelay,
} from "@/lib/comment-session"
import { toPublicComment } from "@/lib/comment-shared"
import { countUrls, isRepetitiveNoise } from "@/lib/comment-filters"
import { isPublic } from "@/lib/schedule"
import {
  getCommentsByPost,
  getReplyTarget,
  createComment,
  createReply,
  getSiteSettings,
  getPostBySlug,
  consumeRateLimit,
  ipRateScope,
  postRateScope,
  GLOBAL_RATE_SCOPE,
  RATE_LIMIT_IP_WINDOW_MS,
  RATE_LIMIT_IP_MAX,
  RATE_LIMIT_POST_WINDOW_MS,
  RATE_LIMIT_POST_MAX,
  RATE_LIMIT_GLOBAL_WINDOW_MS,
  RATE_LIMIT_GLOBAL_MAX,
} from "@zlog/database"

// ── Validation ──────────────────────────────────────────────────────────

const listQuery = z.object({
  post: z.string().min(1).max(100),
})

const createSchema = z.object({
  postSlug: z.string().min(1).max(100),
  // Optional — an empty/whitespace name becomes "Anonymous_<random>" at
  // insert (the trim transform already accepts "" and whitespace).
  authorName: z.string().trim().max(30).optional(),
  authorEmail: z.string().trim().max(100).optional().or(z.literal("")),
  content: z.string().trim().min(2).max(1000),
  // Reply target — present only for replies; the target is validated
  // against the DB later (exists, same post, root comment).
  parentId: z.number().int().positive().optional(),
  // Signed session token from GET /api/comments/session.
  token: z.string().min(10).max(1000),
  // Token from the Turnstile widget (client-side) — optional only when
  // Turnstile is not configured on the server.
  turnstileToken: z.string().min(1).max(3000).optional(),
})
// No `website` field: the honeypot is checked on the raw body before this
// schema (POST step 1) — a schema 400 here would tell bots their payload parsed.

/** Anonymous fallback for nameless visitors — Anonymous_ + 8 random
 *  hex chars (collision odds are negligible at comment volume). */
function anonymousName(): string {
  return `Anonymous_${crypto.randomUUID().slice(0, 8)}`
}

// ── Turnstile ───────────────────────────────────────────────────────────

const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify"

/** Server-side Turnstile validation. Returns false when the widget token
 *  is invalid or the Cloudflare check fails; skips (returns true) only
 *  when Turnstile is not configured at all (degraded mode). */
async function verifyTurnstile(
  widgetToken: string | undefined,
  ip: string
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) return true // not configured — skip
  if (!widgetToken) return false

  try {
    const body = new FormData()
    body.append("secret", secret)
    body.append("response", widgetToken)
    body.append("remoteip", ip)
    const res = await fetch(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(2_000),
    })
    if (!res.ok) return false
    const data = (await res.json()) as { success?: boolean }
    return data.success === true
  } catch {
    return false
  }
}

// ── Routes ──────────────────────────────────────────────────────────────

/** Public comment list for one post (oldest first). */
export async function GET(request: NextRequest) {
  const parsed = listQuery.safeParse(
    Object.fromEntries(new URL(request.url).searchParams)
  )
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid post slug" }, { status: 400 })
  }

  const comments = await getCommentsByPost(parsed.data.post)
  return NextResponse.json({ comments: comments.map(toPublicComment) })
}

/** Guest comment submission — the full anti-spam pipeline. Order is
 *  deliberate: cheap server checks first, then the paid ones. */
export async function POST(request: NextRequest) {
  // 1. Honeypot on the raw body, before schema: any non-empty `website`
  //    gets a silent 201 (bots get no signal); zod would strip unknown keys.
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid comment" }, { status: 400 })
  }
  if (typeof raw === "object" && raw !== null) {
    const website = (raw as { website?: unknown }).website
    // Absence and "" pass — the real client always sends an empty string.
    if (website !== undefined && website !== null && website !== "") {
      return NextResponse.json({ ok: true })
    }
  }

  // 2. Shape
  let body: z.infer<typeof createSchema>
  try {
    body = createSchema.parse(raw)
  } catch {
    return NextResponse.json({ error: "Invalid comment" }, { status: 400 })
  }
  const ip = getClientIp(request)
  const ipHash = hashIp(ip)

  // 3. Master switch straight from DB (not getSiteConfig's 1h cache), so
  //    flipping it takes effect immediately on every instance.
  const settings = await getSiteSettings()
  if (settings && !settings.commentEnabled) {
    return NextResponse.json({ error: "Comments are closed" }, { status: 503 })
  }

  // 4. Signed session token.
  const session = await verifyCommentSession(body.token)
  if (!session) {
    return NextResponse.json({ error: "Invalid session" }, { status: 401 })
  }
  // 5. Token must match this request (post + visitor IP).
  if (session.postSlug !== body.postSlug || session.ipHash !== ipHash) {
    return NextResponse.json({ error: "Session mismatch" }, { status: 401 })
  }
  // 6. Post must exist and be public (scheduled posts accept no comments).
  {
    const post = await getPostBySlug(body.postSlug, true)
    if (!post || !isPublic(post)) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 })
    }
  }

  // 7. Time-trap: reject POSTs within 2 s of issuing the session.
  if (isBeforeMinSubmitDelay(session)) {
    return NextResponse.json(
      { error: "Comment submitted too quickly", code: "too_soon" },
      { status: 400 }
    )
  }

  // 8. Reply target must exist, belong to this post, and be a root comment;
  //    createReply re-verifies it atomically.
  let parentId: number | null = null
  if (body.parentId != null) {
    const parent = await getReplyTarget(body.parentId)
    if (
      !parent ||
      parent.postSlug !== body.postSlug ||
      parent.parentId !== null
    ) {
      return NextResponse.json(
        { error: "Invalid reply target", code: "invalid_parent" },
        { status: 400 }
      )
    }
    parentId = body.parentId
  }

  // 9. Content sanity — cheap string checks before the paid ones.
  if (countUrls(body.content) > 2) {
    return NextResponse.json(
      { error: "Too many links", code: "invalid_content" },
      { status: 400 }
    )
  }
  if (isRepetitiveNoise(body.content)) {
    return NextResponse.json(
      { error: "Invalid comment", code: "invalid_content" },
      { status: 400 }
    )
  }

  // 10. Turnstile BEFORE rate limits so a siteverify failure / outage
  //     can't burn the visitor's budget (token is single-use; client re-challenges).
  if (!(await verifyTurnstile(body.turnstileToken, ip))) {
    return NextResponse.json(
      { error: "Verification failed", code: "verification_failed" },
      { status: 400 }
    )
  }

  // 11. Rate limits — IP, per-post, global (DB-backed: serverless shares no memory).
  const limited = [
    [ipRateScope(ipHash), RATE_LIMIT_IP_WINDOW_MS, RATE_LIMIT_IP_MAX, "Too many comments"],
    [postRateScope(body.postSlug), RATE_LIMIT_POST_WINDOW_MS, RATE_LIMIT_POST_MAX, "Too many comments on this post"],
    [GLOBAL_RATE_SCOPE, RATE_LIMIT_GLOBAL_WINDOW_MS, RATE_LIMIT_GLOBAL_MAX, "Comment flood detected"],
  ] as const
  for (const [scope, windowMs, max, message] of limited) {
    if (!(await consumeRateLimit(scope, windowMs, max))) {
      return NextResponse.json({ error: message }, { status: 429 })
    }
  }

  // 12. Store — nameless visitors get an Anonymous_ name server-side.
  const comment =
    parentId != null
      ? await createReply({
          postSlug: body.postSlug,
          // zod already trimmed authorName; empty/undefined → anonymous.
          authorName: body.authorName || anonymousName(),
          authorEmail: body.authorEmail ?? "",
          content: body.content,
          ipHash,
          parentId,
        })
      : await createComment({
          postSlug: body.postSlug,
          authorName: body.authorName || anonymousName(),
          authorEmail: body.authorEmail ?? "",
          content: body.content,
          ipHash,
          parentId: null,
        })
  if (!comment) {
    // The parent disappeared between the pre-check and the insert.
    return NextResponse.json(
      { error: "Invalid reply target", code: "invalid_parent" },
      { status: 400 }
    )
  }
  return NextResponse.json(
    { comment: toPublicComment(comment) },
    { status: 201 }
  )
}

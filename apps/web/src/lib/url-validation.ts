import { z } from "zod"

/** Empty or http(s) only — blocks javascript:/data: href injection.
 *  Shared by site-settings and admin/projects URL fields. */
export const optionalHttpUrl = z
  .string()
  .max(300)
  .refine((v) => v === "" || /^https?:\/\//i.test(v), {
    message: "URL must be empty or an http(s) URL",
  })

/** Empty, site-relative path (single leading /), or http(s) — safe for <img src>.
 *  Images picked from the media library are /api/media/… on the desktop app
 *  (no GitHub CDN), so the stricter http-only rule would reject them.
 *  A backslash or control char after the leading / is rejected too: WHATWG URL
 *  parsing turns /\host or "/\t/host" into protocol-relative //host. */
export const optionalImageUrl = z
  .string()
  .max(500)
  .refine(
    (v) =>
      v === "" ||
      /^\/(?![/\\])[^\x00-\x1f\x7f\\]*$/.test(v) ||
      /^https?:\/\//i.test(v),
    { message: "Image URL must be empty, a site-relative path, or an http(s) URL" }
  )

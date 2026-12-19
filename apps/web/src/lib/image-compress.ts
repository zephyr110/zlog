import sharp from "sharp"

interface CompressedImage {
  buffer: Buffer
  mime: string
  ext: string
}

/** Longest edge cap — prevents huge source images from blowing up
 *  serverless memory and repo size. */
const MAX_EDGE = 4096

/** 动图会整段解码进内存：总像素超限就原样保留，防解压炸弹撑爆内存。 */
const MAX_ANIMATED_PIXELS = 50_000_000

/** Quality from BLOG_IMG_QUALITY (default 85), clamped to [1, 100]. */
function imageCompressQuality(): number {
  const parsed = parseInt(process.env.BLOG_IMG_QUALITY ?? "", 10)
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 100 ? parsed : 85
}

function extForMime(mime: string): string {
  switch (mime) {
    case "image/jpeg":
      return ".jpg"
    case "image/png":
      return ".png"
    case "image/gif":
      return ".gif"
    case "image/webp":
      return ".webp"
    case "image/svg+xml":
      return ".svg"
    default:
      throw new Error(`Unsupported image type: ${mime}`)
  }
}

/**
 * Compresses an uploaded image in memory, unifying every raster format to webp:
 * - jpeg / gif (single frame or animated) → lossy webp at BLOG_IMG_QUALITY (default 85)
 * - png → lossless webp (screenshots must stay pixel-perfect)
 * - webp → kept as-is unless its longest edge exceeds MAX_EDGE
 * - svg → kept as-is (vector is already compact)
 * Falls back to the original buffer when compression does not help.
 */
export async function compressImage(
  buffer: Buffer,
  mime: string
): Promise<CompressedImage> {
  const ext = extForMime(mime)
  if (ext === ".svg") return { buffer, mime, ext }

  // animated:true 才读得到全部帧；多帧时 height 是总高，单帧高在 pageHeight
  const meta = await sharp(buffer, { animated: true }).metadata()
  const pages = meta.pages ?? 1
  const animated = pages > 1
  const frameHeight = meta.pageHeight ?? meta.height ?? 0
  const longestEdge = Math.max(meta.width ?? 0, frameHeight)

  // 已是目标格式：不重编码（二次有损只会掉清晰度），只在超尺寸时降采样
  if (ext === ".webp" && longestEdge <= MAX_EDGE) {
    return { buffer, mime, ext }
  }
  if (animated && (meta.width ?? 0) * frameHeight * pages > MAX_ANIMATED_PIXELS) {
    return { buffer, mime, ext }
  }

  const quality = imageCompressQuality()
  const pipeline = sharp(buffer, { animated })
    .rotate()
    .resize({
      width: MAX_EDGE,
      height: MAX_EDGE,
      fit: "inside",
      withoutEnlargement: true,
    })
  const webpBuffer =
    ext === ".png"
      ? await pipeline.webp({ lossless: true }).toBuffer()
      : await pipeline
          .webp({
            // 超尺寸 webp 重编码会叠加代损，略升质量补偿
            quality: ext === ".webp" ? Math.min(100, quality + 10) : quality,
            smartSubsample: true,
          })
          .toBuffer()

  if (webpBuffer.length >= buffer.length) {
    return { buffer, mime, ext }
  }
  return { buffer: webpBuffer, mime: "image/webp", ext: ".webp" }
}

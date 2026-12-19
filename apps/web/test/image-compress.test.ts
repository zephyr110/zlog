import { describe, expect, it } from "vitest"
import sharp from "sharp"
import { compressImage } from "@/lib/image-compress"

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2563eb"/>
      <stop offset="1" stop-color="#f59e0b"/>
    </linearGradient>
  </defs>
  <rect width="240" height="160" fill="url(#g)"/>
  <circle cx="120" cy="80" r="50" fill="#fff" fill-opacity="0.7"/>
</svg>`

describe("compressImage", () => {
  it("passes SVG through untouched", async () => {
    const svg = Buffer.from(SVG)
    const out = await compressImage(svg, "image/svg+xml")
    expect(out.mime).toBe("image/svg+xml")
    expect(out.ext).toBe(".svg")
    expect(out.buffer).toBe(svg)
  })

  it("passes a within-limit WebP through without re-encoding", async () => {
    const webp = await sharp(Buffer.from(SVG)).webp({ quality: 90 }).toBuffer()
    const out = await compressImage(webp, "image/webp")
    expect(out.mime).toBe("image/webp")
    expect(out.ext).toBe(".webp")
    expect(out.buffer).toBe(webp)
  })

  it("converts JPEG to a smaller lossy WebP", async () => {
    const jpeg = await sharp(Buffer.from(SVG)).jpeg({ quality: 95 }).toBuffer()
    const out = await compressImage(jpeg, "image/jpeg")
    expect(out.mime).toBe("image/webp")
    expect(out.ext).toBe(".webp")
    expect(out.buffer.length).toBeLessThan(jpeg.length)
    const meta = await sharp(out.buffer).metadata()
    expect(meta.format).toBe("webp")
    expect(meta.width).toBe(240)
    expect(meta.height).toBe(160)
  })

  it("converts PNG to lossless WebP (pixel-identical)", async () => {
    const png = await sharp(Buffer.from(SVG)).png().toBuffer()
    const out = await compressImage(png, "image/png")
    expect(out.mime).toBe("image/webp")
    expect(out.ext).toBe(".webp")
    expect(out.buffer.length).toBeLessThan(png.length)
    const [before, after] = await Promise.all([
      sharp(png).removeAlpha().raw().toBuffer(),
      sharp(out.buffer).removeAlpha().raw().toBuffer(),
    ])
    expect(after.equals(before)).toBe(true)
  })

  it("converts an animated GIF to an animated WebP keeping every frame", async () => {
    const W = 64
    const H = 48
    const pages = 4
    const raw = Buffer.alloc(W * H * 3 * pages)
    for (let p = 0; p < pages; p++) {
      for (let i = 0; i < W * H; i++) {
        raw[(p * W * H + i) * 3] = p * 60 + (i % 256)
        raw[(p * W * H + i) * 3 + 1] = (i % 64) * 3
        raw[(p * W * H + i) * 3 + 2] = (i * p) % 256
      }
    }
    const gif = await sharp(raw, {
      raw: { width: W, height: H * pages, channels: 3, pageHeight: H },
    })
      .gif()
      .toBuffer()
    const out = await compressImage(gif, "image/gif")
    expect(out.mime).toBe("image/webp")
    expect(out.ext).toBe(".webp")
    expect(out.buffer.length).toBeLessThan(gif.length)
    const meta = await sharp(out.buffer, { animated: true }).metadata()
    expect(meta.format).toBe("webp")
    expect(meta.pages).toBe(pages)
    expect(meta.pageHeight).toBe(H)
  })

  it("downscales images whose longest edge exceeds 4096", async () => {
    const wide = `<svg xmlns="http://www.w3.org/2000/svg" width="4200" height="64">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#2563eb"/>
          <stop offset="1" stop-color="#f59e0b"/>
        </linearGradient>
      </defs>
      <rect width="4200" height="64" fill="url(#g)"/>
    </svg>`
    const png = await sharp(Buffer.from(wide)).png().toBuffer()
    const out = await compressImage(png, "image/png")
    expect(out.ext).toBe(".webp")
    const meta = await sharp(out.buffer).metadata()
    expect(meta.width).toBe(4096)
    expect(meta.height).toBeLessThanOrEqual(64)
  })
})

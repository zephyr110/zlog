import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { inflateSync } from "node:zlib"
import { fileURLToPath } from "node:url"
import { trayMenuLabels } from "../electron/tray"

describe("trayMenuLabels", () => {
  it("中文菜单：立即同步之后是检查更新，退出在最后", () => {
    expect(trayMenuLabels("zh")).toEqual([
      "打开",
      "设置",
      "立即同步",
      "检查更新",
      "退出",
    ])
  })

  it("英文菜单顺序与中文一致，且不含汉字", () => {
    const labels = trayMenuLabels("en")
    expect(labels).toEqual([
      "Open",
      "Settings",
      "Sync Now",
      "Check for Updates",
      "Quit",
    ])
    for (const label of labels) {
      expect(label).not.toMatch(/[\u4e00-\u9fff]/)
    }
  })
})

/** 模板图的画布尺寸与 alpha 包围盒。gen-icons 写出的 PNG 是 RGBA、
 *  每行 filter 0，这里只需要 alpha 通道。 */
function templateInk(file: string) {
  const buf = readFileSync(
    fileURLToPath(new URL(`../assets/${file}`, import.meta.url))
  )
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  const idat: Buffer[] = []
  for (let pos = 8; pos < buf.length; ) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString("ascii", pos + 4, pos + 8)
    if (type === "IDAT") idat.push(buf.subarray(pos + 8, pos + 8 + len))
    else if (type === "IEND") break
    pos += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (raw[y * (width * 4 + 1) + 1 + x * 4 + 3] > 32) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return {
    width,
    height,
    inkWidth: maxX - minX + 1,
    inkHeight: maxY - minY + 1,
  }
}

describe("macOS 菜单栏模板尺寸", () => {
  it("画布 18pt / @2x 36px，图形按 12pt 光学尺寸居中留白（与系统字形等高）", () => {
    const one = templateInk("trayTemplate.png")
    expect([one.width, one.height]).toEqual([18, 18])
    expect(one.inkWidth).toBeGreaterThanOrEqual(11)
    expect(one.inkWidth).toBeLessThanOrEqual(13)
    expect(one.inkHeight).toBeGreaterThanOrEqual(11)
    expect(one.inkHeight).toBeLessThanOrEqual(13)

    const two = templateInk("trayTemplate@2x.png")
    expect([two.width, two.height]).toEqual([36, 36])
    expect(two.inkWidth).toBeGreaterThanOrEqual(22)
    expect(two.inkWidth).toBeLessThanOrEqual(24)
    expect(two.inkHeight).toBeGreaterThanOrEqual(23)
    expect(two.inkHeight).toBeLessThanOrEqual(25)
  })
})

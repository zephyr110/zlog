import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { inflateSync } from "node:zlib"
import { fileURLToPath } from "node:url"
import { trayMenuLabels, updateTrayDbStatus } from "../electron/tray"
import type { Tray } from "electron"
import {
  TRAY_CANVAS_PT,
  TRAY_INK_PT,
  TRAY_TEMPLATES,
  boxDownsampleTemplate,
} from "../scripts/tray-template.mjs"

describe("trayMenuLabels", () => {
  it("中文菜单：打开 → 设置 → 检查更新 → 退出", () => {
    expect(trayMenuLabels("zh")).toEqual([
      "打开",
      "设置",
      "检查更新",
      "退出",
    ])
  })

  it("英文菜单顺序与中文一致，且不含汉字", () => {
    const labels = trayMenuLabels("en")
    expect(labels).toEqual([
      "Open",
      "Settings",
      "Check for Updates",
      "Quit",
    ])
    for (const label of labels) {
      expect(label).not.toMatch(/[\u4e00-\u9fff]/)
    }
  })
})

describe("updateTrayDbStatus", () => {
  function fakeTray() {
    const setToolTip = vi.fn()
    return { tray: { setToolTip } as unknown as Tray, setToolTip }
  }

  it("本地模式与空状态不带后缀", () => {
    const { tray, setToolTip } = fakeTray()
    updateTrayDbStatus(tray, { configured: false, connected: false })
    expect(setToolTip).toHaveBeenLastCalledWith("Zlog")
    updateTrayDbStatus(tray, null)
    expect(setToolTip).toHaveBeenLastCalledWith("Zlog")
  })

  it("云端模式显示连接状态后缀（跟随语言）", () => {
    const { tray, setToolTip } = fakeTray()
    updateTrayDbStatus(tray, { configured: true, connected: true }, "zh")
    expect(setToolTip).toHaveBeenLastCalledWith("Zlog ✓ 已连接 Neon")
    updateTrayDbStatus(tray, { configured: true, connected: false }, "zh")
    expect(setToolTip).toHaveBeenLastCalledWith("Zlog ⚠ 数据库连接异常")
    updateTrayDbStatus(tray, { configured: true, connected: true }, "en")
    expect(setToolTip).toHaveBeenLastCalledWith("Zlog ✓ Connected to Neon")
    updateTrayDbStatus(tray, { configured: true, connected: false }, "en")
    expect(setToolTip).toHaveBeenLastCalledWith("Zlog ⚠ Database connection error")
  })
})

/** alpha 覆盖度 > 32 的包围盒。 */
function inkBounds(
  width: number,
  height: number,
  alphaAt: (x: number, y: number) => number
) {
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alphaAt(x, y) > 32) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    inkWidth: maxX - minX + 1,
    inkHeight: maxY - minY + 1,
  }
}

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
  const stride = width * 4 + 1
  return {
    width,
    height,
    ...inkBounds(width, height, (x, y) => raw[y * stride + 1 + x * 4 + 3]),
  }
}

describe("macOS 菜单栏模板尺寸", () => {
  it("画布 18pt / @2x 36px，图形墨迹 14×14pt 且居中", () => {
    for (const { size, file } of TRAY_TEMPLATES) {
      const ink = templateInk(file)
      expect([ink.width, ink.height]).toEqual([size, size])
      // 高度是标定量：1x 恰 14px，@2x 恰 28px
      expect(ink.inkHeight).toBe(TRAY_INK_PT * (size / TRAY_CANVAS_PT))
      // 居中：两轴留白各自相差不超过 1px（奇数边长无法绝对居中）
      expect(ink.minX).toBe(Math.floor((size - ink.inkWidth) / 2))
      expect(ink.minY).toBe(Math.floor((size - ink.inkHeight) / 2))
      expect(size - 1 - ink.maxX - ink.minX).toBeLessThanOrEqual(1)
      expect(size - 1 - ink.maxY - ink.minY).toBeLessThanOrEqual(1)
      // 14pt 墨迹在 18pt 画布内，四周仍有留白
      expect(ink.minX).toBeGreaterThan(0)
      expect(ink.minY).toBeGreaterThan(0)
    }
  })
})

/** 深底白色矩形源图，模拟 tray-mark.png 的「图形 + 四周底色」。 */
function syntheticMark(
  width: number,
  height: number,
  mark: { x: number; y: number; w: number; h: number }
) {
  const data = Buffer.alloc(width * height * 4)
  for (let y = mark.y; y < mark.y + mark.h; y++) {
    for (let x = mark.x; x < mark.x + mark.w; x++) {
      const o = (y * width + x) * 4
      data[o] = data[o + 1] = data[o + 2] = data[o + 3] = 255
    }
  }
  return { width, height, data }
}

function squareInk(rgba: Buffer, size: number) {
  return inkBounds(size, size, (x, y) => rgba[(y * size + x) * 4 + 3])
}

describe("boxDownsampleTemplate", () => {
  it("竖长图形：高度恰为 14pt，两轴居中", () => {
    // 60:100 的竖长图形（源图 100×120，四周留白）
    const src = syntheticMark(100, 120, { x: 20, y: 10, w: 60, h: 100 })
    for (const { size } of TRAY_TEMPLATES) {
      const ink = squareInk(boxDownsampleTemplate(src, size), size)
      const height = TRAY_INK_PT * (size / TRAY_CANVAS_PT)
      expect(ink.inkHeight).toBe(height)
      expect(ink.inkWidth).toBe(Math.round((60 * height) / 100))
      expect(ink.minX).toBe(Math.floor((size - ink.inkWidth) / 2))
      expect(ink.minY).toBe(Math.floor((size - ink.inkHeight) / 2))
    }
  })

  it("横宽图形：按高度放大后超宽，夹到画布宽度", () => {
    // 80:60：按 14pt 高度会是 19×14，超宽 → 夹到 18×14
    const src = syntheticMark(80, 60, { x: 0, y: 0, w: 80, h: 60 })
    const ink = squareInk(
      boxDownsampleTemplate(src, TRAY_CANVAS_PT),
      TRAY_CANVAS_PT
    )
    expect(ink.inkWidth).toBe(TRAY_CANVAS_PT)
    expect(ink.inkHeight).toBe(14)
    expect(ink.minX).toBe(0)
    expect(ink.minY).toBe(Math.floor((TRAY_CANVAS_PT - 14) / 2))
  })

  it("超宽图形夹到画布宽度，不溢出", () => {
    const src = syntheticMark(360, 100, { x: 20, y: 20, w: 320, h: 60 })
    const ink = squareInk(
      boxDownsampleTemplate(src, TRAY_CANVAS_PT),
      TRAY_CANVAS_PT
    )
    expect(ink.inkWidth).toBe(TRAY_CANVAS_PT)
    expect(ink.minX).toBe(0)
    expect(ink.inkHeight).toBe(3)
  })
})

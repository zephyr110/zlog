// 菜单栏模板图（macOS）：画布 18pt；墨迹高度对齐 financial-signal 的
// tray 图标——其 alpha 包围盒 15×18 @1x、31×36 @2x，上下贴边。
// 文件名以 Template 结尾，1x + @2x 由 electron/tray.ts 编进同一张 NativeImage。
export const TRAY_CANVAS_PT = 18
export const TRAY_INK_PT = 18
export const TRAY_INK_RATIO = TRAY_INK_PT / TRAY_CANVAS_PT
export const TRAY_TEMPLATES = [
  { size: TRAY_CANVAS_PT, file: "trayTemplate.png" },
  { size: TRAY_CANVAS_PT * 2, file: "trayTemplate@2x.png" },
]

/** 亮度 → 模板 alpha：亮部（图形）变黑色不透明，暗部（底色）变透明；
 *  阈值附近线性过渡，保留抗锯齿边缘。 */
export function toTemplateAlpha(src) {
  const { width, height, data } = src
  const out = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    const lum = (data[o] + data[o + 1] + data[o + 2]) / 3
    // 系数 2.55：图形中心像素 alpha 达 255（2 会停在 244，菜单栏里约 4% 半透明）
    const alpha = Math.max(0, Math.min(255, Math.round((lum - 128) * 2.55)))
    out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = alpha
  }
  return out
}

/** 菜单栏模板图标：裁剪包围盒 → 按高度缩放到 TRAY_INK_PT（超宽再夹到画布内），
 *  居中留白。以高度为准是因为标定的就是参考 tray 图标的墨迹高度。 */
export function boxDownsampleTemplate(src, size) {
  const alpha = toTemplateAlpha(src)
  const { width, height } = src
  // 图形包围盒（alpha 覆盖度 > 32 的像素）
  let minX = width, minY = height, maxX = -1, maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alpha[(y * width + x) * 4 + 3] > 32) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return Buffer.alloc(size * size * 4) // 全透明兜底
  const bw = maxX - minX + 1, bh = maxY - minY + 1
  const ink = Math.max(1, Math.round(size * TRAY_INK_RATIO))
  const scale = Math.min(ink / bh, size / bw)
  const sw = Math.max(1, Math.round(bw * scale))
  const sh = Math.max(1, Math.round(bh * scale))
  const offX = Math.floor((size - sw) / 2)
  const offY = Math.floor((size - sh) / 2)
  const out = Buffer.alloc(size * size * 4)
  // 面积平均：每个输出像素对源覆盖区域求 alpha 均值（最近邻会锯齿）
  for (let y = 0; y < sh; y++) {
    const sy0 = Math.floor(y / scale)
    // 非整数缩放时终点会越过裁剪框；不夹住的话末行/末列读到框外（undefined→0），
    // 墨迹边缘会被吃掉 1px。
    const sy1 = Math.min(bh, Math.max(sy0 + 1, Math.floor((y + 1) / scale)))
    for (let x = 0; x < sw; x++) {
      const sx0 = Math.floor(x / scale)
      const sx1 = Math.min(bw, Math.max(sx0 + 1, Math.floor((x + 1) / scale)))
      let sum = 0
      let n = 0
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          sum += alpha[((minY + sy) * width + (minX + sx)) * 4 + 3]
          n++
        }
      }
      out[((offY + y) * size + offX + x) * 4 + 3] = Math.round(sum / n)
    }
  }
  return out
}

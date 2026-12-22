import { ensureGaArchives, isGaConfigured } from "@/lib/ga-analytics"
import { ensureVercelArchives, isVercelAnalyticsConfigured } from "@/lib/vercel-analytics"

/**
 * 后台归档回填（fire-and-forget，所有错误吞掉并记录）。
 *
 * - GA4：最多 14 个月 × 每批 3 个月 → 至多 ~5 批；幂等，一批没有新归档即停。
 * - Vercel：归档仍在 30 天保留期内、尚未归档的过去月份，一次即完。
 *
 * 调用点：桌面端启动（instrumentation.ts，ZLOG_DESKTOP_KEY guard）。
 * 托管端（Vercel）不做 boot 回填 —— serverless 冷启动频繁且函数会被
 * 终止；那里依赖 API 请求内的内联回填（每次 ≤3 个月，渐进补齐）。
 */
export async function backgroundArchiveAll(): Promise<void> {
  // 未配置的数据源直接跳过：否则会先查库再在取数时报缺凭证
  if (isGaConfigured()) {
    for (let i = 0; i < 10; i++) {
      let done = 0
      try {
        done = await ensureGaArchives()
      } catch (err) {
        console.error("[analytics] GA archive backfill failed:", err)
        break
      }
      if (done === 0) break
    }
  }
  if (isVercelAnalyticsConfigured()) {
    try {
      await ensureVercelArchives()
    } catch (err) {
      console.error("[analytics] Vercel archive failed:", err)
    }
  }
}

/** 延迟一帧再触发，避免拖慢应用启动。 */
export function backgroundArchiveAllSoon(): void {
  setTimeout(() => {
    void backgroundArchiveAll()
  }, 1500)
}

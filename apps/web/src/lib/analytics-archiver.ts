import { ensureGaArchives, isGaConfigured } from "@/lib/ga-analytics"
import { ensureVercelArchives, isVercelAnalyticsConfigured } from "@/lib/vercel-analytics"

/**
 * 后台归档回填（fire-and-forget，错误吞掉并记录），桌面端启动时调用
 * （instrumentation.ts）。托管端靠 API 请求内的内联回填。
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

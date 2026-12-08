import { timingSafeEqual } from "node:crypto"

/**
 * 共享密钥的常量时间比较：桌面壳用每安装随机 key（`ZLOG_DESKTOP_KEY` ↔
 * `x-zlog-desktop-key`），Vercel Cron 用 `CRON_SECRET` 的 Bearer。
 * 纯函数，便于脱离 Request 单测。
 */
export function validateSharedSecret(
  supplied: string | null,
  expected: string | undefined
): boolean {
  if (!expected || !supplied) return false
  const a = Buffer.from(supplied)
  const b = Buffer.from(expected)
  // timingSafeEqual throws on length mismatch — compare lengths first.
  // The length of a per-install random key is not itself a secret.
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/** 桌面通道的历史名称，调用点众多，保留别名。 */
export const validateDesktopKey = validateSharedSecret

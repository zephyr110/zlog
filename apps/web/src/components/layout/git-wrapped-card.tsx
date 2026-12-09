/** GitHub Wrapped 年度卡片：首页横幅与 /about 共用，用户名来自站点设置。
 *  API 的 theme=1 为浅色、theme=0 为深色，两张按站点主题互斥显示。 */
const GIT_WRAPPED_YEAR = 2026

/** encode 一下，手改 DB 的脏值也拼不出非法 URL。 */
function wrappedHref(username: string): string {
  return `https://git-wrapped.com/${GIT_WRAPPED_YEAR}/${encodeURIComponent(username)}`
}

function wrappedSrc(username: string, theme: 0 | 1): string {
  return `https://git-wrapped.com/api/github/wrapped-card?username=${encodeURIComponent(username)}&theme=${theme}`
}

export function GitWrappedCard({ username }: { username: string }) {
  if (!username) return null
  const alt = `@${username}'s GitHub Wrapped ${GIT_WRAPPED_YEAR}`
  // 原图 1200×630 方角，圆角与描边由外层裁剪；尺寸随容器宽度缩放。
  return (
    <>
      <a
        href={wrappedHref(username)}
        target="_blank"
        rel="noopener noreferrer"
        className="block overflow-hidden rounded-2xl border transition-opacity hover:opacity-90 dark:hidden"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 第三方年度卡片，不走 next/image 域配置 */}
        <img
          src={wrappedSrc(username, 1)}
          alt={alt}
          width={600}
          height={315}
          loading="lazy"
          className="block h-auto w-full"
        />
      </a>
      <a
        href={wrappedHref(username)}
        target="_blank"
        rel="noopener noreferrer"
        className="hidden overflow-hidden rounded-2xl border transition-opacity hover:opacity-90 dark:block"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 同上 */}
        <img
          src={wrappedSrc(username, 0)}
          alt={alt}
          width={600}
          height={315}
          loading="lazy"
          className="block h-auto w-full"
        />
      </a>
    </>
  )
}

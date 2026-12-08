/**
 * 桌面端 UI 偏好存 cookie 而不是 localStorage：本地服务每次启动换随机端口，
 * localStorage 按 origin 隔离、重启就丢；cookie 只认 host，Electron 默认
 * 会话又会落盘，重启后仍在。写入口在客户端，折叠态由 layout 在服务端读取后
 * 作为首帧 props 下发，避免「先展开、挂载后再收拢」的跳动。
 */
export const SIDEBAR_COLLAPSED_COOKIE = "zlog.desktop.readingSidebarCollapsed"
export const LAST_READING_COOKIE = "zlog.desktop.lastReadingPath"
export const LAST_WRITING_COOKIE = "zlog.desktop.lastWritingPath"

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365

export function readDesktopPref(name: string): string | null {
  if (typeof document === "undefined") return null
  try {
    const prefix = `${name}=`
    const row = document.cookie
      .split("; ")
      .find((entry) => entry.startsWith(prefix))
    return row ? decodeURIComponent(row.slice(prefix.length)) : null
  } catch {
    return null
  }
}

export function writeDesktopPref(name: string, value: string): void {
  if (typeof document === "undefined") return
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${ONE_YEAR_SECONDS}; SameSite=Lax`
  } catch {}
}

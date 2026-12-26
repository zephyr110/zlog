"use client"

import { useSyncExternalStore } from "react"
import { ADMIN_SESSION_EVENT, hasAdminSession } from "@/lib/api-client"

function subscribe(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange)
  window.addEventListener(ADMIN_SESSION_EVENT, onStoreChange)
  return () => {
    window.removeEventListener("storage", onStoreChange)
    window.removeEventListener(ADMIN_SESSION_EVENT, onStoreChange)
  }
}

// 服务端快照恒为 false（root layout 不能读 cookies）；水合后经事件重读，
// 无 hydration mismatch。
function getServerSnapshot() {
  return false
}

/**
 * 客户端管理员会话标记（localStorage，不含 token）。同标签页登录/登出走
 * ADMIN_SESSION_EVENT，跨标签页走原生 storage 事件。
 */
export function useAdminSession(): boolean {
  return useSyncExternalStore(subscribe, hasAdminSession, getServerSnapshot)
}

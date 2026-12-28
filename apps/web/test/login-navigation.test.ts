import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * 登录/退出跳转守护 — 静态源文本断言。
 * Next 16 里 router.push() 后同 tick 再调 router.refresh() 会排成两次 RSC
 * 请求，第二次返回前不提交跳转：它一慢（桌面端远端库超时）页面就停在
 * 登录页，toast 却已弹出。push 本身就是新鲜拉取（dynamic staleTime 为 0）。
 */
function code(src: string): string {
  return src.replace(/\/\/.*$/gm, "")
}

const loginSrc = code(
  readFileSync(join(__dirname, "../src/app/admin/login/page.tsx"), "utf8")
)
const sidebarSrc = code(
  readFileSync(
    join(__dirname, "../src/components/admin/admin-sidebar.tsx"),
    "utf8"
  )
)

describe("登录成功跳转", () => {
  it("push 仪表盘后不补 router.refresh()", () => {
    const start = loginSrc.indexOf('toast.success(t("admin.welcomeBack"))')
    expect(start).toBeGreaterThan(-1)
    const end = loginSrc.indexOf("} else {", start)
    const branch = loginSrc.slice(start, end)
    expect(branch).toContain('router.push("/admin/dashboard")')
    expect(branch).not.toMatch(/router\.refresh\s*\(/)
  })
})

describe("退出登录跳转", () => {
  it("handleLogout push 登录页后不补 router.refresh()", () => {
    const start = sidebarSrc.indexOf("function handleLogout()")
    expect(start).toBeGreaterThan(-1)
    const body = sidebarSrc.slice(start, sidebarSrc.indexOf("}", start))
    expect(body).toContain('router.push("/admin/login")')
    expect(body).not.toMatch(/router\.refresh\s*\(/)
  })
})

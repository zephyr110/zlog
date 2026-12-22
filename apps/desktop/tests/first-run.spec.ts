import { test, expect, _electron as electron } from "@playwright/test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/**
 * 首启向导路径回归测试：此前向导从未被自动化覆盖，settings.js 因
 * contextBridge 全局绑定重名（`const zlog`）整脚本失效、点保存毫无反应
 * 的 bug 在真实安装里被用户发现。此测试确保：向导渲染 → 保存 →
 * 服务器自动启动 → 博客窗口打开 → 配置落盘，全链路可工作。
 */
test("first-run wizard saves config and boots the blog server", async () => {
  const userData = mkdtempSync(join(tmpdir(), "zlog-e2e-fr-"))
  const app = await electron.launch({
    args: [join(__dirname, "..", "dist", "main.js")],
    env: { ...process.env, ZLOG_USER_DATA_DIR: userData },
  })

  try {
    // 1) 无配置启动 → 首启向导窗口
    const wizard = await app.firstWindow()
    await wizard.waitForLoadState("domcontentloaded")
    expect(wizard.url()).toContain("settings.html?mode=firstrun")

    // 2) 向导脚本必须正常运行：首启模式隐藏侧栏，保存按钮可用
    await expect(wizard.locator("#sidebar")).toBeHidden()
    await expect(wizard.locator("#saveBtn")).toBeVisible()

    // 3) 语言可在创建账号前切换，数据库连接默认折叠
    await expect(wizard.locator("#firstRunLang")).toBeVisible()
    expect(
      await wizard.locator("#databaseDetails").evaluate((el) => (el as HTMLDetailsElement).open)
    ).toBe(false)
    await wizard.locator('[data-lang-choice="en"]').click()
    await expect(wizard.locator("#title")).toHaveText("Zlog First-Time Setup")
    await expect(wizard.locator('[data-lang-choice="en"]')).toHaveAttribute(
      "aria-pressed",
      "true"
    )

    // 4) 展开数据库连接后填非 postgresql:// 的连接串：应被校验拦下并聚焦输入框
    await wizard.locator("#databaseDetails summary").click()
    await wizard.fill("#username", "admin")
    await wizard.fill("#password", "testpass123")
    await wizard.fill("#password2", "testpass123")
    await wizard.fill("#databaseUrl", "libsql://example.turso.io")
    await wizard.click("#saveBtn")
    await expect(wizard.locator("#databaseUrl")).toHaveAttribute("aria-invalid", "true")
    expect(
      await wizard.locator("#databaseDetails").evaluate((el) => (el as HTMLDetailsElement).open)
    ).toBe(true)

    // 5) 清空连接串后保存（本地模式）
    await wizard.fill("#databaseUrl", "")
    await wizard.click("#saveBtn")

    // 6) 向导关闭，博客窗口出现并加载本地服务器
    const blog = await app.waitForEvent("window", {
      predicate: (w) => w.url().startsWith("http://127.0.0.1:"),
      timeout: 120_000,
    })
    await blog.waitForLoadState("domcontentloaded")
    expect(blog.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)

    // 7) 配置已落盘（含随机生成的 desktopKey）
    const cfg = JSON.parse(readFileSync(join(userData, "zlog-config.json"), "utf8"))
    expect(cfg.adminUsername).toBe("admin")
    expect(cfg.desktopKey).toBeTruthy()

    // 8) 服务器已启动：数据库状态路由可达（未配连接串 → 本地 SQLite）
    const status = await blog.evaluate(async (key) => {
      const res = await fetch("/api/desktop/db-status", {
        headers: { "x-zlog-desktop-key": key },
      })
      return { status: res.status, body: await res.json() }
    }, cfg.desktopKey)
    expect(status.status).toBe(200)
    expect(status.body.configured).toBe(false)
    expect(status.body.connected).toBe(true)
    expect(status.body.dialect).toBe("sqlite")
  } finally {
    await app.close().catch(() => {})
    rmSync(userData, { recursive: true, force: true })
  }
})

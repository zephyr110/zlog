import { Tray, Menu, nativeImage } from "electron"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { ResolvedLang } from "./lang"

export interface TrayActions {
  onOpen: () => void
  onSettings: () => void
  onCheckUpdate: () => void
  onQuit: () => void
}

const TRAY_LABELS: Record<
  ResolvedLang,
  { open: string; settings: string; checkUpdate: string; quit: string }
> = {
  zh: {
    open: "打开",
    settings: "设置",
    checkUpdate: "检查更新",
    quit: "退出",
  },
  en: {
    open: "Open",
    settings: "Settings",
    checkUpdate: "Check for Updates",
    quit: "Quit",
  },
}

const DB_SUFFIX: Record<ResolvedLang, { connected: string; error: string }> = {
  zh: { connected: "✓ 已连接 Neon", error: "⚠ 数据库连接异常" },
  en: { connected: "✓ Connected to Neon", error: "⚠ Database connection error" },
}

/**
 * 托盘图标选择：
 * - macOS：模板图标（黑色图形 + alpha）。系统按菜单栏浅色/深色染成黑/白。
 *   createFromPath 只读一个文件，不会带上旁边的 @2x，所以这里用
 *   createFromBuffer({ scaleFactor: 2 }) 把 36px 标成 18pt，Retina 才不糊。
 * - Windows/Linux：模板图语义不适用，用彩色图标。
 * - 模板图缺失（派生失败/旧资源）时回退彩色图标；macOS 回退图也按
 *   18pt 缩放，与其他平台的 16px 区分开。
 */
function trayIcon(): Electron.NativeImage {
  if (process.platform === "darwin") {
    const template = macTrayTemplate()
    if (template) return template
  }
  const size = process.platform === "darwin" ? 18 : 16
  return nativeImage
    .createFromPath(join(__dirname, "..", "assets", "tray.png"))
    .resize({ width: size, height: size })
}

function readPng(file: string): Buffer | null {
  try {
    return existsSync(file) ? readFileSync(file) : null
  } catch {
    return null
  }
}

function macTrayTemplate(): Electron.NativeImage | null {
  const dir = join(__dirname, "..", "assets")
  const p1 = join(dir, "trayTemplate.png")
  const p2 = join(dir, "trayTemplate@2x.png")
  try {
    let image: Electron.NativeImage | null = null
    const retina = readPng(p2)
    if (retina) {
      image = nativeImage.createFromBuffer(retina, { scaleFactor: 2 })
      if (image.isEmpty()) image = null
    }
    const one = nativeImage.createFromPath(p1)
    if (image && !one.isEmpty()) {
      const { width, height } = one.getSize()
      image.addRepresentation({
        scaleFactor: 1,
        width,
        height,
        buffer: one.toPNG(),
      })
    } else if (!image && !one.isEmpty()) {
      image = one
    }
    if (!image || image.isEmpty()) return null
    image.setTemplateImage(true)
    return image
  } catch {
    return null
  }
}

/** 菜单顺序：打开 → 设置 → 检查更新 → 分隔 → 退出。 */
export function trayMenuLabels(lang: ResolvedLang): string[] {
  const labels = TRAY_LABELS[lang]
  return [labels.open, labels.settings, labels.checkUpdate, labels.quit]
}

function buildMenu(lang: ResolvedLang, actions: TrayActions): Menu {
  const labels = TRAY_LABELS[lang]
  return Menu.buildFromTemplate([
    { label: labels.open, click: actions.onOpen },
    { label: labels.settings, click: actions.onSettings },
    { label: labels.checkUpdate, click: actions.onCheckUpdate },
    { type: "separator" },
    { label: labels.quit, click: actions.onQuit },
  ])
}

export function createTray(actions: TrayActions, lang: ResolvedLang): Tray {
  const tray = new Tray(trayIcon())
  tray.setToolTip("Zlog")
  tray.setContextMenu(buildMenu(lang, actions))
  return tray
}

/** 语言切换后重建上下文菜单（托盘菜单文案跟随 resolved 语言）。 */
export function updateTrayLanguage(tray: Tray, lang: ResolvedLang, actions: TrayActions): void {
  tray.setContextMenu(buildMenu(lang, actions))
}

type DbStatusDetail = {
  configured?: boolean
  connected?: boolean
  dialect?: string | null
}

/** 托盘 tooltip：云端模式显示连接状态，本地模式与传入空值时不带后缀。 */
export function updateTrayDbStatus(
  tray: Tray,
  detail?: unknown,
  lang: ResolvedLang = "zh"
): void {
  const d = (detail ?? {}) as DbStatusDetail
  const suffix = d.configured
    ? ` ${d.connected ? DB_SUFFIX[lang].connected : DB_SUFFIX[lang].error}`
    : ""
  tray.setToolTip(`Zlog${suffix}`)
}

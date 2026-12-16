import { createElement } from "react"
import type { LucideProps } from "lucide-react"
import {
  Monitor,
  Server,
  Bot,
  Package,
  Wrench,
  Smartphone,
  FileText,
  BookOpen,
  Code,
  Palette,
  Camera,
  Music,
  Coffee,
  Globe,
  Heart,
  Star,
  Zap,
  Layers,
  Terminal,
  Gamepad2,
  Plane,
  Leaf,
  Lightbulb,
  Database,
  CpuAi,
  BrainCircuit,
  Sparkles,
  MessageSquareCode,
  CodeXml,
  Braces,
  GitBranch,
  Bug,
  type LucideIcon,
} from "lucide-react"

// 后台只能从这个白名单里选图标：动态 import lucide 整个包会打爆客户端产物。
// 已持久化的未知名字回退 file-text，不因旧数据/手改库让导航整块渲染失败。
export const CATEGORY_ICONS = {
  monitor: Monitor,
  server: Server,
  bot: Bot,
  package: Package,
  wrench: Wrench,
  smartphone: Smartphone,
  "file-text": FileText,
  "book-open": BookOpen,
  code: Code,
  palette: Palette,
  camera: Camera,
  music: Music,
  coffee: Coffee,
  globe: Globe,
  heart: Heart,
  star: Star,
  zap: Zap,
  layers: Layers,
  terminal: Terminal,
  gamepad2: Gamepad2,
  plane: Plane,
  leaf: Leaf,
  lightbulb: Lightbulb,
  database: Database,
  "cpu-ai": CpuAi,
  "brain-circuit": BrainCircuit,
  sparkles: Sparkles,
  "message-square-code": MessageSquareCode,
  "code-xml": CodeXml,
  braces: Braces,
  "git-branch": GitBranch,
  bug: Bug,
} as const satisfies Record<string, LucideIcon>

export type CategoryIconName = keyof typeof CATEGORY_ICONS

export const CATEGORY_ICON_NAMES = Object.keys(
  CATEGORY_ICONS
) as CategoryIconName[]

export const DEFAULT_CATEGORY_ICON: CategoryIconName = "file-text"

export function isCategoryIconName(value: unknown): value is CategoryIconName {
  // hasOwn：`in` 会命中原型链上的 constructor/__proto__，手改库的脏值会渲染崩溃。
  return typeof value === "string" && Object.hasOwn(CATEGORY_ICONS, value)
}

export function getCategoryIcon(name: string | null | undefined): LucideIcon {
  return isCategoryIconName(name)
    ? CATEGORY_ICONS[name]
    : CATEGORY_ICONS[DEFAULT_CATEGORY_ICON]
}

/**
 * 渲染白名单图标。用 createElement 而非 `const Icon = ...; <Icon />`：
 * React Compiler 会把查表结果误判为渲染期创建组件（react-hooks/static-components）。
 */
export function CategoryIcon({
  name,
  ...props
}: { name: string | null | undefined } & LucideProps) {
  return createElement(getCategoryIcon(name), props)
}

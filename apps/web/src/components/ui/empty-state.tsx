import { type ReactNode } from "react"
import { cn } from "@/lib/utils"

/** 空态 / 错误态文案统一排版：标题 16px 半粗前景色，描述 14px 弱化色。
 *  AdminBlockEmpty 与手写空态共用这两个常量，别在调用处另设字号。 */
export const EMPTY_STATE_TITLE_CLASS = "text-base font-semibold text-foreground"
export const EMPTY_STATE_DESC_CLASS = "text-sm text-muted-foreground"

interface EmptyStateProps {
  icon?: ReactNode
  /** Plain string or rich nodes (e.g. <Trans />). */
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  /** `lg` uses py-24 to match public feed empty blocks; default py-20 (admin). */
  size?: "md" | "lg"
  /** Override padding / layout — e.g. py-0 inside a flex-1 wrapper. */
  className?: string
  /** Heading level — public feeds use h2, admin cards use h3. */
  titleAs?: "h2" | "h3"
  /** Extra classes on the icon circle (e.g. size-16 mb-4). */
  iconClassName?: string
  titleClassName?: string
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  size = "md",
  className,
  titleAs: TitleTag = "h3",
  iconClassName,
  titleClassName,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        size === "lg" ? "py-24" : "py-20",
        className
      )}
    >
      {icon && (
        <div
          className={cn(
            "mb-6 flex size-20 items-center justify-center rounded-full bg-muted",
            iconClassName
          )}
        >
          {icon}
        </div>
      )}
      <TitleTag className={cn("mb-2", EMPTY_STATE_TITLE_CLASS, titleClassName)}>
        {title}
      </TitleTag>
      {description && (
        <p className={cn("mb-4 max-w-md", EMPTY_STATE_DESC_CLASS)}>
          {description}
        </p>
      )}
      {action}
    </div>
  )
}

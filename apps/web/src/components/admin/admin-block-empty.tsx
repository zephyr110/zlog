"use client"

import { Inbox } from "lucide-react"
import { useT } from "@/components/layout/trans"
import {
  EMPTY_STATE_DESC_CLASS,
  EMPTY_STATE_TITLE_CLASS,
} from "@/components/ui/empty-state"
import { cn } from "@/lib/utils"

type AdminBlockEmptyProps = {
  /** Extra classes on the outer flex box (e.g. min-h for chart cards). */
  className?: string
  /** Leading icon; defaults to Inbox. */
  icon?: React.ReactNode
  /** Heading line; defaults to “暂无数据”. */
  title?: React.ReactNode
  /** Optional supporting line under the title (same muted style everywhere). */
  description?: React.ReactNode
  /** Optional control rendered under the message (e.g. clear a filter). */
  action?: React.ReactNode
}

/**
 * Compact empty placeholder for admin cards/blocks — Inbox + “暂无数据”,
 * centered both axes. Typography matches EmptyState (16px semibold title,
 * 14px muted description) so in-card placeholders and page-level empty
 * states read as one system.
 */
export function AdminBlockEmpty({
  className,
  icon,
  title,
  description,
  action,
}: AdminBlockEmptyProps) {
  const { t } = useT()
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-4 py-8 text-center",
        className
      )}
    >
      {icon ?? (
        <Inbox
          className="size-8 shrink-0 text-muted-foreground opacity-50"
          aria-hidden
        />
      )}
      <p className={EMPTY_STATE_TITLE_CLASS}>{title ?? t("admin.noData")}</p>
      {description && (
        <p className={cn("max-w-md", EMPTY_STATE_DESC_CLASS)}>{description}</p>
      )}
      {action}
    </div>
  )
}

"use client"

import { ArrowDown, ArrowUp, SquarePen, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { IconButton } from "@/components/ui/icon-button"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip"
import { useT } from "@/components/layout/trans"
import { CategoryIcon } from "@/lib/category-icons"
import {
  localizedCategoryDesc,
  localizedCategoryLabel,
  type NavCategoryDef,
} from "@/lib/categories"

interface CategoryRowProps {
  category: NavCategoryDef
  isFirst: boolean
  isLast: boolean
  busy: boolean
  onMove: (direction: "up" | "down") => void
  onEdit: () => void
  onDelete: () => void
}

export function CategoryRow({
  category,
  isFirst,
  isLast,
  busy,
  onMove,
  onEdit,
  onDelete,
}: CategoryRowProps) {
  const { t, locale } = useT()
  const desc = localizedCategoryDesc(category, locale)

  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-3">
      <div
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
      >
        <CategoryIcon name={category.icon} size={18} />
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <p className="truncate font-medium">
            {localizedCategoryLabel(category, locale)}
          </p>
          <Badge
            variant="secondary"
            className="shrink-0 font-mono text-[11px]"
          >
            {category.key}
          </Badge>
        </div>
        {desc && (
          <p className="truncate text-sm text-muted-foreground">{desc}</p>
        )}
      </div>

      {/* 窄屏操作区换到下一行，否则名称与标识徽标会被挤成省略号。 */}
      <div className="flex w-full shrink-0 items-center justify-end gap-1.5 sm:w-auto">
        <Tooltip>
          <TooltipTrigger
            render={
              <IconButton
                size="sm"
                aria-label={t("admin.moveUp") as string}
                disabled={busy || isFirst}
                onClick={() => onMove("up")}
              >
                <ArrowUp size={16} />
              </IconButton>
            }
          />
          <TooltipContent>{t("admin.moveUp") as string}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <IconButton
                size="sm"
                aria-label={t("admin.moveDown") as string}
                disabled={busy || isLast}
                onClick={() => onMove("down")}
              >
                <ArrowDown size={16} />
              </IconButton>
            }
          />
          <TooltipContent>{t("admin.moveDown") as string}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <IconButton
                size="sm"
                aria-label={t("admin.editCategory") as string}
                disabled={busy}
                onClick={onEdit}
              >
                <SquarePen size={16} />
              </IconButton>
            }
          />
          <TooltipContent>{t("admin.editCategory") as string}</TooltipContent>
        </Tooltip>
        <IconButton
          size="sm"
          aria-label={t("admin.delete") as string}
          disabled={busy}
          onClick={onDelete}
          className="hover:text-destructive"
        >
          <Trash2 size={16} />
        </IconButton>
      </div>
    </div>
  )
}

"use client"

import { ArrowDown, ArrowUp, Ellipsis, SquarePen, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { IconButton } from "@/components/ui/icon-button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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

      {/* 小屏四个操作收进 more 菜单，首行右侧只留一个按钮；sm+ 直接展开。 */}
      <div className="flex shrink-0 items-center justify-end gap-1.5">
        <div className="hidden items-center gap-1.5 sm:flex">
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
        <div className="sm:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t("admin.actions")}
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Ellipsis size={16} />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="min-w-36 whitespace-nowrap"
            >
              <DropdownMenuItem
                disabled={busy || isFirst}
                onClick={() => onMove("up")}
              >
                <ArrowUp />
                {t("admin.moveUp") as string}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={busy || isLast}
                onClick={() => onMove("down")}
              >
                <ArrowDown />
                {t("admin.moveDown") as string}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={busy} onClick={onEdit}>
                <SquarePen />
                {t("admin.editCategory") as string}
              </DropdownMenuItem>
              <DropdownMenuSeparator className="mx-1" />
              <DropdownMenuItem
                variant="destructive"
                disabled={busy}
                onClick={onDelete}
              >
                <Trash2 />
                {t("admin.delete") as string}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  )
}

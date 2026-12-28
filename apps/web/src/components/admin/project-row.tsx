"use client"

import { ArrowDown, ArrowUp, Ellipsis, FolderGit2, SquarePen, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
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
import { cn } from "@/lib/utils"
import { useT } from "@/components/layout/trans"
import { type Project } from "@zlog/database"

interface ProjectRowProps {
  project: Project
  isFirst: boolean
  isLast: boolean
  busy: boolean
  onMove: (direction: "up" | "down") => void
  onToggleVisible: (visible: boolean) => void
  onEdit: () => void
  onDelete: () => void
}

export function ProjectRow({
  project,
  isFirst,
  isLast,
  busy,
  onMove,
  onToggleVisible,
  onEdit,
  onDelete,
}: ProjectRowProps) {
  const { t } = useT()
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-4 rounded-xl border bg-card p-3 transition-opacity",
        !project.visible && "opacity-60"
      )}
    >
      {/* 封面缩略图（无封面 → 渐变占位） */}
      <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-md sm:w-40">
        {project.cover ? (
          // eslint-disable-next-line @next/next/no-img-element -- media-picker 产出 jsdelivr 外链，无需优化器
          <img
            src={project.cover}
            alt=""
            className={cn("h-full w-full object-cover", !project.visible && "grayscale")}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1c2333] via-[#2b3a67] to-[#131822]">
            <FolderGit2 className="size-6 text-white/70" aria-hidden />
          </div>
        )}
      </div>

      {/* 标题 + 简介 + 标签 */}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate font-medium">{project.title}</p>
        {project.description && (
          <p className="truncate text-sm text-muted-foreground">{project.description}</p>
        )}
        {project.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {project.tags.map((tag) => (
              <Badge key={tag} variant="secondary" className="text-[11px]">
                {tag}
              </Badge>
            ))}
          </div>
        )}
      </div>

      {/* 操作区：上架开关 → 上移/下移 → 编辑 → 删除。
          窄屏与中屏换到下一行，避免文字列被压到 0 宽、删除按钮被裁掉。 */}
      <div className="flex w-full shrink-0 items-center justify-end gap-1.5 lg:w-auto">
        <Switch
          checked={project.visible}
          disabled={busy}
          onCheckedChange={(checked) => onToggleVisible(checked)}
          aria-label={`${t("admin.projectVisible") as string}: ${project.title}`}
        />
        {/* 小屏四个操作收进 more 菜单，操作区只留开关 + 菜单按钮。 */}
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
          <IconButton
            size="sm"
            aria-label={t("admin.editProject") as string}
            onClick={onEdit}
          >
            <SquarePen size={16} />
          </IconButton>
          <IconButton
            size="sm"
            aria-label={t("admin.delete") as string}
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
                {t("admin.editProject") as string}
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

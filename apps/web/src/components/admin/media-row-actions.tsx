"use client"

import { Copy, Ellipsis, FileCode, Trash2 } from "lucide-react"
import { useT } from "@/components/layout/trans"
import type { MediaFile } from "@/components/admin/media-lightbox"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { IconButton } from "@/components/ui/icon-button"
import { cn } from "@/lib/utils"

/** Compact icon action row (copy URL / copy MD / delete), shared by the
 *  grid cards and the list rows. */
export function MediaRowActions({
  file,
  onCopyUrl,
  onCopyMarkdown,
  onDelete,
  collapseOnMobile = false,
}: {
  file: MediaFile
  onCopyUrl: (url: string) => void
  onCopyMarkdown: (url: string) => void
  onDelete: (file: MediaFile) => void
  /** 小屏把三个图标收进 More 菜单，给日期留出宽度（网格卡片用）。 */
  collapseOnMobile?: boolean
}) {
  const { t } = useT()
  return (
    <>
      <div
        className={cn(
          "items-center gap-0.5 shrink-0",
          collapseOnMobile ? "hidden md:flex" : "flex"
        )}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <IconButton
                size="sm"
                aria-label={t("admin.copyURL")}
                onClick={() => onCopyUrl(file.url)}
              >
                <Copy size={16} />
              </IconButton>
            }
          />
          <TooltipContent>{t("admin.copyURL")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <IconButton
                size="sm"
                aria-label={t("admin.copyMD")}
                onClick={() => onCopyMarkdown(file.url)}
              >
                <FileCode size={16} />
              </IconButton>
            }
          />
          <TooltipContent>{t("admin.copyMD")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <IconButton
                size="sm"
                aria-label={t("admin.deleteImage")}
                className="ml-auto hover:bg-destructive/10 hover:text-destructive"
                onClick={() => onDelete(file)}
              >
                <Trash2 size={16} />
              </IconButton>
            }
          />
          <TooltipContent>{t("admin.deleteImage")}</TooltipContent>
        </Tooltip>
      </div>
      {collapseOnMobile && (
        <div className="shrink-0 md:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t("admin.actions")}
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Ellipsis size={16} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-36 whitespace-nowrap">
              <DropdownMenuItem onClick={() => onCopyUrl(file.url)}>
                <Copy />
                {t("admin.copyURL")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onCopyMarkdown(file.url)}>
                <FileCode />
                {t("admin.copyMD")}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={() => onDelete(file)}
              >
                <Trash2 />
                {t("admin.deleteImage")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </>
  )
}

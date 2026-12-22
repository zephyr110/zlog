"use client"

import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { TruncateTooltip } from "@/components/ui/truncate-tooltip"
import { MediaRowActions } from "@/components/admin/media-row-actions"
import { MediaTagChips } from "@/components/admin/media-tag-chips"
import type { MediaFile } from "@/components/admin/media-lightbox"
import { useT } from "@/components/layout/trans"
import { Upload } from "lucide-react"
import { formatUtcDateTime } from "@/lib/date"
import { cn } from "@/lib/utils"
import type { PendingUpload } from "@/lib/upload"

export function MediaListSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      {/* Upload row — first in the live list, so reserve its slot. */}
      <div className="flex h-14 items-center gap-3 rounded-lg border border-dashed border-muted-foreground/25 bg-card px-3">
        <Skeleton className="size-10 shrink-0 rounded-md" />
        <Skeleton className="h-4 w-24" />
      </div>
      {Array.from({ length: 8 }).map((_, i) => (
        <div
          key={i}
          className="flex h-14 items-center gap-3 rounded-lg border bg-card px-3"
        >
          <Skeleton className="size-10 shrink-0 rounded-md" />
          <Skeleton className="h-4 min-w-0 flex-1" />
          <Skeleton className="hidden h-3.5 w-24 sm:block" />
          {/* Three size-sm icon buttons — mirrors MediaRowActions */}
          <div className="flex shrink-0 items-center gap-0.5">
            <Skeleton className="size-8 rounded-md" />
            <Skeleton className="size-8 rounded-md" />
            <Skeleton className="size-8 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Placeholder row for an in-flight upload — same h-14 footprint as a real
 *  row, so the new items slot in without a layout jump. */
function PendingRow({ item }: { item: PendingUpload }) {
  const { t } = useT()
  return (
    <div
      aria-busy
      className="flex h-14 w-full items-center gap-3 rounded-lg border bg-card px-3"
    >
      <span className="relative size-10 shrink-0 overflow-hidden rounded-md bg-muted">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={item.previewUrl}
          alt=""
          className="size-full object-cover opacity-50"
        />
        <span className="absolute inset-0 flex items-center justify-center">
          <Spinner size="md" />
        </span>
      </span>
      <TruncateTooltip
        nativeTitle
        className="min-w-0 flex-1 text-left text-sm font-medium"
      >
        {item.name}
      </TruncateTooltip>
      <span className="shrink-0 text-xs text-muted-foreground">
        {t("admin.uploading")}
      </span>
    </div>
  )
}

export function MediaList({
  files,
  uploadingLabel,
  pendingUploads,
  onUploadClick,
  onPreview,
  onCopyUrl,
  onCopyMarkdown,
  onDelete,
}: {
  files: MediaFile[]
  /** Progress text while a batch is in flight; null when idle. */
  uploadingLabel: string | null
  pendingUploads: PendingUpload[]
  onUploadClick: () => void
  onPreview: (file: MediaFile) => void
  onCopyUrl: (url: string) => void
  onCopyMarkdown: (url: string) => void
  onDelete: (file: MediaFile) => void
}) {
  const { t } = useT()
  const isUploading = uploadingLabel !== null

  // List view — compact rows with small thumbnails. h-14 matches
  // py-2 + size-10 thumb so the upload row is equal width & height.
  return (
    <div className="flex flex-col gap-2">
      {/* Upload row — first position, same footprint as media rows. While a
          batch runs it keeps the active-drop tint so the spinner reads. */}
      <button
        type="button"
        disabled={isUploading}
        aria-busy={isUploading || undefined}
        onClick={onUploadClick}
        className={cn(
          "flex h-14 w-full items-center gap-3 rounded-lg border border-dashed px-3 transition-colors",
          isUploading
            ? "cursor-default border-primary/40 bg-primary/5 text-foreground"
            : "cursor-pointer border-muted-foreground/25 bg-card text-muted-foreground hover:border-primary/50 hover:bg-muted/30 hover:text-foreground"
        )}
      >
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-md border border-dashed",
            isUploading
              ? "border-primary/30 bg-background/60"
              : "border-muted-foreground/25 bg-muted/30"
          )}
        >
          {uploadingLabel ? <Spinner size="sm" /> : <Upload size={16} />}
        </span>
        <span className="text-sm font-medium" aria-live="polite">
          {uploadingLabel ?? t("admin.uploadImage")}
        </span>
      </button>
      {pendingUploads.map((item) => (
        <PendingRow key={item.id} item={item} />
      ))}
      {files.map((file) => (
        <div
          key={file.url}
          className="group flex h-14 w-full items-center gap-3 rounded-lg border bg-card px-3 transition-colors hover:border-primary/20"
        >
          <button
            type="button"
            aria-label={t("admin.viewFullImage")}
            onClick={() => onPreview(file)}
            className="shrink-0 cursor-zoom-in"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={file.url}
              alt={file.name || (t("admin.uploadedImageAlt"))}
              className="size-10 rounded-md object-cover bg-muted"
              loading="lazy"
            />
          </button>
          <button
            type="button"
            onClick={() => onPreview(file)}
            className="min-w-0 flex-1 cursor-pointer text-left text-sm hover:underline"
          >
            <TruncateTooltip nativeTitle className="block font-medium">
              {file.name}
            </TruncateTooltip>
          </button>
          {file.tags.length > 0 && (
            <span className="hidden shrink-0 sm:block">
              <MediaTagChips tags={file.tags} />
            </span>
          )}
          <span
            className="hidden sm:block w-24 shrink-0 text-xs text-muted-foreground text-right"
            title={file.createdAt}
          >
            {file.createdAt ? formatUtcDateTime(file.createdAt) : ""}
          </span>
          <MediaRowActions
            file={file}
            onCopyUrl={onCopyUrl}
            onCopyMarkdown={onCopyMarkdown}
            onDelete={onDelete}
          />
        </div>
      ))}
    </div>
  )
}

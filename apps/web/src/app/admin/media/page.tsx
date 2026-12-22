"use client"

import { useEffect, useState, useCallback, useRef } from "react"
import { Button } from "@/components/ui/button"
import { HeaderActions } from "@/components/admin/header-actions"
import { PaginationBar } from "@/components/admin/pagination-bar"
import { ConfirmDeleteDialog } from "@/components/admin/confirm-delete-dialog"
import { MediaLightbox, type MediaFile } from "@/components/admin/media-lightbox"
import { MediaGrid, MediaGridSkeleton } from "@/components/admin/media-grid"
import { MediaList, MediaListSkeleton } from "@/components/admin/media-list"
import { MediaTagFilterBar } from "@/components/admin/media-tag-filter-bar"
import { Input } from "@/components/ui/input"
import { useT } from "@/components/layout/trans"
import { toast } from "sonner"
import { Upload, LayoutGrid, List, X, Search, TriangleAlert, SlidersHorizontal } from "lucide-react"
import { AdminBlockEmpty } from "@/components/admin/admin-block-empty"
import { useLocale } from "@/components/layout/i18n-provider"
import { DateRangePicker } from "@/components/ui/date-range-picker"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { IconButton } from "@/components/ui/icon-button"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { createSemaphore } from "@/lib/semaphore"
import { useMediaLibrary } from "@/hooks/use-media-library"
import { apiFetch } from "@/lib/api-client"
import {
  UPLOAD_ACCEPT,
  uploadImageFile,
  validateImageFile,
  type PendingUpload,
} from "@/lib/upload"

const UPLOAD_CONCURRENCY = 3
/** Batch cap — a stray 200-file drop would otherwise lock the page for
 *  half an hour (30s × 67 slots). Generous for any realistic selection. */
const MAX_BATCH_SIZE = 30

type ViewMode = "grid" | "list"

export default function AdminMediaPage() {
  const { t } = useT()
  const { locale } = useLocale()
  const {
    files,
    loading,
    refreshing,
    page,
    setPage,
    total,
    totalPages,
    dateFrom,
    dateTo,
    pageSize,
    searchInput,
    setSearchInput,
    searchQuery,
    apiError,
    setApiError,
    fetchMedia,
    updateDateRange,
    clearDateFilter,
    changePageSize,
    tagFilter,
    setTagFilter,
    tagFacets,
    updateFileTags,
  } = useMediaLibrary()

  // Batch progress — null while idle. total includes files rejected in the
  // pre-check so the counter matches what the user picked.
  const [uploadStats, setUploadStats] = useState<{
    total: number
    done: number
    failed: number
  } | null>(null)
  // Ref mirror of the same state — uploadFiles reads it so its identity
  // doesn't depend on uploadStats (which changes on every progress tick,
  // and would ripple through handleDrop's dependency array).
  const uploadingRef = useRef(false)
  const uploadLabel = uploadStats
    ? t("admin.uploadProgress")(uploadStats.done, uploadStats.total)
    : null
  const isUploading = uploadLabel !== null
  // Optimistic placeholders — one per valid file, at the head of the
  // grid/list until its POST settles.
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([])
  const pendingIdRef = useRef(0)
  const pendingUrlsRef = useRef<Map<number, string>>(new Map())
  const [dragActive, setDragActive] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>("grid")
  const [previewFile, setPreviewFile] = useState<MediaFile | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<MediaFile | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Restore the user's last view once mounted (localStorage is client-only;
  // SSR always renders the grid so there is no hydration mismatch).
  useEffect(() => {
    const saved = localStorage.getItem("media-view")
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore of the saved view on mount
    if (saved === "grid" || saved === "list") setViewMode(saved)
  }, [])

  function switchView(mode: ViewMode) {
    setViewMode(mode)
    localStorage.setItem("media-view", mode)
  }

  // Revoke each placeholder's object URL as soon as its item settles;
  // unmount drops whatever is still in flight.
  useEffect(() => {
    const live = new Set(pendingUploads.map((p) => p.id))
    for (const [id, url] of pendingUrlsRef.current) {
      if (!live.has(id)) {
        URL.revokeObjectURL(url)
        pendingUrlsRef.current.delete(id)
      }
    }
  }, [pendingUploads])

  useEffect(
    () => () => {
      for (const url of pendingUrlsRef.current.values()) {
        URL.revokeObjectURL(url)
      }
      pendingUrlsRef.current.clear()
    },
    []
  )

  /** Batch upload — pre-checks every file, then runs the POSTs through a
   *  concurrency-capped worker pool. Failures are isolated per file; the
   *  summary toast at the end reports the overall result. */
  const uploadFiles = useCallback(
    async (fileList: FileList | File[] | null) => {
      if (!fileList || fileList.length === 0) return
      // One batch at a time — a drop landing mid-upload is ignored (the
      // disabled buttons/tile cover most paths; handleDrop toasts the rest).
      if (uploadingRef.current) return

      const files = Array.from(fileList)
      if (files.length > MAX_BATCH_SIZE) {
        toast.error(t("admin.uploadFailed"))
        files.length = MAX_BATCH_SIZE
      }

      // Pre-check: separate valid files from rejections so the progress
      // total reflects the whole selection from the start.
      const valid: File[] = []
      let preCheckFailed = 0
      for (const file of files) {
        if (validateImageFile(file) !== "ok") {
          preCheckFailed++
        } else {
          valid.push(file)
        }
      }
      if (valid.length === 0) {
        toast.error(t("admin.uploadFailed"))
        return
      }

      const total = valid.length + preCheckFailed
      // Mutable counters — the state updates they drive may not have been
      // flushed by the time Promise.all resolves, so the summary toast
      // reads the refs, not the state.
      const statsRef = { done: 0, failed: preCheckFailed }

      const items: { file: File; pending: PendingUpload }[] = valid.map(
        (file) => {
          const id = ++pendingIdRef.current
          const previewUrl = URL.createObjectURL(file)
          pendingUrlsRef.current.set(id, previewUrl)
          return { file, pending: { id, name: file.name, previewUrl } }
        }
      )

      uploadingRef.current = true
      setUploadStats({ total, done: 0, failed: preCheckFailed })
      setPendingUploads(items.map((item) => item.pending))

      const sem = createSemaphore(UPLOAD_CONCURRENCY)
      const worker = async (item: (typeof items)[number]) => {
        await sem.acquire()
        try {
          const result = await uploadImageFile(item.file)
          if (result.ok) {
            statsRef.done++
          } else {
            statsRef.failed++
          }
        } catch {
          statsRef.failed++
        } finally {
          setUploadStats({ total, done: statsRef.done, failed: statsRef.failed })
          setPendingUploads((prev) =>
            prev.filter((p) => p.id !== item.pending.id)
          )
          sem.release()
        }
      }

      await Promise.all(items.map(worker))

      // New uploads are newest-first → jump to page 1 to see them. A
      // no-op setPage(1) would never refire the effect (React bails out
      // on the same value), so fetch directly when already on page 1.
      if (page === 1) {
        await fetchMedia(1)
      } else {
        setPage(1)
      }

      const { done, failed } = statsRef
      if (failed === 0) {
        toast.success(
          t("admin.uploadBatchSuccess")(done)
        )
      } else if (done === 0) {
        toast.error(t("admin.uploadFailed"))
      } else {
        toast.error(
          t("admin.uploadBatchPartial")(done, failed)
        )
      }

      uploadingRef.current = false
      setUploadStats(null)
      const input = document.getElementById("media-file-input") as HTMLInputElement
      if (input) input.value = ""
    },
    [t, page, fetchMedia, setPage]
  )

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    await uploadFiles(e.target.files)
  }

  const handleDrag = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // No drop highlight mid-upload — the drop would be rejected anyway,
    // and lighting the zone up would promise an acceptance we can't honor.
    if (uploadingRef.current) return
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true)
    } else if (e.type === "dragleave") {
      setDragActive(false)
    }
  }, [])

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setDragActive(false)
      if (uploadingRef.current) {
        toast(t("admin.uploadInProgress"))
        return
      }
      await uploadFiles(e.dataTransfer.files)
    },
    [uploadFiles, t]
  )

  // Backend now returns absolute jsdelivr URLs — only prepend the site
  // origin for legacy relative paths.
  function fullUrl(url: string) {
    return url.startsWith("http") ? url : `${window.location.origin}${url}`
  }

  function copyToClipboard(url: string) {
    navigator.clipboard.writeText(fullUrl(url)).then(() => {
      toast.success(t("admin.urlCopied"))
    })
  }

  function copyMarkdown(url: string) {
    navigator.clipboard
      .writeText(`![alt text](${fullUrl(url)})`)
      .then(() => {
        toast.success(t("admin.markdownCopied"))
      })
  }

  async function handleDelete() {
    if (!deleteTarget) return
    // Capture the target so the finally below only closes THIS confirm:
    // if the user dismissed it and opened another delete confirm while
    // the request was in flight, a stale unconditional close would kill
    // the new dialog without deleting its file.
    const target = deleteTarget
    setDeleting(true)

    try {
      const res = await apiFetch(
        `/api/upload?filename=${encodeURIComponent(target.name)}`,
        { method: "DELETE" }
      )
      if (res.ok) {
        // Refetch the page: the row is gone (so totals shift). If this was
        // the last item on a page > 1, step back a page instead.
        if (files.length === 1 && page > 1) {
          setPage(page - 1)
        } else {
          await fetchMedia(page)
        }
        toast.success(t("admin.imageDeleted"))
        if (previewFile?.name === target.name) {
          // Close the dialog first — its deferred scroll-lock restore runs
          // while the lightbox still holds body overflow:hidden — then drop
          // the lightbox a frame later. Closing both in the same tick makes
          // the lightbox's cleanup clear the lock first, and the dialog's
          // restore then re-applies the stale hidden, locking body scroll
          // until a reload.
          requestAnimationFrame(() => setPreviewFile(null))
        }
      } else {
        toast.error(t("admin.deleteImageFailed"))
      }
    } catch {
      toast.error(t("admin.networkError"))
    } finally {
      setDeleting(false)
      setDeleteTarget((cur) => (cur === target ? null : cur))
    }
  }

  const handleUpdateTags = useCallback(
    async (file: MediaFile, tags: string[]): Promise<boolean> => {
      try {
        const res = await apiFetch(
          `/api/upload?filename=${encodeURIComponent(file.name)}`,
          { method: "PATCH", body: JSON.stringify({ tags }) }
        )
        if (!res.ok) {
          toast.error(t("admin.tagSaveFailed"))
          return false
        }
        const data = await res.json()
        const savedTags: string[] = Array.isArray(data.tags) ? data.tags : tags
        updateFileTags(file.name, savedTags)
        setPreviewFile((cur) =>
          cur && cur.name === file.name ? { ...cur, tags: savedTags } : cur
        )
        // Facets and filter membership may have changed; refresh quietly so
        // the open lightbox isn't dimmed by the refetch overlay.
        await fetchMedia(page, { silent: true })
        return true
      } catch {
        toast.error(t("admin.networkError"))
        return false
      }
    },
    [t, updateFileTags, fetchMedia, page]
  )

  function openFileInput() {
    document.getElementById("media-file-input")?.click()
  }

  return (
    <>
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <HeaderActions>
        <input
          type="file"
          multiple
          accept={UPLOAD_ACCEPT}
          onChange={handleUpload}
          className="hidden"
          id="media-file-input"
        />

        {/* Desktop toolbar (md+) — the filename/tag search lives in the
            tag row below; keeping it out of the header leaves room for the
            global ⌘K button without stacking two search affordances. */}
        <div className="hidden items-center gap-2 md:flex">
          {/* Date range filter — one trigger opens a two-month range
              calendar; local dates, converted to exact UTC timestamps on
              the wire */}
          <div className="flex items-center gap-1.5">
            <DateRangePicker
              from={dateFrom}
              to={dateTo}
              onChange={updateDateRange}
              ariaLabel={t("admin.dateRange")}
              placeholder={t("admin.dateRange")}
              locale={locale === "zh" ? "zh" : "en"}
            />
            {(dateFrom || dateTo) && (
              <IconButton
                size="sm"
                aria-label={t("admin.clearFilter")}
                onClick={clearDateFilter}
              >
                <X size={16} />
              </IconButton>
            )}
          </div>
          {/* Segmented view toggle — fixed h-8 to match the date picker and
              upload button; inner buttons fill the container's inner height
              (32px − border − p-0.5 ≈ 26px). */}
          <div
            role="group"
            aria-label={t("admin.viewMode")}
            className="flex h-8 items-center rounded-lg border border-border bg-background p-0.5"
          >
            <IconButton
              size="sm"
              aria-label={t("admin.gridView")}
              aria-pressed={viewMode === "grid"}
              className={cn("h-full w-7", viewMode === "grid" && "bg-muted text-foreground")}
              onClick={() => switchView("grid")}
            >
              <LayoutGrid size={16} />
            </IconButton>
            <IconButton
              size="sm"
              aria-label={t("admin.listView")}
              aria-pressed={viewMode === "list"}
              className={cn("h-full w-7", viewMode === "list" && "bg-muted text-foreground")}
              onClick={() => switchView("list")}
            >
              <List size={16} />
            </IconButton>
          </div>
          <Button
            disabled={isUploading}
            aria-busy={isUploading || undefined}
            onClick={openFileInput}
          >
            {uploadLabel ? (
              <>
                <Spinner size="sm" className="text-primary-foreground" />
                <span aria-live="polite">{uploadLabel}</span>
              </>
            ) : (
              <>
                <Upload size={16} />
                {t("admin.uploadImage")}
              </>
            )}
          </Button>
        </div>

        {/* Mobile toolbar (<md) — search + date range collapse into a filter
            popover so the header fits the viewport; the view toggle and an
            icon-only upload stay one tap away. A popover (not a dropdown
            menu) because it hosts form controls, which roving-tabindex
            menus fight against. */}
        <div className="flex items-center gap-2 md:hidden">
          <div
            role="group"
            aria-label={t("admin.viewMode")}
            className="flex h-8 items-center rounded-lg border border-border bg-background p-0.5 pointer-coarse:min-h-10"
          >
            <IconButton
              size="sm"
              aria-label={t("admin.gridView")}
              aria-pressed={viewMode === "grid"}
              className={cn("h-full w-7 pointer-coarse:min-w-9", viewMode === "grid" && "bg-muted text-foreground")}
              onClick={() => switchView("grid")}
            >
              <LayoutGrid size={16} />
            </IconButton>
            <IconButton
              size="sm"
              aria-label={t("admin.listView")}
              aria-pressed={viewMode === "list"}
              className={cn("h-full w-7 pointer-coarse:min-w-9", viewMode === "list" && "bg-muted text-foreground")}
              onClick={() => switchView("list")}
            >
              <List size={16} />
            </IconButton>
          </div>
          {/* Mobile header controls share h-8 / size-sm — comfortable
              with a mouse, but tight under a thumb, so touch-primary
              devices get 40px controls instead. */}
          <IconButton
            size="sm"
            aria-label={uploadLabel ?? t("admin.uploadImage")}
            aria-busy={isUploading || undefined}
            disabled={isUploading}
            onClick={openFileInput}
            className="bg-primary text-primary-foreground hover:bg-primary/90 pointer-coarse:size-10"
          >
            {isUploading ? (
              <Spinner size="sm" className="text-primary-foreground" />
            ) : (
              <Upload size={16} />
            )}
          </IconButton>
          <Popover>
            <PopoverTrigger
              render={
                <IconButton
                  size="sm"
                  aria-label={t("admin.filters")}
                  className="relative bg-muted transition-colors duration-200 hover:bg-muted/80 data-popup-open:bg-accent data-popup-open:text-accent-foreground [&_svg]:transition-transform [&_svg]:duration-200 data-popup-open:[&_svg]:rotate-90 pointer-coarse:size-10"
                >
                  <SlidersHorizontal size={16} />
                  {/* Active-filter dot — the controls live behind this
                      popover, so the trigger must advertise engagement. */}
                  {(searchQuery || dateFrom || dateTo || tagFilter) && (
                    <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-primary ring-2 ring-background" />
                  )}
                </IconButton>
              }
            />
            <PopoverContent align="end" sideOffset={6} className="w-72 p-3">
              <div className="flex flex-col gap-3">
                <div className="relative">
                  <Search
                    size={16}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
                  />
                  <Input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={t("admin.searchMedia")}
                    aria-label={t("admin.searchMedia")}
                    aria-keyshortcuts="/"
                    data-search-input="page"
                    className="w-full pl-9"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <DateRangePicker
                    from={dateFrom}
                    to={dateTo}
                    onChange={updateDateRange}
                    ariaLabel={t("admin.dateRange")}
                    placeholder={t("admin.dateRange")}
                    locale={locale === "zh" ? "zh" : "en"}
                  />
                  {(dateFrom || dateTo) && (
                    <IconButton
                      size="sm"
                      aria-label={t("admin.clearFilter")}
                      onClick={clearDateFilter}
                    >
                      <X size={16} />
                    </IconButton>
                  )}
                </div>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </HeaderActions>

      {/* Tag row — chips scroll in their own strip; the filename/tag search
          sits immediately after the last chip (desktop only; mobile keeps
          it in the filter popover). Page-local filter, deliberately below
          the header's global search. */}
      {/* items-start：chip 条自带 2px 底部余量，顶对齐才能让两侧 32px 控件同线。 */}
      <div className="flex items-start gap-2">
        <div className="min-w-0">
          <MediaTagFilterBar
            facets={tagFacets}
            value={tagFilter}
            onChange={setTagFilter}
          />
        </div>
        <div className="relative hidden shrink-0 md:block">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
          />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t("admin.searchMedia")}
            aria-label={t("admin.searchMedia")}
            aria-keyshortcuts="/"
            data-search-input="page"
            className="w-44 pl-9"
          />
        </div>
      </div>

      {/* API failure banner — a failed list fetch used to be swallowed
          into a silently empty library; the banner surfaces it (with a
          dismiss, since a later refetch clears it anyway). */}
      {apiError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          <TriangleAlert size={16} className="mt-0.5 shrink-0" />
          <span className="flex-1">{t("admin.mediaApiError")}</span>
          <button
            type="button"
            aria-label={t("admin.dismiss")}
            onClick={() => setApiError(false)}
            className="rounded-md p-0.5 text-destructive/70 transition-colors hover:text-destructive"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Drop zone — only when the library is genuinely empty; a filter
          with zero matches gets the no-results card below instead.
          Suppressed while apiError shows: inviting an upload against a
          dead API is contradictory. */}
      {files.length === 0 && !loading && !apiError && !searchQuery && !dateFrom && !dateTo && !tagFilter && (
        <div
          onDragEnter={handleDrag}
          onDragOver={handleDrag}
          onDragLeave={handleDrag}
          onDrop={handleDrop}
          onClick={isUploading ? undefined : openFileInput}
          aria-busy={isUploading || undefined}
          className={cn(
            "rounded-xl border-2 border-dashed p-10 text-center transition-colors",
            isUploading
              ? "border-primary/40 bg-primary/5"
              : dragActive
                ? "cursor-pointer border-primary bg-primary/5"
                : "cursor-pointer border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/30"
          )}
        >
          {uploadLabel ? (
            <>
              <Spinner size="lg" className="mb-4" />
              <p className="font-medium" aria-live="polite">
                {uploadLabel}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("admin.uploadAppearHint")}
              </p>
            </>
          ) : (
            <>
              <Upload
                size={40}
                className="mx-auto text-muted-foreground mb-4"
              />
              <p className="font-medium">{t("admin.uploadImage")}</p>
              <p className="text-sm text-muted-foreground mt-1">
                {t("admin.dragDropToUpload")}
              </p>
            </>
          )}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      {loading ? (
        // Skeletons mirror the real card/row layout so the page doesn't
        // jump when the data lands.
        viewMode === "grid" ? (
          <MediaGridSkeleton />
        ) : (
          <MediaListSkeleton />
        )
      ) : files.length === 0 ? (
        // Genuine empty already shows the drop zone above — only render
        // the fill-and-center empty here for filtered/error empties so
        // the placeholder sits in the middle of the remaining viewport
        // (same pattern as the posts table filter empty).
        searchQuery || dateFrom || dateTo || tagFilter || apiError ? (
          <div className="flex min-h-0 flex-1 flex-col rounded-xl border bg-card">
            <AdminBlockEmpty
              className="min-h-0 flex-1"
              action={
                tagFilter ? (
                  <Button
                    variant="outline"
                    onClick={() => setTagFilter(null)}
                  >
                    {t("admin.clearTagFilter")}
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : null
      ) : viewMode === "grid" ? (
        <MediaGrid
          files={files}
          uploadingLabel={uploadLabel}
          pendingUploads={pendingUploads}
          onUploadClick={openFileInput}
          onPreview={setPreviewFile}
          onCopyUrl={copyToClipboard}
          onCopyMarkdown={copyMarkdown}
          onDelete={setDeleteTarget}
        />
      ) : (
        <MediaList
          files={files}
          uploadingLabel={uploadLabel}
          pendingUploads={pendingUploads}
          onUploadClick={openFileInput}
          onPreview={setPreviewFile}
          onCopyUrl={copyToClipboard}
          onCopyMarkdown={copyMarkdown}
          onDelete={setDeleteTarget}
        />
      )}

      {/* Refetch indicator — page/filter changes keep the list mounted,
          just dim it while the new page loads (initial load uses the
          skeletons above). */}
      {refreshing && !loading && (
        <div className="pointer-events-none absolute inset-0 z-10 rounded-xl bg-background/40">
          <Spinner size="md" fill />
        </div>
      )}
      </div>

      {/* Pagination — PaginationBar carries its own sticky bottom styling,
          shared with the posts list. */}
      <PaginationBar
        page={page}
        totalPages={totalPages}
        total={total}
        itemLabel={t("admin.images")}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={changePageSize}
      />
    </div>

      {/* Outside the gap flex column so overlays cannot steal spacing */}
      <MediaLightbox
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onCopyUrl={copyToClipboard}
        onCopyMarkdown={copyMarkdown}
        onDelete={setDeleteTarget}
        onUpdateTags={handleUpdateTags}
      />
      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        onConfirm={handleDelete}
        busy={deleting}
        title={t("admin.deleteImage")}
        description={t("admin.deleteImageConfirm")}
        confirmLabel={t("admin.deleteImage")}
        busyLabel={t("admin.deletingImage")}
      />
    </>
  )
}

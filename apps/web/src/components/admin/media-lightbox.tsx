"use client"

import { useEffect, useState, useCallback, useRef } from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import { Copy, FileCode, Download, Trash2, X, Loader2 } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { useT } from "@/components/layout/trans"

export interface MediaFile {
  name: string
  url: string
  /** SQLite datetime("now") — UTC "YYYY-MM-DD HH:MM:SS" */
  createdAt?: string
  /** Normalized lowercase tags; the API always includes this field. */
  tags: string[]
}

interface MediaLightboxProps {
  file: MediaFile | null
  onClose: () => void
  onCopyUrl: (url: string) => void
  onCopyMarkdown: (url: string) => void
  onDelete: (file: MediaFile) => void
  onUpdateTags: (file: MediaFile, tags: string[]) => Promise<boolean>
}

/**
 * Full-screen lightbox for the media library.
 *
 * Renders via portal on top of everything (no Dialog chrome — no max-width
 * caps, no double close buttons). The image fits the padded area above
 * the bottom controls; the file name sits top-left (opposite the close
 * control), and the bottom bar holds the tag editor plus copy URL /
 * copy MD / download / delete.
 *
 * Closes on ESC or clicking the backdrop.
 */
export function MediaLightbox({
  file,
  onClose,
  onCopyUrl,
  onCopyMarkdown,
  onDelete,
  onUpdateTags,
}: MediaLightboxProps) {
  const { t } = useT()
  const [imageLoaded, setImageLoaded] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [localTags, setLocalTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState("")
  const [savingTags, setSavingTags] = useState(false)
  const activeFileNameRef = useRef<string | null>(null)

  // Reset the fade-in only when the displayed URL changes: a tag save
  // hands us a new file object with the same URL, and resetting then
  // would hide an already-loaded image (no second load event fires).
  const fileUrl = file?.url
  useEffect(() => {
    setImageLoaded(false) // eslint-disable-line react-hooks/set-state-in-effect -- fade the newly keyed img back in
  }, [fileUrl])

  // Lock body scroll while the lightbox is open.
  useEffect(() => {
    if (!file) return
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = ""
    }
  }, [file])

  // Keep the editor in sync with the active file — after a save the
  // parent swaps in the server-normalized tags, which land here.
  useEffect(() => {
    activeFileNameRef.current = file?.name ?? null
    setLocalTags(file?.tags ?? []) // eslint-disable-line react-hooks/set-state-in-effect -- sync editor with the active file
    setTagInput("")
  }, [file])

  // ESC to close.
  useEffect(() => {
    if (!file) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [file, onClose])

  const handleDownload = useCallback(async () => {
    if (!file) return
    setDownloading(true)
    try {
      // Fetch as blob so we control the filename (jsdelivr sends CORS
      // headers); a plain <a download> on a cross-origin URL is ignored.
      const res = await fetch(file.url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const objectUrl = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = objectUrl
      a.download = file.name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(objectUrl)
    } catch {
      toast.error(t("admin.downloadFailed"))
      // CORS/network fallback — open the image in a new tab instead.
      window.open(file.url, "_blank", "noopener")
    } finally {
      setDownloading(false)
    }
  }, [file, t])

  const saveTags = useCallback(
    async (next: string[]) => {
      if (!file || savingTags) return
      const targetName = file.name
      const prev = localTags
      setLocalTags(next) // optimistic
      setTagInput("")
      setSavingTags(true)
      try {
        const ok = await onUpdateTags(file, next)
        // Ignore stale failure if the user switched images mid-save.
        if (!ok && activeFileNameRef.current === targetName) setLocalTags(prev)
      } finally {
        setSavingTags(false)
      }
    },
    [file, savingTags, localTags, onUpdateTags]
  )

  if (!file) return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={file.name}
      className="fixed inset-0 z-50 flex flex-col bg-black/85 backdrop-blur-sm"
      onClick={onClose}
    >
      {/* Filename — top-left; leave room for the close control */}
      <p
        className="absolute top-4 left-4 z-10 max-w-[min(70vw,28rem)] truncate text-sm font-medium text-white/90"
        onClick={(e) => e.stopPropagation()}
      >
        {file.name}
      </p>

      {/* Close — the only one; top-right */}
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute top-4 right-4 z-10 inline-flex size-9 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/25 cursor-pointer"
      >
        <X size={18} />
      </button>

      {/* Image — max-w/h-full keeps it inside the padded area: the bottom
          bar is in flow on mobile (its height varies with the tag list),
          so viewport-based caps would let tall images get clipped. */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4 pt-16 pb-4 md:pb-24">
        {!imageLoaded && (
          // Absolute overlay so the spinner is dead-center regardless of
          // the img's (zero) in-flow size while it loads.
          <div className="absolute inset-0">
            <Spinner size="md" fill className="text-white/50" />
          </div>
        )}
        {/* key remounts the img when switching files, so a stale image is
            never shown while the next one loads */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={file.url}
          src={file.url}
          alt={file.name}
          onLoad={() => setImageLoaded(true)}
          onClick={(e) => e.stopPropagation()}
          className={`max-w-full max-h-full object-contain rounded-sm shadow-2xl ${
            imageLoaded ? "opacity-100" : "opacity-0"
          } transition-opacity duration-150`}
        />
      </div>

      {/* Bottom controls. Below md: an in-flow control sheet — solid panel
          with rounded top corners, tags on one adaptive row, then a
          full-width segmented icon toolbar; the tag list can grow without
          ever covering the image. md+: the original overlay bar with
          icon + label buttons. */}
      <div
        className="relative shrink-0 rounded-t-2xl border-t border-white/10 bg-black/75 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md md:absolute md:inset-x-0 md:bottom-0 md:rounded-none md:border-0 md:bg-gradient-to-t md:from-black/90 md:via-black/60 md:to-transparent md:py-3 md:backdrop-blur-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-white/60">
              {t("admin.mediaTags")}
            </span>
            {localTags.map((tag) => (
              <span
                key={tag}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/10 pl-3 pr-1.5 text-xs text-white"
              >
                <span className="max-w-40 truncate">{tag}</span>
                <button
                  type="button"
                  aria-label={`${t("admin.removeTag")}: ${tag}`}
                  disabled={savingTags}
                  onClick={() => void saveTags(localTags.filter((x) => x !== tag))}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-white/70 transition-colors hover:bg-white/20 hover:text-white disabled:opacity-40"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            <input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                // IME composition: Enter only commits the candidate.
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return
                e.preventDefault()
                const tag = tagInput.trim()
                if (!tag || savingTags) return
                void saveTags([...localTags, tag])
              }}
              disabled={savingTags}
              placeholder={t("admin.addTagPlaceholder")}
              aria-label={t("admin.editTags")}
              className="h-8 min-w-24 flex-1 rounded-lg border border-white/20 bg-white/5 px-2.5 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-white/40 disabled:opacity-40 md:w-40 md:flex-none"
            />
            {savingTags && (
              <Loader2 size={12} className="animate-spin text-white/60" />
            )}
          </div>
          <div className="flex items-center gap-2 md:ml-auto md:shrink-0">
            <button
              type="button"
              aria-label={t("admin.copyURL") as string}
              onClick={() => onCopyUrl(file.url)}
              className="inline-flex h-8 shrink-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/25 md:flex-none"
            >
              <Copy size={14} />
              <span className="hidden md:inline">{t("admin.copyURL")}</span>
            </button>
            <button
              type="button"
              aria-label={t("admin.copyMD") as string}
              onClick={() => onCopyMarkdown(file.url)}
              className="inline-flex h-8 shrink-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/25 md:flex-none"
            >
              <FileCode size={14} />
              <span className="hidden md:inline">{t("admin.copyMD")}</span>
            </button>
            <button
              type="button"
              aria-label={
                downloading
                  ? (t("admin.downloading") as string)
                  : (t("admin.download") as string)
              }
              onClick={handleDownload}
              disabled={downloading}
              className="inline-flex h-8 shrink-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/25 disabled:opacity-50 md:flex-none"
            >
              {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span className="hidden md:inline">
                {downloading
                  ? (t("admin.downloading"))
                  : (t("admin.download"))}
              </span>
            </button>
            <button
              type="button"
              aria-label={t("admin.deleteImage") as string}
              onClick={() => onDelete(file)}
              className="inline-flex h-8 shrink-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-red-500/20 px-2.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/35 md:flex-none"
            >
              <Trash2 size={14} />
              <span className="hidden md:inline">{t("admin.deleteImage")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}

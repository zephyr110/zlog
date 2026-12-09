"use client"

import { useEffect, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { OpenUrlButton, externalHref } from "@/components/admin/open-url-button"
import { apiFetch } from "@/lib/api-client"
import { useT } from "@/components/layout/trans"
import { useSiteConfig } from "@/components/layout/site-config-provider"
import { siteLogoSrc } from "@/lib/site-config"
import { SiteLogo } from "@/components/layout/site-logo"
import { toast } from "sonner"
import { ImageIcon, Upload, X } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  UPLOAD_ACCEPT,
  uploadImageFile,
  validateImageFile,
} from "@/lib/upload"

type FormState = {
  name: string
  title: string
  description: string
  authorName: string
  logoUrl: string
  logoInvertInDark: boolean
  githubUrl: string
  twitterUrl: string
  gitWrappedUsername: string
  commentEnabled: boolean
  aboutContent: string
  aboutContentEn: string
}

export function SiteInfoForm({
  idPrefix = "site",
  className,
  stickyFooter = false,
}: {
  idPrefix?: string
  className?: string
  /** 弹窗内使用：保存按钮吸底，长表单无需滚到底才能保存。 */
  stickyFooter?: boolean
}) {
  const { t } = useT()
  const site = useSiteConfig()
  const fileRef = useRef<HTMLInputElement>(null)
  const [form, setForm] = useState<FormState>({
    name: "",
    title: "",
    description: "",
    authorName: "",
    logoUrl: "",
    logoInvertInDark: false,
    githubUrl: "",
    twitterUrl: "",
    gitWrappedUsername: "",
    commentEnabled: true,
    aboutContent: "",
    aboutContentEn: "",
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  // Fields the user actually touched — the save PUT sends only these, so
  // two SiteInfoForm instances (settings page + sidebar dialog) editing
  // different fields can't silently overwrite each other's changes.
  const touchedRef = useRef<Set<keyof FormState>>(new Set())
  // A logo upload/remove persists immediately (no Save click needed). When
  // true, the last logo action already landed — a later Save click then
  // confirms success instead of the confusing "nothing to save" message.
  const autoPersistedRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch("/api/site-settings")
        if (!res.ok) throw new Error("failed")
        const data = await res.json()
        if (cancelled) return
        const s = data.settings
        setForm({
          name: s.name ?? "",
          title: s.title ?? "",
          description: s.description ?? "",
          authorName: s.authorName ?? "",
          logoUrl: s.logoUrl ?? "",
          logoInvertInDark: s.logoInvertInDark ?? false,
          githubUrl: s.githubUrl ?? "",
          twitterUrl: s.twitterUrl ?? "",
          gitWrappedUsername: s.gitWrappedUsername ?? "",
          commentEnabled: s.commentEnabled ?? true,
          aboutContent: s.aboutContent ?? "",
          aboutContentEn: s.aboutContentEn ?? "",
        })
      } catch {
        if (!cancelled) {
          // Don't silently fall back — the save below would overwrite the
          // real DB row with possibly-stale values.
          toast.error(t("admin.siteInfoLoadFailed"))
          setForm({
            name: site.name,
            title: site.title,
            description: site.description,
            authorName: site.author.name,
            logoUrl: site.logoUrl,
            logoInvertInDark: site.logoInvertInDark ?? false,
            githubUrl: site.social.github,
            twitterUrl: site.social.twitter,
            gitWrappedUsername: site.gitWrappedUsername,
            commentEnabled: site.commentEnabled ?? true,
            aboutContent: site.aboutContent ?? "",
            aboutContentEn: site.aboutContentEn ?? "",
          })
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
    // Initial hydrate only — site context is a fallback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function patch<K extends keyof FormState>(key: K, value: FormState[K]) {
    touchedRef.current.add(key)
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  async function handleUpload(file: File) {
    const check = validateImageFile(file)
    if (check !== "ok") {
      toast.error(t("admin.uploadFailed"))
      return
    }
    setUploading(true)
    try {
      const result = await uploadImageFile(file)
      if (!result.ok) {
        toast.error(
          result.reason === "network"
            ? t("admin.networkError")
            : result.message || t("admin.uploadFailed")
        )
        return
      }
      const url = result.url
      patch("logoUrl", url)
      // 上传即保存: the file is already persisted in the media library by
      // /api/upload, so the logoUrl must be persisted right away too —
      // otherwise closing the dialog without pressing Save orphans the
      // file AND leaves the setting untouched.
      const persisted = await persistLogo(url)
      if (persisted) toast.success(t("admin.uploadSuccess"))
    } catch {
      toast.error(t("admin.networkError"))
    } finally {
      setUploading(false)
    }
  }

  /** Persist logoUrl to site settings immediately (no Save click needed).
   *  Returns false on failure so callers can skip the success toast. */
  async function persistLogo(url: string): Promise<boolean> {
    try {
      const res = await apiFetch("/api/site-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoUrl: url }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || (t("admin.siteInfoSaveFailed")))
        return false
      }
      // Refresh the context so every consumer (header, sidebar, other
      // form instances) sees the new logo immediately.
      const s = data.settings
      site.setSiteConfig((prev) => ({
        ...prev,
        logoUrl: s.logoUrl,
        logoInvertInDark: s.logoInvertInDark ?? prev.logoInvertInDark,
      }))
      // Already persisted — drop from touched so a later Save doesn't
      // resubmit it; remember the action so a Save click confirms it.
      touchedRef.current.delete("logoUrl")
      autoPersistedRef.current = true
      return true
    } catch {
      toast.error(t("admin.networkError"))
      return false
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (touchedRef.current.size === 0) {
      if (autoPersistedRef.current) {
        // The logo change was already persisted on upload/remove — treat
        // this Save as the confirmation it is, not as a no-op.
        autoPersistedRef.current = false
        toast.success(t("admin.siteInfoSaved"))
      } else {
        toast.info(t("admin.siteInfoNoChanges"))
      }
      return
    }
    setSaving(true)
    try {
      // Partial update: only the touched fields are sent, so a save from
      // one form never overwrites fields another form (or dialog session)
      // changed in between.
      const patchBody = Object.fromEntries(
        [...touchedRef.current].map((key) => [key, form[key]])
      )
      const res = await apiFetch("/api/site-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patchBody),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || (t("admin.siteInfoSaveFailed")))
        return
      }
      // The server returns the merged full record — use it to refresh the
      // context so every consumer (header, sidebar, other form instances)
      // sees the latest values.
      const s = data.settings
      site.setSiteConfig((prev) => ({
        ...prev,
        name: s.name,
        title: s.title,
        description: s.description,
        author: { ...prev.author, name: s.authorName },
        logoUrl: s.logoUrl,
        logoInvertInDark: s.logoInvertInDark ?? prev.logoInvertInDark,
        social: {
          github: s.githubUrl,
          twitter: s.twitterUrl,
        },
        gitWrappedUsername:
          s.gitWrappedUsername ?? prev.gitWrappedUsername,
        commentEnabled: s.commentEnabled ?? prev.commentEnabled,
        aboutContent: s.aboutContent ?? prev.aboutContent,
        aboutContentEn: s.aboutContentEn ?? prev.aboutContentEn,
      }))
      touchedRef.current.clear()
      autoPersistedRef.current = false
      toast.success(t("admin.siteInfoSaved"))
    } catch {
      toast.error(t("admin.networkError"))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      // className 透传：dialog 场景传 h-full 让 spinner 在内容区
      // 水平垂直居中。min-h-[10rem] 替代 py-10：页面场景给居中留白，
      // 且与 h-full 叠加时不会把 spinner 几何中心挤出容器（padding
      // 会把内容盒缩小 5rem，spinner 偏下）。
      <div
        className={cn(
          "flex min-h-[10rem] items-center justify-center",
          className
        )}
      >
        <Spinner size="md" />
      </div>
    )
  }

  const previewSrc = siteLogoSrc({ logoUrl: form.logoUrl })

  return (
    <form onSubmit={handleSave} className={cn("space-y-6", className)}>
      {/* Logo */}
      <div className="space-y-2">
        <Label>{t("admin.siteLogo")}</Label>
        <div className="flex items-center gap-4">
          {/* Full-bleed rounded tile, same recipe as the chip — and opaque,
              so a dark-mode inverted transparent PNG rasterizes onto it,
              not onto the dialog background. */}
          <div className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted">
            <SiteLogo
              src={previewSrc}
              invertInDark={form.logoInvertInDark}
              className="size-full rounded-lg object-cover"
            />
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <input
                ref={fileRef}
                type="file"
                accept={UPLOAD_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ""
                  if (file) void handleUpload(file)
                }}
              />
              <Button
                type="button"
                variant="outline"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
              >
                {uploading ? (
                  <Spinner size="sm" />
                ) : (
                  <Upload className="size-4" />
                )}
                {uploading
                  ? (t("admin.uploading"))
                  : (t("admin.uploadLogo"))}
              </Button>
              {form.logoUrl ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={uploading}
                  onClick={() => {
                    patch("logoUrl", "")
                    // Remove also persists immediately — consistent with
                    // upload; confirm it like the upload does.
                    void persistLogo("").then((persisted) => {
                      if (persisted)
                        toast.success(t("admin.siteInfoSaved"))
                    })
                  }}
                >
                  <X className="size-4" />
                  {t("admin.removeLogo")}
                </Button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <ImageIcon className="size-3.5" />
                  {t("admin.defaultLogo")}
                </span>
              )}
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground pointer-coarse:py-1">
              <input
                type="checkbox"
                checked={form.logoInvertInDark}
                onChange={(e) => patch("logoInvertInDark", e.target.checked)}
                className="size-3.5 shrink-0 accent-primary pointer-coarse:size-5"
              />
              <span>
                {t("admin.logoInvertDark")}
                <span className="ml-1 text-xs opacity-70">
                  ({t("admin.logoInvertDarkHint")})
                </span>
              </span>
            </label>
          </div>
        </div>
      </div>

      {/* Comments master switch — kill-switch when spam hits. */}
      <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground pointer-coarse:py-1">
        <input
          type="checkbox"
          checked={form.commentEnabled}
          onChange={(e) => patch("commentEnabled", e.target.checked)}
          className="size-3.5 shrink-0 accent-primary pointer-coarse:size-5"
        />
        <span>{t("admin.allowComments")}</span>
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-name`}>
            {t("admin.siteName")}
          </Label>
          <Input
            id={`${idPrefix}-name`}
            value={form.name}
            onChange={(e) => patch("name", e.target.value)}
            required
            maxLength={100}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-title`}>
            {t("admin.siteTitle")}
          </Label>
          <Input
            id={`${idPrefix}-title`}
            value={form.title}
            onChange={(e) => patch("title", e.target.value)}
            required
            maxLength={100}
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-desc`}>
          {t("admin.siteDesc")}
        </Label>
        <Textarea
          id={`${idPrefix}-desc`}
          value={form.description}
          onChange={(e) => patch("description", e.target.value)}
          rows={3}
          maxLength={500}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-author`}>
          {t("admin.author")}
        </Label>
        <Input
          id={`${idPrefix}-author`}
          value={form.authorName}
          onChange={(e) => patch("authorName", e.target.value)}
          maxLength={100}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-github`}>
            {t("admin.github")}
          </Label>
          <div className="flex items-center gap-1.5">
            <Input
              id={`${idPrefix}-github`}
              type="url"
              value={form.githubUrl}
              onChange={(e) => patch("githubUrl", e.target.value)}
              maxLength={300}
              placeholder="https://github.com/..."
              className="min-w-0 flex-1"
            />
            <OpenUrlButton
              href={externalHref(form.githubUrl)}
              label={`${t("admin.openUrl") as string} — ${t("admin.github") as string}`}
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-twitter`}>
            {t("admin.twitter")}
          </Label>
          <div className="flex items-center gap-1.5">
            <Input
              id={`${idPrefix}-twitter`}
              type="url"
              value={form.twitterUrl}
              onChange={(e) => patch("twitterUrl", e.target.value)}
              maxLength={300}
              placeholder="https://x.com/..."
              className="min-w-0 flex-1"
            />
            <OpenUrlButton
              href={externalHref(form.twitterUrl)}
              label={`${t("admin.openUrl") as string} — ${t("admin.twitter") as string}`}
            />
          </div>
        </div>
      </div>

      {/* GitHub Wrapped 年度卡片：首页横幅与 /about 共用；留空隐藏卡片。 */}
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-wrapped`}>
          {t("admin.gitWrappedUsername")}
        </Label>
        <Input
          id={`${idPrefix}-wrapped`}
          value={form.gitWrappedUsername}
          onChange={(e) => patch("gitWrappedUsername", e.target.value)}
          maxLength={39}
          placeholder="zephyr110"
          className="sm:max-w-xs"
        />
        <p className="text-xs text-muted-foreground">
          {t("admin.gitWrappedUsernameHint")}
        </p>
      </div>

      {/* /about「关于我」正文：按语言分开，空行分段；留空回退内置文案。 */}
      <div className="space-y-4">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">
            {t("admin.aboutContentTitle")}
          </h3>
          <p className="text-xs text-muted-foreground">
            {t("admin.aboutContentHint")}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-about`}>
            {t("admin.aboutContentZh")}
          </Label>
          <Textarea
            id={`${idPrefix}-about`}
            value={form.aboutContent}
            onChange={(e) => patch("aboutContent", e.target.value)}
            rows={6}
            maxLength={4000}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-about-en`}>
            {t("admin.aboutContentEn")}
          </Label>
          <Textarea
            id={`${idPrefix}-about-en`}
            lang="en"
            value={form.aboutContentEn}
            onChange={(e) => patch("aboutContentEn", e.target.value)}
            rows={6}
            maxLength={4000}
          />
        </div>
      </div>

      {/* -mx/-mb 抵消弹窗内容区的 24px 内边距，让操作条与弹窗底边齐平 */}
      <div
        className={cn(
          stickyFooter &&
            "sticky bottom-0 z-10 -mx-6 -mb-6 border-t bg-popover/85 px-6 py-2 backdrop-blur"
        )}
      >
        <Button type="submit" disabled={saving || uploading}>
          {saving ? (t("admin.saving")) : (t("admin.saveSiteInfo"))}
        </Button>
      </div>
    </form>
  )
}

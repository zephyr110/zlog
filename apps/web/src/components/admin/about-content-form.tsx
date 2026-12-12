"use client"

import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { apiFetch } from "@/lib/api-client"
import { useT } from "@/components/layout/trans"
import { useSiteConfig } from "@/components/layout/site-config-provider"
import { toast } from "sonner"

type FormState = {
  aboutContent: string
  aboutContentEn: string
}

const EMPTY: FormState = { aboutContent: "", aboutContentEn: "" }

/** /about 页面的「关于我」正文编辑器（模块级配置）。 */
export function AboutContentForm({
  idPrefix = "about",
  active = true,
}: {
  idPrefix?: string
  /** keepMounted 页签：仅激活时才首次加载。 */
  active?: boolean
}) {
  const { t } = useT()
  const site = useSiteConfig()
  const [form, setForm] = useState<FormState>(EMPTY)
  const [saved, setSaved] = useState<FormState>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const loadedRef = useRef(false)

  useEffect(() => {
    if (!active || loadedRef.current) return
    let cancelled = false
    async function load() {
      try {
        const res = await fetch("/api/site-settings")
        if (!res.ok) throw new Error("failed")
        const data = await res.json()
        if (cancelled) return
        const s = data.settings
        const next = {
          aboutContent: s.aboutContent ?? "",
          aboutContentEn: s.aboutContentEn ?? "",
        }
        setForm(next)
        setSaved(next)
        loadedRef.current = true
      } catch {
        if (!cancelled) {
          // 与站点设置表单同一兜底：加载失败用当前上下文显示，避免把
          // 未加载的空白值在保存时写回真实数据。
          toast.error(t("admin.siteInfoLoadFailed"))
          const next = {
            aboutContent: site.aboutContent ?? "",
            aboutContentEn: site.aboutContentEn ?? "",
          }
          setForm(next)
          setSaved(next)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
    // 激活后加载一次；site 上下文只作兜底。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  const dirty =
    form.aboutContent !== saved.aboutContent ||
    form.aboutContentEn !== saved.aboutContentEn

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!dirty) return
    setSaving(true)
    try {
      // 只提交真正改过的字段：未改的语言字段可能已被另一窗口更新，
      // 整表提交会把它的新值回滚成我们手里的旧值。
      const patch: Partial<FormState> = {}
      if (form.aboutContent !== saved.aboutContent) {
        patch.aboutContent = form.aboutContent
      }
      if (form.aboutContentEn !== saved.aboutContentEn) {
        patch.aboutContentEn = form.aboutContentEn
      }
      const res = await apiFetch("/api/site-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || (t("admin.aboutPageSaveFailed")))
        return
      }
      const s = data.settings
      site.setSiteConfig((prev) => ({
        ...prev,
        aboutContent: s.aboutContent ?? prev.aboutContent,
        aboutContentEn: s.aboutContentEn ?? prev.aboutContentEn,
      }))
      setSaved((prev) => ({ ...prev, ...patch }))
      toast.success(t("admin.aboutPageSaved"))
    } catch {
      toast.error(t("admin.networkError"))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[10rem] items-center justify-center">
        <Spinner size="md" />
      </div>
    )
  }

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-6">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">
          {t("admin.aboutContentTitle")}
        </h3>
        <p className="text-xs text-muted-foreground">
          {t("admin.aboutContentHint")}
        </p>
      </div>

      {/* 中英正文并排，宽屏下各自可读行宽也不会拉得过长。 */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-zh`}>
            {t("admin.aboutContentZh")}
          </Label>
          <Textarea
            id={`${idPrefix}-zh`}
            value={form.aboutContent}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, aboutContent: e.target.value }))
            }
            rows={10}
            maxLength={4000}
            className="min-h-56"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-en`}>
            {t("admin.aboutContentEn")}
          </Label>
          <Textarea
            id={`${idPrefix}-en`}
            lang="en"
            value={form.aboutContentEn}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, aboutContentEn: e.target.value }))
            }
            rows={10}
            maxLength={4000}
            className="min-h-56"
          />
        </div>
      </div>

      <div>
        <Button type="submit" disabled={saving || !dirty}>
          {saving ? (t("admin.saving")) : (t("admin.saveAboutPage"))}
        </Button>
      </div>
    </form>
  )
}

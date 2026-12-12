"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { GitWrappedCard } from "@/components/layout/git-wrapped-card"
import { apiFetch } from "@/lib/api-client"
import { useT } from "@/components/layout/trans"
import { useSiteConfig } from "@/components/layout/site-config-provider"
import { toast } from "sonner"

/** GitHub Wrapped 卡片：首页横幅与 /about 共用的年度模块配置。 */
export function GitWrappedSettings() {
  const { t } = useT()
  const site = useSiteConfig()
  const [username, setUsername] = useState("")
  const [saved, setSaved] = useState("")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch("/api/site-settings")
        if (!res.ok) throw new Error("failed")
        const data = await res.json()
        if (cancelled) return
        const value = data.settings?.gitWrappedUsername ?? ""
        setUsername(value)
        setSaved(value)
      } catch {
        if (!cancelled) {
          // 与站点设置同一兜底：加载失败时用上下文显示，避免把空值写回。
          toast.error(t("admin.siteInfoLoadFailed"))
          setUsername(site.gitWrappedUsername)
          setSaved(site.gitWrappedUsername)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
    // 初次加载即可；site 上下文只作兜底。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (username === saved) return
    setSaving(true)
    try {
      // 只提交该字段，避免覆盖其他设置。
      const res = await apiFetch("/api/site-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gitWrappedUsername: username }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || (t("admin.gitWrappedSaveFailed")))
        return
      }
      const value = data.settings?.gitWrappedUsername ?? ""
      site.setSiteConfig((prev) => ({
        ...prev,
        gitWrappedUsername: value,
      }))
      setUsername(value)
      setSaved(value)
      toast.success(t("admin.gitWrappedSaved"))
    } catch {
      toast.error(t("admin.networkError"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("admin.gitWrappedTitle")}</CardTitle>
        <CardDescription>{t("admin.gitWrappedDesc")}</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex min-h-[10rem] items-center justify-center">
            <Spinner size="md" />
          </div>
        ) : (
          <form
            onSubmit={handleSave}
            className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start"
          >
            <div className="flex flex-col gap-6">
              <div className="space-y-2">
                <Label htmlFor="wrapped-username">
                  {t("admin.gitWrappedUsername")}
                </Label>
                <Input
                  id="wrapped-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  maxLength={39}
                  placeholder="zephyr110"
                  className="max-w-xs"
                />
                <p className="text-xs text-muted-foreground">
                  {t("admin.gitWrappedUsernameHint")}
                </p>
              </div>

              <div>
                <Button type="submit" disabled={saving || username === saved}>
                  {saving ? (t("admin.saving")) : (t("admin.saveGitWrapped"))}
                </Button>
              </div>
            </div>

            {/* 实时预览：用当前输入（含未保存值），空用户名时给占位说明。 */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                {t("admin.gitWrappedPreview")}
              </p>
              {username.trim() ? (
                <div className="max-w-[37.5rem]">
                  <GitWrappedCard username={username.trim()} />
                </div>
              ) : (
                <div className="flex aspect-[1200/630] max-w-[37.5rem] items-center justify-center rounded-2xl border border-dashed bg-muted/30 p-6 text-center text-sm text-muted-foreground">
                  {t("admin.gitWrappedPreviewEmpty")}
                </div>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  )
}

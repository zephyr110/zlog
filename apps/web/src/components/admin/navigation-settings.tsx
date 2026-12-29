"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { FolderTree, Plus, RotateCcw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { HeaderActions } from "@/components/admin/header-actions"
import { CategoryRow } from "@/components/admin/category-row"
import { CategoryFormDialog } from "@/components/admin/category-form-dialog"
import { ConfirmDeleteDialog } from "@/components/admin/confirm-delete-dialog"
import { apiFetch } from "@/lib/api-client"
import { useT } from "@/components/layout/trans"
import { useSiteConfig } from "@/components/layout/site-config-provider"
import {
  CATEGORY_MAX_COUNT,
  DEFAULT_NAV_CATEGORIES,
  localizedCategoryLabel,
  type NavCategoryDef,
} from "@/lib/categories"
import { CategoryIcon } from "@/lib/category-icons"

/** 列表快照（null/坏数据统一记作 "default"），保存前对账用。 */
function serializeCategories(raw: unknown): string {
  return Array.isArray(raw) ? JSON.stringify(raw) : "default"
}

/** 导航分类配置：模块面板的「导航分类」页签。 */
export function NavigationSettings({ active }: { active: boolean }) {
  const { t, locale } = useT()
  const site = useSiteConfig()
  const router = useRouter()
  const [items, setItems] = useState<NavCategoryDef[] | null>(null)
  const [customized, setCustomized] = useState(false)
  const [error, setError] = useState(false)
  // 是否成功加载过：重载失败时保留现有列表，只 toast。
  const loadedRef = useRef(false)
  // 最近一次与库同步的列表快照：保存前对账，防另一窗口的改动被整表覆盖。
  const baselineRef = useRef("default")
  const [saving, setSaving] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<NavCategoryDef | null>(null)
  const [deleting, setDeleting] = useState<NavCategoryDef | null>(null)
  const [restoreOpen, setRestoreOpen] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/site-settings")
      if (!res.ok) throw new Error("load failed")
      const data = await res.json()
      const raw = data?.settings?.navCategories
      const isCustom = Array.isArray(raw)
      setItems(isCustom ? (raw as NavCategoryDef[]) : DEFAULT_NAV_CATEGORIES)
      setCustomized(isCustom)
      baselineRef.current = serializeCategories(raw)
      loadedRef.current = true
      setError(false)
    } catch {
      if (loadedRef.current) {
        toast.error(t("admin.networkError") as string)
      } else {
        setError(true)
      }
    }
  }, [t])

  useEffect(() => {
    // keepMounted：四个面板同屏挂载，非激活页签不该发请求。
    if (!active || loadedRef.current) return
    void load()
  }, [active, load])

  /** 整表写回 + 同步上下文。返回 false 时由调用方回滚本地列表。 */
  async function persist(
    next: NavCategoryDef[] | null,
    successMessage?: string
  ): Promise<boolean> {
    setSaving(true)
    try {
      // 面板可能挂很久：库里的列表若已被另一窗口改过，整表写回会吞掉那些改动。
      const check = await apiFetch("/api/site-settings")
      if (check.ok) {
        const latest = (await check.json())?.settings?.navCategories
        if (serializeCategories(latest) !== baselineRef.current) {
          toast.error(t("admin.categoryConflictReloaded") as string)
          await load()
          return false
        }
      }
      const res = await apiFetch("/api/site-settings", {
        method: "PUT",
        body: JSON.stringify({ navCategories: next }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        toast.error(
          (data?.error as string) || (t("admin.categorySaveFailed") as string)
        )
        return false
      }
      const raw = data?.settings?.navCategories
      const savedList = Array.isArray(raw)
        ? (raw as NavCategoryDef[])
        : DEFAULT_NAV_CATEGORIES
      const savedCustomized = Array.isArray(raw)
      baselineRef.current = serializeCategories(raw)
      setItems(savedList)
      setCustomized(savedCustomized)
      site.setSiteConfig((prev) => ({
        ...prev,
        navCategories: savedList,
        navCategoriesCustomized: savedCustomized,
      }))
      // 前台导航/文档标题读服务端缓存，刷新一次让其余服务组件跟上。
      router.refresh()
      if (successMessage) toast.success(successMessage)
      return true
    } catch {
      toast.error(t("admin.networkError") as string)
      return false
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveCategory(category: NavCategoryDef): Promise<boolean> {
    if (!items) return false
    const prev = items
    const next = editing
      ? items.map((c) => (c.key === category.key ? category : c))
      : [...items, category]
    setItems(next)
    const ok = await persist(
      next,
      t(editing ? "admin.categorySaved" : "admin.categoryCreated") as string
    )
    // 冲突时 persist 已重载最新列表（新引用）；此时别再回滚成旧值。
    if (!ok) setItems((cur) => (cur === next ? prev : cur))
    return ok
  }

  async function handleMove(index: number, direction: "up" | "down") {
    if (!items || saving) return
    const target = direction === "up" ? index - 1 : index + 1
    if (target < 0 || target >= items.length) return
    const prev = items
    const next = [...items]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    setItems(next)
    const ok = await persist(next)
    // 冲突时 persist 已重载最新列表（新引用）；此时别再回滚成旧值。
    if (!ok) setItems((cur) => (cur === next ? prev : cur))
  }

  async function handleDelete() {
    if (!items || !deleting) return
    const prev = items
    const next = items.filter((c) => c.key !== deleting.key)
    setItems(next)
    const ok = await persist(next, t("admin.categoryDeleted") as string)
    // 冲突时 persist 已重载最新列表（新引用）；此时别再回滚成旧值。
    if (!ok) setItems((cur) => (cur === next ? prev : cur))
    else setDeleting(null)
  }

  async function handleRestore() {
    const ok = await persist(null, t("admin.categoryRestored") as string)
    if (ok) setRestoreOpen(false)
  }

  function openCreate() {
    if (items && items.length >= CATEGORY_MAX_COUNT) {
      toast.error(limitMessage)
      return
    }
    setEditing(null)
    setFormOpen(true)
  }

  const limitReached = (items?.length ?? 0) >= CATEGORY_MAX_COUNT
  const limitMessage = (t("admin.categoryLimitReached") as (
    max: number
  ) => string)(CATEGORY_MAX_COUNT)
  const deletingName = deleting
    ? localizedCategoryLabel(deleting, locale)
    : ""

  return (
    <div className="flex flex-col gap-6">
      {/* 页签 keepMounted：非激活页签不能把动作按钮投进顶栏。 */}
      {active && (
        <HeaderActions>
          {customized && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon"
                    disabled={saving}
                    aria-label={t("admin.restoreCategories") as string}
                    onClick={() => setRestoreOpen(true)}
                  >
                    <RotateCcw size={16} />
                  </Button>
                }
              />
              <TooltipContent>
                {t("admin.restoreCategories") as string}
              </TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon"
                  disabled={saving || items === null || limitReached}
                  aria-label={t("admin.newCategory") as string}
                  onClick={openCreate}
                >
                  <Plus size={16} />
                </Button>
              }
            />
            <TooltipContent>
              {limitReached
                ? limitMessage
                : (t("admin.newCategory") as string)}
            </TooltipContent>
          </Tooltip>
        </HeaderActions>
      )}

      {error ? (
        <EmptyState
          icon={<FolderTree className="size-8" />}
          title={t("admin.loadFailed") as string}
          action={
            <Button variant="outline" onClick={() => void load()}>
              {t("admin.retry") as string}
            </Button>
          }
        />
      ) : items === null ? (
        <div className="flex flex-col gap-4">
          {[0, 1, 2].map((i) => (
            // 与 CategoryRow 同构：小屏只留 more 按钮位，sm+ 四个图标按钮。
            <div
              key={i}
              className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-3"
            >
              <Skeleton className="size-10 shrink-0 rounded-lg" />
              <div className="flex min-w-0 flex-1 flex-col space-y-1">
                <Skeleton className="h-4 w-1/3 rounded" />
                <Skeleton className="h-3.5 w-1/2 rounded" />
              </div>
              <div className="flex shrink-0 items-center justify-end gap-1.5">
                <Skeleton className="size-8 rounded-md sm:hidden" />
                <div className="hidden items-center gap-1.5 sm:flex">
                  {[0, 1, 2, 3].map((j) => (
                    <Skeleton key={j} className="size-8 rounded-md" />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <Card>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-start gap-3">
                {/* 深色主题的 primary 是深色填充色，作前景会看不清；图标用前景色。 */}
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary dark:text-foreground">
                  <FolderTree size={18} />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-medium">
                    {t("admin.categoryHintTitle") as string}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t("admin.categoryHintDesc") as string}
                  </p>
                </div>
                <Badge
                  variant={customized ? "secondary" : "outline"}
                  className="shrink-0"
                >
                  {t(
                    customized
                      ? "admin.categoryModeCustom"
                      : "admin.categoryModeDefault"
                  ) as string}
                </Badge>
              </div>

              <div className="space-y-2 border-t pt-4">
                <p className="text-xs font-medium text-muted-foreground">
                  {t("admin.categoryPreview") as string}
                </p>
                {items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("admin.categoryPreviewEmpty") as string}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {items.map((def) => (
                      <span
                        key={def.key}
                        title={def.key}
                        className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs"
                      >
                        <CategoryIcon
                          name={def.icon}
                          size={13}
                          className="shrink-0 text-muted-foreground"
                        />
                        <span className="font-medium">
                          {localizedCategoryLabel(def, locale)}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {items.length === 0 ? (
            <EmptyState
              icon={<FolderTree className="size-8" />}
              title={t("admin.categoryEmpty") as string}
              description={t("admin.categoryEmptyHint") as string}
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    variant="outline"
                    disabled={saving}
                    onClick={() => setRestoreOpen(true)}
                  >
                    <RotateCcw size={16} />
                    {t("admin.restoreCategories") as string}
                  </Button>
                  <Button disabled={saving} onClick={openCreate}>
                    <Plus size={16} />
                    {t("admin.newCategory") as string}
                  </Button>
                </div>
              }
            />
          ) : (
            <div className="flex flex-col gap-4">
              {items.map((category, index) => (
                <CategoryRow
                  key={category.key}
                  category={category}
                  isFirst={index === 0}
                  isLast={index === items.length - 1}
                  busy={saving}
                  onMove={(direction) => void handleMove(index, direction)}
                  onEdit={() => {
                    setEditing(category)
                    setFormOpen(true)
                  }}
                  onDelete={() => setDeleting(category)}
                />
              ))}
            </div>
          )}
        </>
      )}

      <CategoryFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        category={editing}
        categories={items ?? []}
        onSave={handleSaveCategory}
      />

      <ConfirmDeleteDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        onConfirm={handleDelete}
        busy={saving}
        title={t("admin.deleteCategoryTitle") as string}
        description={
          deleting
            ? (t("admin.deleteCategoryDesc") as (name: string) => string)(
                deletingName
              )
            : ""
        }
      />

      <Dialog
        open={restoreOpen}
        onOpenChange={(open) => {
          if (!open && saving) return
          setRestoreOpen(open)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("admin.restoreCategoryTitle") as string}
            </DialogTitle>
            <DialogDescription>
              {t("admin.restoreCategoryDesc") as string}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => setRestoreOpen(false)}
            >
              {t("admin.cancel") as string}
            </Button>
            <Button disabled={saving} onClick={() => void handleRestore()}>
              {saving && <Spinner size="sm" />}
              {t("admin.restoreCategories") as string}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { FolderGit2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { EmptyState } from "@/components/ui/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { HeaderActions } from "@/components/admin/header-actions"
import { ProjectRow } from "@/components/admin/project-row"
import { ProjectFormDialog } from "@/components/admin/project-form-dialog"
import { ConfirmDeleteDialog } from "@/components/admin/confirm-delete-dialog"
import { apiFetch } from "@/lib/api-client"
import { useT } from "@/components/layout/trans"
import { useSiteConfig } from "@/components/layout/site-config-provider"
import { toast } from "sonner"
import { type Project } from "@zlog/database"

/** 项目页：展示开关 + 内容管理，统一收纳在模块配置中。 */
export function ProjectsSettings({ active }: { active: boolean }) {
  const { t } = useT()
  const site = useSiteConfig()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [error, setError] = useState(false)
  // 是否成功加载过：重载失败时用它区分"首次加载失败"（重试空态）
  // 与"已有列表时的失败"（保留列表，仅 toast）。
  const loadedRef = useRef(false)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [togglingEnabled, setTogglingEnabled] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState<Project | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/admin/projects")
      if (!res.ok) throw new Error("load failed")
      const data = await res.json()
      loadedRef.current = true
      setProjects(data.projects ?? [])
      setError(false)
    } catch {
      // 已有数据时（重载失败）保留列表，只提示——否则看起来像数据丢失；
      // 首次加载失败才切到重试空态。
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

  /** 总开关：乐观更新 + 失败回滚。 */
  async function handleToggleEnabled(next: boolean) {
    const prev = site.projectsEnabled
    setTogglingEnabled(true)
    site.setSiteConfig((p) => ({ ...p, projectsEnabled: next }))
    try {
      const res = await apiFetch("/api/site-settings", {
        method: "PUT",
        body: JSON.stringify({ projectsEnabled: next }),
      })
      if (!res.ok) throw new Error("save failed")
      toast.success(t("admin.projectSaved") as string)
    } catch {
      site.setSiteConfig((p) => ({ ...p, projectsEnabled: prev }))
      toast.error(t("admin.networkError") as string)
    } finally {
      setTogglingEnabled(false)
    }
  }

  async function handleMove(project: Project, direction: "up" | "down") {
    setBusyId(project.id)
    try {
      const res = await apiFetch(`/api/admin/projects/${project.id}/move`, {
        method: "POST",
        body: JSON.stringify({ direction }),
      })
      if (!res.ok) throw new Error("move failed")
      await load()
    } catch {
      toast.error(t("admin.networkError") as string)
    } finally {
      // 只清本行的 busy:期间其他行在途时,不能把它的控件提前放开(双提交)
      setBusyId((cur) => (cur === project.id ? null : cur))
    }
  }

  /** 可见性切换：乐观更新 + 失败回滚。 */
  async function handleToggleVisible(project: Project, visible: boolean) {
    const prevVisible = project.visible
    setBusyId(project.id)
    setProjects((prev) =>
      prev ? prev.map((p) => (p.id === project.id ? { ...p, visible } : p)) : prev
    )
    try {
      const res = await apiFetch(`/api/admin/projects/${project.id}`, {
        method: "PUT",
        body: JSON.stringify({ visible }),
      })
      if (!res.ok) throw new Error("save failed")
    } catch {
      setProjects((prev) =>
        prev
          ? prev.map((p) => (p.id === project.id ? { ...p, visible: prevVisible } : p))
          : prev
      )
      toast.error(t("admin.networkError") as string)
    } finally {
      // 只清本行的 busy:期间其他行在途时,不能把它的控件提前放开(双提交)
      setBusyId((cur) => (cur === project.id ? null : cur))
    }
  }

  async function handleDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      const res = await apiFetch(`/api/admin/projects/${deleting.id}`, {
        method: "DELETE",
      })
      if (!res.ok) throw new Error("delete failed")
      toast.success(t("admin.projectDeleted") as string)
      setDeleting(null)
      await load()
    } catch {
      toast.error(t("admin.networkError") as string)
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      {active && (
        <HeaderActions>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon"
                  aria-label={t("admin.newProject") as string}
                  onClick={() => {
                    setEditing(null)
                    setFormOpen(true)
                  }}
                >
                  <Plus size={16} />
                </Button>
              }
            />
            <TooltipContent>{t("admin.newProject") as string}</TooltipContent>
          </Tooltip>
        </HeaderActions>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("admin.projectsPage") as string}</CardTitle>
          <CardDescription>{t("admin.projectsPageDesc") as string}</CardDescription>
        </CardHeader>
        <CardContent className="flex items-start justify-between gap-6">
          <div className="space-y-1">
            <Label
              htmlFor="module-projects-enabled"
              className="text-sm font-medium"
            >
              {t("admin.projectsEnabled") as string}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t("admin.projectsEnabledHint") as string}
            </p>
          </div>
          <Switch
            id="module-projects-enabled"
            checked={site.projectsEnabled}
            disabled={togglingEnabled}
            onCheckedChange={handleToggleEnabled}
            aria-label={t("admin.projectsEnabled") as string}
          />
        </CardContent>
      </Card>

      {error ? (
        <EmptyState
          icon={<FolderGit2 className="size-8" />}
          title={t("admin.loadFailed") as string}
          action={
            <Button variant="outline" onClick={() => void load()}>
              {t("admin.retry") as string}
            </Button>
          }
        />
      ) : projects === null ? (
        <div className="flex flex-col gap-4">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-3"
            >
              {/* 与 ProjectRow 同构：封面决定行高，右侧两行文案 + 固定宽度操作区 */}
              <Skeleton className="aspect-video w-28 shrink-0 rounded-md sm:w-40" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Skeleton className="h-4 w-2/5 rounded" />
                <Skeleton className="h-3.5 w-3/5 rounded" />
              </div>
              <div className="flex w-full shrink-0 items-center justify-end gap-1.5 lg:w-auto">
                <Skeleton className="h-5 w-9 rounded-full" />
                {/* 小屏四个操作收进 more 菜单，只留一个按钮位；sm+ 四个图标按钮。 */}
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
      ) : projects.length === 0 ? (
        <EmptyState
          icon={<FolderGit2 className="size-8" />}
          title={t("admin.projectEmpty") as string}
          description={t("admin.projectEmptyHint") as string}
          action={
            <Button
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              {t("admin.newProject") as string}
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-4">
          {projects.map((project, index) => (
            <ProjectRow
              key={project.id}
              project={project}
              isFirst={index === 0}
              isLast={index === projects.length - 1}
              busy={busyId === project.id}
              onMove={(direction) => void handleMove(project, direction)}
              onToggleVisible={(visible) => void handleToggleVisible(project, visible)}
              onEdit={() => {
                setEditing(project)
                setFormOpen(true)
              }}
              onDelete={() => setDeleting(project)}
            />
          ))}
        </div>
      )}

      <ProjectFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        project={editing}
        onSaved={() => void load()}
      />

      <ConfirmDeleteDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        onConfirm={handleDelete}
        busy={deleteBusy}
        title={t("admin.deleteProjectTitle") as string}
        description={
          deleting
            ? (t("admin.deleteProjectDesc") as (title: string) => string)(deleting.title)
            : ""
        }
      />
    </div>
  )
}

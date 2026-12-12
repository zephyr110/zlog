"use client"

import { useEffect, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { useT } from "@/components/layout/trans"
import {
  CATEGORY_DESC_MAX,
  CATEGORY_KEY_MAX,
  CATEGORY_KEY_RE,
  CATEGORY_LABEL_MAX,
  slugifyCategoryKey,
  type NavCategoryDef,
} from "@/lib/categories"
import {
  CATEGORY_ICON_NAMES,
  DEFAULT_CATEGORY_ICON,
  getCategoryIcon,
} from "@/lib/category-icons"

interface FormState {
  key: string
  labelZh: string
  labelEn: string
  descZh: string
  descEn: string
  icon: string
}

const EMPTY_FORM: FormState = {
  key: "",
  labelZh: "",
  labelEn: "",
  descZh: "",
  descEn: "",
  icon: DEFAULT_CATEGORY_ICON,
}

interface CategoryFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** null = 新建 */
  category: NavCategoryDef | null
  /** 现有分类，用于新建时的 key 去重。 */
  categories: readonly NavCategoryDef[]
  onSave: (category: NavCategoryDef) => Promise<boolean>
}

export function CategoryFormDialog({
  open,
  onOpenChange,
  category,
  categories,
  onSave,
}: CategoryFormDialogProps) {
  const { t } = useT()
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [keyTouched, setKeyTouched] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // 打开时按 category 重置（新建 → 空表单）
  useEffect(() => {
    if (!open) return
    setForm( // eslint-disable-line react-hooks/set-state-in-effect -- one-time reset when the dialog opens
      category
        ? {
            key: category.key,
            labelZh: category.labelZh,
            labelEn: category.labelEn,
            descZh: category.descZh,
            descEn: category.descEn,
            icon: category.icon,
          }
        : EMPTY_FORM
    )
    setKeyTouched(false)
  }, [open, category])

  function patch<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  function handleLabelEn(value: string) {
    setForm((f) => ({
      ...f,
      labelEn: value,
      // 新建时从英文名生成 key；手动改过 key 后不再覆盖。
      key: !category && !keyTouched ? slugifyCategoryKey(value) : f.key,
    }))
  }

  const key = form.key.trim()
  const keyInvalid =
    key !== "" && (!CATEGORY_KEY_RE.test(key) || key.length > CATEGORY_KEY_MAX)
  const keyDuplicate =
    !category && key !== "" && categories.some((c) => c.key === key)
  const canSave =
    !submitting &&
    key !== "" &&
    !keyInvalid &&
    !keyDuplicate &&
    form.labelZh.trim() !== "" &&
    form.labelEn.trim() !== ""

  async function handleSave() {
    if (!canSave) return
    setSubmitting(true)
    const saved = await onSave({
      key,
      labelZh: form.labelZh.trim(),
      labelEn: form.labelEn.trim(),
      descZh: form.descZh.trim(),
      descEn: form.descEn.trim(),
      icon: form.icon,
    })
    setSubmitting(false)
    if (saved) onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // 保存请求在途时不许 ESC/遮罩关闭——否则会丢掉这次结果。
        if (!next && submitting) return
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-w-[min(32rem,100%)]">
        <DialogHeader>
          <DialogTitle>
            {t(category ? "admin.editCategory" : "admin.newCategory") as string}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="category-label-zh">
                {t("admin.categoryLabelZh") as string}
              </Label>
              <Input
                id="category-label-zh"
                value={form.labelZh}
                maxLength={CATEGORY_LABEL_MAX}
                onChange={(e) => patch("labelZh", e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="category-label-en">
                {t("admin.categoryLabelEn") as string}
              </Label>
              <Input
                id="category-label-en"
                value={form.labelEn}
                maxLength={CATEGORY_LABEL_MAX}
                onChange={(e) => handleLabelEn(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="category-key">
              {t("admin.categoryKey") as string}
            </Label>
            <Input
              id="category-key"
              value={form.key}
              maxLength={CATEGORY_KEY_MAX}
              readOnly={!!category}
              placeholder="frontend"
              aria-readonly={!!category}
              className={cn("font-mono", category && "bg-muted/50")}
              onChange={(e) => {
                setKeyTouched(true)
                patch("key", e.target.value.toLowerCase())
              }}
            />
            <p className="text-xs text-muted-foreground">
              {t("admin.categoryKeyHint") as string}
            </p>
            {keyInvalid && (
              <p className="text-xs text-destructive">
                {t("admin.categoryKeyInvalid") as string}
              </p>
            )}
            {keyDuplicate && (
              <p className="text-xs text-destructive">
                {t("admin.categoryKeyDuplicate") as string}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label>{t("admin.categoryIcon") as string}</Label>
            <div
              role="radiogroup"
              aria-label={t("admin.categoryIcon") as string}
              className="grid grid-cols-8 gap-1.5"
            >
              {CATEGORY_ICON_NAMES.map((name) => {
                const Icon = getCategoryIcon(name)
                const active = form.icon === name
                return (
                  <button
                    key={name}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={name}
                    title={name}
                    onClick={() => patch("icon", name)}
                    className={cn(
                      "flex h-9 items-center justify-center rounded-md border transition-colors",
                      active
                        ? "border-primary bg-primary/10 text-primary dark:text-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    <Icon size={16} />
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="category-desc-zh">
              {t("admin.categoryDescZh") as string}
            </Label>
            <Textarea
              id="category-desc-zh"
              value={form.descZh}
              rows={2}
              maxLength={CATEGORY_DESC_MAX}
              placeholder={t("admin.categoryDescPlaceholder") as string}
              onChange={(e) => patch("descZh", e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="category-desc-en">
              {t("admin.categoryDescEn") as string}
            </Label>
            <Textarea
              id="category-desc-en"
              value={form.descEn}
              rows={2}
              maxLength={CATEGORY_DESC_MAX}
              placeholder={t("admin.categoryDescPlaceholder") as string}
              onChange={(e) => patch("descEn", e.target.value)}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            {t("admin.cancel") as string}
          </Button>
          <Button disabled={!canSave} onClick={() => void handleSave()}>
            {submitting && <Spinner size="sm" />}
            {t("admin.save") as string}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

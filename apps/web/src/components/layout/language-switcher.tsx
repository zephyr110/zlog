"use client"

import { Languages } from "lucide-react"
import { useLocale } from "@/components/layout/i18n-provider"
import { localeLabels, locales } from "@/lib/i18n"
import { IconButton } from "@/components/ui/icon-button"
import { SegmentedSlider } from "@/components/ui/segmented-slider"
import { useT } from "@/components/layout/trans"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip"

export function LanguageSwitcher({
  variant = "icon",
}: {
  /** footer = labelled settings row; icon = compact header/menu button */
  variant?: "icon" | "footer"
}) {
  const { locale, setLocale } = useLocale()
  const { t } = useT()

  function toggle() {
    const currentIndex = locales.indexOf(locale)
    const next = locales[(currentIndex + 1) % locales.length]
    setLocale(next)
  }

  const nextLocale = locales[(locales.indexOf(locale) + 1) % locales.length]
  // Visible text is the *current* locale; the accessible name must describe
  // the action (and the target), not repeat "English" over a "中文" label.
  const switchLabel = t("site.switchToLanguage")(localeLabels[nextLocale])

  if (variant === "footer") {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={toggle}
              aria-label={switchLabel}
              className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <Languages size={18} />
            </button>
          }
        />
        <TooltipContent side="top" sideOffset={6}>
          {switchLabel}
        </TooltipContent>
      </Tooltip>
    )
  }

  return (
    <IconButton onClick={toggle} aria-label={switchLabel} title={switchLabel} className="text-xs font-medium">
      <span lang={locale}>{locale === "zh" ? "中文" : "EN"}</span>
    </IconButton>
  )
}

// 32px 段装不下 "English"，滑块内用短标签，无障碍名仍用完整语言名
const sliderLabels = { zh: "中文", en: "EN" } as const

/** Footer-menu row: two-way sliding switch for the locale. */
export function LanguageSliderRow() {
  const { locale, setLocale } = useLocale()
  const { t } = useT()

  return (
    <div className="flex items-center gap-2.5 rounded-md px-1.5 py-1 text-sm">
      <Languages size={16} />
      <span>{t("admin.language")}</span>
      <SegmentedSlider
        className="ml-auto"
        label={t("admin.language")}
        value={locale}
        onValueChange={setLocale}
        options={locales.map((option) => ({
          value: option,
          label: <span lang={option}>{sliderLabels[option]}</span>,
          ariaLabel: localeLabels[option],
        }))}
      />
    </div>
  )
}

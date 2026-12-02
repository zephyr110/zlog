"use client"

import { useT } from "@/components/layout/trans"
import { cn } from "@/lib/utils"
import type { MediaTagFacet } from "@/hooks/use-media-library"

/**
 * Tag chips under the media toolbar: 全部 + one chip per tag with its
 * library-wide count. Clicking the selected chip clears the filter.
 * Renders nothing until the library has tags, so untagged libraries keep
 * their original layout.
 */
export function MediaTagFilterBar({
  facets,
  value,
  onChange,
}: {
  facets: MediaTagFacet[]
  value: string | null
  onChange: (tag: string | null) => void
}) {
  const { t } = useT()
  if (facets.length === 0 && !value) return null

  return (
    <div
      role="group"
      aria-label={t("admin.tagFilterAria")}
      className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]"
    >
      <button
        type="button"
        aria-pressed={!value}
        onClick={() => onChange(null)}
        className={chipClass(!value)}
      >
        {t("admin.allTags")}
      </button>
      {facets.map(({ tag, count }) => {
        const active = value === tag
        return (
          <button
            key={tag}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? null : tag)}
            className={chipClass(active)}
          >
            <span className="max-w-40 truncate">{tag}</span>
            <span className="tabular-nums opacity-60">{count}</span>
          </button>
        )
      })}
    </div>
  )
}

function chipClass(active: boolean): string {
  return cn(
    "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-3 text-xs font-medium transition-colors",
    active
      ? "bg-primary text-primary-foreground"
      : "bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground"
  )
}

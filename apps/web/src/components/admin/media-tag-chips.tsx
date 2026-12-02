"use client"

import { cn } from "@/lib/utils"

/** Up to `max` tag chips + a “+N” overflow marker. Renders nothing when
 *  the file has no tags, so untagged cards keep their exact layout. */
export function MediaTagChips({
  tags,
  max = 2,
  className,
}: {
  tags?: string[]
  max?: number
  className?: string
}) {
  if (!tags || tags.length === 0) return null
  const shown = tags.slice(0, max)
  const hidden = tags.length - shown.length
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1", className)}>
      {shown.map((tag) => (
        <span
          key={tag}
          className="max-w-24 truncate rounded bg-muted px-1.5 py-0.5 text-[10px] leading-tight text-muted-foreground"
        >
          {tag}
        </span>
      ))}
      {hidden > 0 && (
        <span className="shrink-0 text-[10px] leading-tight text-muted-foreground">
          +{hidden}
        </span>
      )}
    </span>
  )
}

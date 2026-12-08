"use client"

import * as React from "react"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"

import { cn } from "@/lib/utils"

/**
 * Dropdown-menu row control: segmented slider with a thumb that slides to the
 * selected segment. Segments are menu radio items, so arrow keys reach them and
 * the menu stays open (closeOnClick={false}) to preview the change.
 */
export function SegmentedSlider<T extends string>({
  label,
  value,
  options,
  onValueChange,
  className,
}: {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: React.ReactNode; ariaLabel: string }>
  onValueChange: (value: T) => void
  className?: string
}) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  )

  return (
    <MenuPrimitive.RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className={cn(
        "relative flex w-fit items-center rounded-md bg-muted p-0.5",
        className
      )}
    >
      <span
        aria-hidden
        className="absolute inset-y-0.5 left-0.5 rounded-sm bg-background shadow-sm ring-1 ring-border/60 transition-transform duration-150 ease-out"
        style={{
          width: `calc((100% - 4px) / ${options.length})`,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((option) => (
        <MenuPrimitive.RadioItem
          key={option.value}
          value={option.value}
          closeOnClick={false}
          aria-label={option.ariaLabel}
          className="relative z-10 inline-flex h-6 w-8 cursor-pointer items-center justify-center rounded-sm text-xs text-muted-foreground transition-colors duration-150 outline-hidden select-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring data-[checked]:text-foreground"
        >
          {option.label}
        </MenuPrimitive.RadioItem>
      ))}
    </MenuPrimitive.RadioGroup>
  )
}

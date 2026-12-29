"use client"

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import { Globe, Map as MapIcon, Maximize2 } from "lucide-react"
import { hasFlag } from "country-flag-icons"
import * as Flags from "country-flag-icons/react/3x2"
import { geoRobinson } from "d3-geo-projection"
import { WORLD_LAND_MAP } from "@/lib/world-land-map"
import { COUNTRY_CENTROIDS } from "@/lib/country-centroids"
import {
  clampFlingVelocity,
  clampLat,
  degreesPerPx,
  dragGlobeCenter,
  easeInOutCubic,
  GLOBE_CENTER,
  GLOBE_FLING_STOP_SPEED,
  GLOBE_RADIUS,
  globePaths,
  globeProjection,
  initialGlobeCenter,
  interpolateGlobeCenter,
  isFrontFacing,
  stepGlobeInertia,
  wrapLon,
  type GlobeCenter,
  type GlobeVelocity,
} from "@/lib/globe"
import { TruncateTooltip } from "@/components/ui/truncate-tooltip"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { AdminBlockEmpty } from "@/components/admin/admin-block-empty"
import { useCanHover, useMediaQuery } from "@/hooks/use-media-query"
import { useT } from "@/components/layout/trans"
import { cn } from "@/lib/utils"
import type { Locale } from "@/lib/i18n"

interface CountryDatum {
  /** ISO 3166-1 alpha-2 (GA countryId), used to locate the pin. */
  code: string
  name: string
  users: number
}

interface PinData {
  /** ISO 3166-1 alpha-2 — drives the SVG flag in tooltips/chips. */
  code: string
  name: string
  users: number
  radius: number
  /** [lat, lng] centroid — projected per view (Robinson vs orthographic). */
  centroid: readonly [number, number]
}

interface ProjectedPin extends PinData {
  x: number
  y: number
}

type LegendMode = "scroll" | "grid"
type MapView = "flat" | "globe"

/** Same Robinson params as the precomputed land path. */
const PIN_PROJECTION = geoRobinson()
  .scale(WORLD_LAND_MAP.projection.scale)
  .translate([
    WORLD_LAND_MAP.projection.translate[0],
    WORLD_LAND_MAP.projection.translate[1],
  ])

const {
  width: MAP_WIDTH,
  height: MAP_HEIGHT,
  path: LAND_PATH,
} = WORLD_LAND_MAP

/** The dialog map spans the dialog width at its natural ratio, so the
 *  dialog's width cap is derived from the viewport height (see below). */
const MAP_ASPECT = MAP_WIDTH / MAP_HEIGHT

/** Invisible hit target floor — map coords are tiny; without this, phone
 *  taps miss the pin core entirely. */
const PIN_HIT_MIN = 2.2

/** Pointer travel (px) before a press on the globe turns into a drag. */
const DRAG_THRESHOLD_PX = 4

/** Chip-select rotation (ms) — long enough to read the arc, short enough to feel instant. */
const GLOBE_ROTATE_MS = 450

/**
 * 0.01 map units ≈ 0.06px on screen. Keeps SSR (Node) and client (Chrome)
 * trig results in the same string — their ULP drift otherwise fails hydration.
 */
const roundCoord = (v: number) => Math.round(v * 100) / 100

/** Localize a GA country via ISO code; fall back to the API string. */
function localizedCountryName(
  code: string,
  fallback: string,
  locale: Locale,
  notSetLabel: string
): string {
  if (!code || code === "(not set)" || fallback === "(not set)") {
    return notSetLabel
  }
  if (!/^[A-Za-z]{2}$/.test(code)) return fallback
  try {
    return (
      new Intl.DisplayNames([locale === "zh" ? "zh-CN" : "en"], {
        type: "region",
      }).of(code.toUpperCase()) ?? fallback
    )
  } catch {
    return fallback
  }
}

type FlagSize = "sm" | "md" | "lg"

const FLAG_SIZE_CLASS: Record<FlagSize, string> = {
  sm: "h-3 w-[1.125rem]",
  md: "h-3.5 w-5",
  lg: "h-4 w-6",
}

function FlagFallback({
  size,
  className,
}: {
  size: FlagSize
  className?: string
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        FLAG_SIZE_CLASS[size],
        className
      )}
      aria-hidden
    >
      <span className="size-1.5 rounded-full bg-chart-2" />
    </span>
  )
}

/**
 * Cross-platform SVG flag (country-flag-icons). System emoji flags are
 * unreliable on Windows — these render identically everywhere.
 *
 * Uses the static react/3x2 barrel (Turbopack cannot resolve dynamic
 * `import(\`…/${cc}\`)` into that package). The module is admin-only via
 * Traffic’s client boundary.
 */
function CountryFlag({
  code,
  size = "sm",
  className,
}: {
  code: string
  size?: FlagSize
  className?: string
}) {
  const cc = code.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(cc) || !hasFlag(cc)) {
    return <FlagFallback size={size} className={className} />
  }
  const Flag = Flags[cc as keyof typeof Flags]
  if (!Flag) {
    return <FlagFallback size={size} className={className} />
  }
  return (
    <Flag
      className={cn(
        "shrink-0 rounded-[2px] ring-1 ring-border/40",
        FLAG_SIZE_CLASS[size],
        className
      )}
      aria-hidden
    />
  )
}

function useLocalizedCountries(countries: CountryDatum[]) {
  const { t, locale } = useT()
  return useMemo(() => {
    const notSet = t("admin.countryNotSet") as string
    const byName = new Map<string, CountryDatum & { name: string }>()
    for (const c of countries) {
      const name = localizedCountryName(c.code, c.name, locale, notSet)
      const entry = byName.get(name)
      if (entry) entry.users += c.users
      else byName.set(name, { ...c, name })
    }
    return [...byName.values()].sort((a, b) => b.users - a.users)
  }, [countries, locale, t])
}

/**
 * Flat map ↔ 3D globe switch, shared by the card header and the expand
 * dialog header (the two views of the same panel stay in sync). Styled
 * after SegmentedSlider: a muted track with a raised active segment.
 */
function MapViewToggle({
  view,
  onViewChange,
  className,
}: {
  view: MapView
  onViewChange: (view: MapView) => void
  className?: string
}) {
  const { t } = useT()
  const options = [
    {
      value: "flat" as const,
      label: t("admin.analyticsMapFlat"),
      Icon: MapIcon,
    },
    {
      value: "globe" as const,
      label: t("admin.analyticsMapGlobe"),
      Icon: Globe,
    },
  ]
  return (
    <div
      role="group"
      aria-label={t("admin.analyticsMapView")}
      className={cn(
        "inline-flex shrink-0 items-center rounded-md bg-muted p-0.5",
        className
      )}
    >
      {options.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          aria-label={label}
          title={label}
          onClick={() => onViewChange(value)}
          className={cn(
            "inline-flex size-6 cursor-pointer items-center justify-center rounded-sm transition-colors outline-hidden focus-visible:ring-1 focus-visible:ring-ring",
            view === value
              ? "bg-background text-foreground shadow-sm ring-1 ring-border/60"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <Icon className="size-3.5" aria-hidden />
        </button>
      ))}
    </div>
  )
}

/**
 * Robinson filled-land silhouette + projected traffic pins. `legend="scroll"`
 * keeps the compact card chip row; `legend="grid"` wraps every country in
 * the expand dialog so nothing hides behind horizontal scroll.
 *
 * `view="globe"` swaps the silhouette for an orthographic 3D globe in the
 * same viewBox: drag to rotate, same pins/tooltips/chip selection.
 */
function CountryMapView({
  countries,
  usersLabel,
  legend,
  view,
}: {
  countries: CountryDatum[]
  usersLabel: string
  legend: LegendMode
  view: MapView
}) {
  const { locale } = useT()
  const [tooltip, setTooltip] = useState<PinData | null>(null)
  const canHover = useCanHover()
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const localizedCountries = useLocalizedCountries(countries)
  const oceanGradientId = `globe-ocean-${useId().replace(/:/g, "")}`

  const totalUsers =
    localizedCountries.reduce((sum, c) => sum + c.users, 0) || 1

  // Drop an open tip when the locale flips so we don't keep an English
  // (or Chinese) label after the chips have already relabeled.
  const [prevLocale, setPrevLocale] = useState(locale)
  if (locale !== prevLocale) {
    setPrevLocale(locale)
    setTooltip(null)
  }
  // Same on a projection switch — the pin anchor jumps to a new position.
  const [prevView, setPrevView] = useState(view)
  if (view !== prevView) {
    setPrevView(view)
    setTooltip(null)
  }

  const pins = useMemo(() => {
    const max = Math.max(...localizedCountries.map((c) => c.users), 1)
    const out: PinData[] = []
    for (const c of localizedCountries) {
      const centroid = COUNTRY_CENTROIDS[c.code]
      if (!centroid) continue
      out.push({
        code: c.code,
        name: c.name,
        users: c.users,
        centroid,
        // Slightly larger than the old dotted-land pins so markers stay
        // readable against a continuous silhouette fill.
        radius: 0.65 + 0.7 * Math.sqrt(c.users / max),
      })
    }
    return out
  }, [localizedCountries])

  /** Flat-view pin positions (Robinson, precomputed params). */
  const flatPins = useMemo(() => {
    const out: ProjectedPin[] = []
    for (const p of pins) {
      // d3-geo expects [lng, lat].
      const xy = PIN_PROJECTION([p.centroid[1], p.centroid[0]])
      if (!xy || !Number.isFinite(xy[0]) || !Number.isFinite(xy[1])) continue
      out.push({ ...p, x: xy[0], y: xy[1] })
    }
    return out
  }, [pins])

  const [globeCenter, setGlobeCenter] = useState<GlobeCenter>(() =>
    initialGlobeCenter(localizedCountries, COUNTRY_CENTROIDS)
  )
  const [dragging, setDragging] = useState(false)
  const dragMovedRef = useRef(false)
  const animRafRef = useRef<number | null>(null)

  const cancelGlobeAnimation = useCallback(() => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current)
      animRafRef.current = null
    }
  }, [])

  useEffect(() => cancelGlobeAnimation, [cancelGlobeAnimation])

  // A spin shouldn't keep burning frames on a hidden globe.
  useEffect(() => {
    if (view !== "globe") cancelGlobeAnimation()
  }, [view, cancelGlobeAnimation])

  /** Ease the globe so `target` ends up facing the viewer. */
  const rotateGlobeTo = useCallback(
    (target: GlobeCenter) => {
      cancelGlobeAnimation()
      if (reduceMotion) {
        setGlobeCenter({ lon: wrapLon(target.lon), lat: clampLat(target.lat) })
        return
      }
      const from = globeCenter
      const startedAt = performance.now()
      const step = (now: number) => {
        const t = Math.min((now - startedAt) / GLOBE_ROTATE_MS, 1)
        setGlobeCenter(interpolateGlobeCenter(from, target, easeInOutCubic(t)))
        animRafRef.current = t < 1 ? requestAnimationFrame(step) : null
      }
      animRafRef.current = requestAnimationFrame(step)
    },
    [cancelGlobeAnimation, globeCenter, reduceMotion]
  )

  const selectCountry = useCallback(
    (name: string) => {
      const pin = pins.find((p) => p.name === name)
      if (!pin) {
        setTooltip(null)
        return
      }
      if (tooltip?.name === pin.name) {
        setTooltip(null)
        return
      }
      setTooltip(pin)
      if (view === "globe") {
        cancelGlobeAnimation()
        const [lat, lon] = pin.centroid
        // Rotate the country into view first — a tooltip for a pin on the
        // far side would otherwise have nowhere to anchor.
        if (!isFrontFacing(globeCenter, lon, lat)) {
          rotateGlobeTo({ lon, lat: clampLat(lat) })
        }
      }
    },
    [pins, tooltip, view, globeCenter, rotateGlobeTo, cancelGlobeAnimation]
  )

  // Tap-outside dismisses the mobile pin tooltip.
  useEffect(() => {
    if (!tooltip || canHover) return
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Element | null
      if (target?.closest?.("[data-country-map]")) return
      setTooltip(null)
    }
    window.addEventListener("pointerdown", onPointerDown)
    return () => window.removeEventListener("pointerdown", onPointerDown)
  }, [tooltip, canHover])

  /**
   * Globe data for the current centre. Land + graticule re-project on every
   * rotation frame (~3.5ms); rotation only happens in globe view, and keeping
   * this warm in flat view lets the cross-fade fade real content out.
   */
  const globeView = useMemo(() => {
    const projection = globeProjection(globeCenter)
    const paths = globePaths(globeCenter)
    const projected: ProjectedPin[] = []
    for (const p of pins) {
      const [lat, lon] = p.centroid
      if (!isFrontFacing(globeCenter, lon, lat)) continue
      const xy = projection([lon, lat])
      if (!xy || !Number.isFinite(xy[0]) || !Number.isFinite(xy[1])) continue
      projected.push({ ...p, x: roundCoord(xy[0]), y: roundCoord(xy[1]) })
    }
    return { paths, pins: projected }
  }, [globeCenter, pins])

  /**
   * Drag-to-rotate with release inertia. Window listeners (not pointer
   * capture): capturing the pointer would retarget the subsequent click to
   * the svg and break pin taps. Frames are rAF-throttled — one
   * re-projection per frame.
   */
  const onGlobePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    cancelGlobeAnimation()
    dragMovedRef.current = false
    const startX = e.clientX
    const startY = e.clientY
    const startCenter = globeCenter
    const radiusPx = (rect.width * GLOBE_RADIUS) / MAP_WIDTH
    const isTouch = e.pointerType !== "mouse"
    let moved = false
    let raf = 0
    let pending: { dx: number; dy: number } | null = null
    // Last ~120ms of pointer samples → release velocity for the inertia.
    const samples = [{ x: startX, y: startY, t: performance.now() }]

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      const dx = ev.clientX - startX
      const dy = ev.clientY - startY
      if (!moved) {
        // 触屏纵向滑动留给页面滚动（touch-pan-y）：横向为主才算旋转。
        const passed = isTouch
          ? Math.abs(dx) > DRAG_THRESHOLD_PX && Math.abs(dx) >= Math.abs(dy)
          : Math.hypot(dx, dy) > DRAG_THRESHOLD_PX
        if (!passed) return
        moved = true
        dragMovedRef.current = true
        setDragging(true)
        setTooltip(null)
      }
      const t = performance.now()
      samples.push({ x: ev.clientX, y: ev.clientY, t })
      while (samples.length > 2 && t - samples[0].t > 120) samples.shift()
      pending = { dx, dy }
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0
          if (pending) {
            setGlobeCenter(
              dragGlobeCenter(startCenter, pending.dx, pending.dy, radiusPx)
            )
          }
        })
      }
    }
    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", finish)
      window.removeEventListener("pointercancel", finish)
      if (raf) cancelAnimationFrame(raf)
      setDragging(false)

      if (!moved || reduceMotion || ev.type === "pointercancel") return
      const first = samples[0]
      const last = samples[samples.length - 1]
      const span = last.t - first.t
      // Paused before lifting (stale samples) = a placement, not a flick.
      if (span < 16 || performance.now() - last.t > 80) return
      const k = degreesPerPx(radiusPx)
      let velocity: GlobeVelocity = clampFlingVelocity({
        lon: (-(last.x - first.x) * k) / span,
        lat: ((last.y - first.y) * k) / span,
      })
      if (velocity.lon === 0 && velocity.lat === 0) return

      // Snap to the last pointer sample (a drag frame may have been pending)
      // so the spin continues from where the pointer visibly left off.
      let center = dragGlobeCenter(
        startCenter,
        last.x - startX,
        last.y - startY,
        radiusPx
      )
      setGlobeCenter(center)
      let lastT = performance.now()
      const step = (now: number) => {
        const dt = Math.min(Math.max(now - lastT, 0), 50) // tab-switch guard
        lastT = now
        const next = stepGlobeInertia(center, velocity, dt)
        center = next.center
        velocity = next.velocity
        setGlobeCenter(center)
        animRafRef.current =
          Math.hypot(velocity.lon, velocity.lat) > GLOBE_FLING_STOP_SPEED
            ? requestAnimationFrame(step)
            : null
      }
      animRafRef.current = requestAnimationFrame(step)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", finish)
    window.addEventListener("pointercancel", finish)
  }

  const tooltipPin = !tooltip
    ? null
    : view === "globe"
      ? (globeView.pins.find((p) => p.name === tooltip.name) ?? null)
      : (flatPins.find((p) => p.name === tooltip.name) ?? null)
  const tooltipPos = tooltipPin
    ? {
        xPct: (tooltipPin.x / MAP_WIDTH) * 100,
        yPct: (tooltipPin.y / MAP_HEIGHT) * 100,
      }
    : null

  /** One pin marker — identical hit pad / halo / core on both projections. */
  const pinNode = (pin: ProjectedPin) => {
    const active = tooltip?.name === pin.name
    return (
      <g
        key={pin.name}
        className="cursor-pointer"
        // Visual-only: the chip list below is the accessible control.
        // Do not put role/tabIndex here — the parent svg is
        // aria-hidden, and focusable nodes inside aria-hidden are
        // an a11y violation.
        onMouseEnter={
          canHover && !dragging ? () => setTooltip(pin) : undefined
        }
        onMouseLeave={canHover ? () => setTooltip(null) : undefined}
        onClick={
          !canHover
            ? () => {
                // 拖拽结束后紧跟的 click 不算点选（仅触屏有 pin click）。
                if (dragMovedRef.current) {
                  dragMovedRef.current = false
                  return
                }
                setTooltip((cur) => (cur?.name === pin.name ? null : pin))
              }
            : undefined
        }
      >
        {/* Invisible hit pad — visual pin stays small; touch needs
            a larger target in map coordinates. */}
        <circle
          cx={pin.x}
          cy={pin.y}
          r={Math.max(pin.radius + 0.7, PIN_HIT_MIN)}
          fill="transparent"
        />
        {/* Static halo — animating a circle inside this SVG forced the
            whole ~44KB land path to re-rasterise every frame, which
            is what bogged down low-end machines. chart-2: single-hue
            family shared with area/calendar. */}
        <circle
          cx={pin.x}
          cy={pin.y}
          r={pin.radius + 0.7}
          fill="var(--color-chart-2)"
          opacity={active ? 0.35 : 0.15}
        />
        <circle
          cx={pin.x}
          cy={pin.y}
          r={pin.radius}
          fill="var(--color-chart-2)"
        />
      </g>
    )
  }

  const tooltipFlag = tooltip ? (
    <CountryFlag code={tooltip.code} size="md" className="mt-0.5" />
  ) : null

  return (
    <div
      // Fill the card / dialog body so the list can take the leftover
      // height (compact chips sit on the floor, the dialog list scrolls).
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
      data-country-map
    >
      <div
        className={cn(
          "relative w-full min-w-0",
          legend === "scroll" ? "flex min-h-0 flex-1 items-center" : "shrink-0"
        )}
      >
        {/* Both projections stay mounted in the same viewBox and cross-fade
            (opacity + a touch of scale), so toggling eases instead of
            snapping. The hidden layer is pointer-events-none. */}
        <svg
          viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
          className={cn(
            "h-auto w-full text-muted-foreground/25 transition-[opacity,scale] duration-300 ease-out motion-reduce:transition-none",
            view === "flat"
              ? "opacity-100"
              : "pointer-events-none scale-[0.98] opacity-0"
          )}
          aria-hidden="true"
        >
          {/* Continuous Robinson land fill — preserves polar tips / jagged
              coasts that a hex-dot grid flattens. Generated offline. */}
          <path d={LAND_PATH} fill="currentColor" />
          {flatPins.map(pinNode)}
        </svg>

        <svg
          viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
          className={cn(
            "absolute inset-0 h-full w-full touch-pan-y text-muted-foreground/25 select-none transition-[opacity,scale] duration-300 ease-out motion-reduce:transition-none",
            dragging ? "cursor-grabbing" : "cursor-grab",
            view === "globe"
              ? "opacity-100"
              : "pointer-events-none scale-[0.98] opacity-0"
          )}
          aria-hidden="true"
          onPointerDown={onGlobePointerDown}
        >
          <defs>
            {/* Sphere shading via stop-opacity on currentColor (already 25%):
                near-transparent centre, denser rim — reads as a ball without
                a second palette token. */}
            <radialGradient id={oceanGradientId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="currentColor" stopOpacity={0.06} />
              <stop
                offset="72%"
                stopColor="currentColor"
                stopOpacity={0.18}
              />
              <stop
                offset="100%"
                stopColor="currentColor"
                stopOpacity={0.5}
              />
            </radialGradient>
          </defs>
          <circle
            cx={GLOBE_CENTER[0]}
            cy={GLOBE_CENTER[1]}
            r={GLOBE_RADIUS}
            fill={`url(#${oceanGradientId})`}
            stroke="currentColor"
            strokeOpacity={0.55}
            strokeWidth={0.4}
          />
          <path
            d={globeView.paths.graticule}
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.35}
            strokeWidth={0.25}
          />
          <path d={globeView.paths.land} fill="currentColor" />
          {globeView.pins.map(pinNode)}
        </svg>

        {/* Edge-aware placement: high-latitude pins flip the tooltip below
            the pin and near-edge pins switch anchoring, because the Card's
            overflow-hidden would otherwise clip it. */}
        {tooltip && tooltipPos && (
          <div
            className="pointer-events-none absolute z-10 flex items-start gap-2 whitespace-nowrap rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-lg"
            style={{
              left: `${tooltipPos.xPct}%`,
              top: `${tooltipPos.yPct}%`,
              transform: `${
                tooltipPos.xPct < 20
                  ? "translateX(0)"
                  : tooltipPos.xPct > 80
                    ? "translateX(-100%)"
                    : "translateX(-50%)"
              } ${
                tooltipPos.yPct < 18
                  ? "translateY(10px)"
                  : "translateY(calc(-100% - 10px))"
              }`,
            }}
          >
            {tooltipFlag}
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{tooltip.name}</span>
              <span className="tabular-nums text-muted-foreground">
                {usersLabel}: {tooltip.users.toLocaleString()}
              </span>
            </div>
          </div>
        )}
      </div>

      {legend === "scroll" ? (
        /* Compact card: one row with horizontal scroll when chips overflow. */
        <ul className="flex min-w-0 shrink-0 touch-pan-x gap-1.5 overflow-x-auto overscroll-x-contain pb-1 [-webkit-overflow-scrolling:touch] [scrollbar-width:thin]">
          {localizedCountries.map((c, i) => {
            const selected = tooltip?.name === c.name
            return (
              <li key={`${c.code}-${i}`} className="shrink-0">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => selectCountry(c.name)}
                  className={cn(
                    "flex max-w-[min(100vw-3rem,18rem)] items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs transition-colors",
                    selected
                      ? "border-chart-2/50 bg-chart-2/15"
                      : "border-border/60 bg-muted/40 hover:bg-muted"
                  )}
                >
                  <CountryFlag code={c.code} size="sm" />
                  <TruncateTooltip
                    nativeTitle
                    className="max-w-[7rem] font-medium sm:max-w-[9rem]"
                  >
                    {c.name}
                  </TruncateTooltip>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    ({c.users.toLocaleString()})
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <ul className="grid min-h-16 flex-1 grid-cols-1 content-start gap-2 overflow-y-auto overscroll-contain [scrollbar-width:thin] sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {localizedCountries.map((c, i) => {
            const selected = tooltip?.name === c.name
            const pct = Math.round((c.users / totalUsers) * 1000) / 10
            return (
              <li key={`${c.code}-${i}`}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => selectCountry(c.name)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                    selected
                      ? "border-chart-2/50 bg-chart-2/15"
                      : "border-border/60 bg-muted/30 hover:bg-muted/60"
                  )}
                >
                  <CountryFlag code={c.code} size="lg" />
                  <span className="min-w-0 flex-1">
                    <TruncateTooltip
                      nativeTitle
                      className="block text-sm font-medium"
                    >
                      {c.name}
                    </TruncateTooltip>
                    <span className="mt-0.5 flex items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
                      <span>
                        {usersLabel} {c.users.toLocaleString()}
                      </span>
                      <span aria-hidden>·</span>
                      <span>{pct}%</span>
                    </span>
                    <span
                      className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted"
                      aria-hidden
                    >
                      <span
                        className="block h-full rounded-full bg-chart-2"
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/**
 * Countries breakdown card with optional fullscreen dialog — compact chips
 * stay in the panel; expand shows the same map plus a full wrap grid.
 * The flat/globe switch lives here so card and dialog always agree.
 */
export function CountriesPanel({
  title,
  countries,
  usersLabel,
}: {
  title: string
  countries: CountryDatum[]
  usersLabel: string
}) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<MapView>("flat")
  const empty = countries.length === 0

  return (
    <>
      <Card className="flex min-w-0 flex-col py-4">
        {/* gap-0: the empty second grid row would otherwise add a 4px gap. */}
        <CardHeader className="gap-0 px-4">
          {/* min-h-7: match the 28px toggle so the title centres on it. */}
          <CardTitle className="flex min-h-7 items-center text-sm font-medium">
            {title}
          </CardTitle>
          {!empty && (
            <CardAction className="flex items-center gap-1">
              <MapViewToggle view={view} onViewChange={setView} />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("admin.analyticsExpandCountries")}
                onClick={() => setOpen(true)}
                className="text-muted-foreground hover:text-foreground"
              >
                <Maximize2 />
              </Button>
            </CardAction>
          )}
        </CardHeader>
        {/* Card py-4 already provides the 16px floor — no extra pb-4, so
            side/bottom insets stay equal (px-4). */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col px-4 md:min-h-40">
          {empty ? (
            <AdminBlockEmpty className="min-h-0 flex-1" />
          ) : (
            <CountryMapView
              countries={countries}
              usersLabel={usersLabel}
              legend="scroll"
              view={view}
            />
          )}
        </div>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="flex max-h-[calc(100dvh-2rem)] w-full flex-col gap-0 overflow-hidden p-0"
          // Width follows the viewport but is height-budgeted: the
          // full-width map (height = width / ratio) must still leave the
          // list a few rows inside the viewport.
          style={{
            maxWidth: `min(96rem, 100%, calc((100dvh - min(21rem, 60dvh)) * ${MAP_ASPECT} + 2rem))`,
          }}
        >
          {/* pt-2 + 28px row + pr-10 parks the toggle on the close button's
              line: close is absolute top-2 right-2, same 28px tall. */}
          <DialogHeader className="shrink-0 gap-1 border-b px-4 pt-2 pb-3 pr-10 text-left">
            <div className="flex items-center justify-between gap-3">
              <DialogTitle>{title}</DialogTitle>
              <MapViewToggle view={view} onViewChange={setView} />
            </div>
            <DialogDescription>
              {t("admin.analyticsExpandCountriesDesc")}
            </DialogDescription>
          </DialogHeader>
          {/* Body scrolls only as a fallback: on extremely short viewports
              the pinned map leaves the list no room. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-4">
            <CountryMapView
              countries={countries}
              usersLabel={usersLabel}
              legend="grid"
              view={view}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

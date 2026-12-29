import {
  geoDistance,
  geoGraticule,
  geoOrthographic,
  geoPath,
  type GeoPermissibleObjects,
} from "d3-geo"
import { WORLD_LAND_MAP } from "@/lib/world-land-map"
import { WORLD_LAND_GLOBE } from "@/lib/world-land-globe"

/** Same viewBox as the flat map so switching modes never shifts layout. */
const CENTER_X = WORLD_LAND_MAP.width / 2
const CENTER_Y = WORLD_LAND_MAP.height / 2
/** 半径 = 高/2 减 2.5 留白（与平面图 1.8–2.2 的边距同级）。 */
export const GLOBE_RADIUS = WORLD_LAND_MAP.height / 2 - 2.5
export const GLOBE_CENTER: readonly [number, number] = [CENTER_X, CENTER_Y]

/** 中心纬度上限：继续翻越极点后视角会翻转、经度拖拽方向失去意义。 */
export const MAX_CENTER_LAT = 80

export interface GlobeCenter {
  /** 正对镜头的经度（度）。 */
  lon: number
  /** 正对镜头的纬度（度）。 */
  lat: number
}

export const DEFAULT_GLOBE_CENTER: GlobeCenter = { lon: 0, lat: 20 }

export function clampLat(lat: number): number {
  return Math.max(-MAX_CENTER_LAT, Math.min(MAX_CENTER_LAT, lat))
}

/** 绕回 [-180, 180)。 */
export function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180
}

/** Dragging half the globe's radius rotates 90° — the surface tracks the
 *  pointer 1:1 at the disk centre (1 px ≈ 1/radius radians). */
export function degreesPerPx(radiusPx: number): number {
  return 180 / Math.PI / Math.max(radiusPx, 1)
}

/**
 * Dragging right moves the surface right (centre longitude decreases);
 * dragging down brings the northern hemisphere forward (centre latitude
 * increases).
 */
export function dragGlobeCenter(
  center: GlobeCenter,
  dxPx: number,
  dyPx: number,
  radiusPx: number
): GlobeCenter {
  const k = degreesPerPx(radiusPx)
  return {
    lon: wrapLon(center.lon - dxPx * k),
    lat: clampLat(center.lat + dyPx * k),
  }
}

/** Release spin rate — degrees per millisecond applied to the centre. */
export interface GlobeVelocity {
  lon: number
  lat: number
}

/** Inertia time constant: speed decays to 5% in ~3τ (750ms). */
export const GLOBE_FLING_TAU_MS = 250
/** Releases slower than this (4°/s) just stop. */
export const GLOBE_FLING_STOP_SPEED = 0.004
/** Cap (600°/s) so a wild flick can't spin the globe forever. */
export const GLOBE_FLING_MAX_SPEED = 0.6

/** Clamp a release velocity; sub-threshold or non-finite flings become zero. */
export function clampFlingVelocity(v: GlobeVelocity): GlobeVelocity {
  const speed = Math.hypot(v.lon, v.lat)
  if (!Number.isFinite(speed) || speed < GLOBE_FLING_STOP_SPEED) {
    return { lon: 0, lat: 0 }
  }
  const k = Math.min(1, GLOBE_FLING_MAX_SPEED / speed)
  return { lon: v.lon * k, lat: v.lat * k }
}

/**
 * One inertia frame: the exact integral of exponential decay over dtMs
 * (v·τ·(1−e^(−dt/τ))), then the velocity decays. Hitting the latitude clamp
 * kills the lat component so the spin doesn't linger at the pole.
 */
export function stepGlobeInertia(
  center: GlobeCenter,
  velocity: GlobeVelocity,
  dtMs: number
): { center: GlobeCenter; velocity: GlobeVelocity } {
  const decay = Math.exp(-dtMs / GLOBE_FLING_TAU_MS)
  const travel = GLOBE_FLING_TAU_MS * (1 - decay)
  const lon = wrapLon(center.lon + velocity.lon * travel)
  const rawLat = center.lat + velocity.lat * travel
  const lat = clampLat(rawLat)
  return {
    center: { lon, lat },
    velocity: {
      lon: velocity.lon * decay,
      lat: lat === rawLat ? velocity.lat * decay : 0,
    },
  }
}

/**
 * Orthographic projection centred on `center`. d3's rotate is inverse to the
 * centre: rotate([-lon, -lat]) brings (lon, lat) to the middle of the disk.
 */
export function globeProjection(center: GlobeCenter) {
  return geoOrthographic()
    .scale(GLOBE_RADIUS)
    .translate([GLOBE_CENTER[0], GLOBE_CENTER[1]])
    .rotate([-center.lon, -center.lat])
    .clipAngle(90)
}

/** Front hemisphere check with a margin so pins never hug the limb. */
export function isFrontFacing(
  center: GlobeCenter,
  lon: number,
  lat: number,
  marginDeg = 5
): boolean {
  return (
    geoDistance([lon, lat], [center.lon, center.lat]) <
    ((90 - marginDeg) * Math.PI) / 180
  )
}

/** Shortest longitude delta in [-180, 180): cross the antimeridian the short way. */
export function shortestLonDelta(from: number, to: number): number {
  return wrapLon(to - from)
}

/** Rotation animation frame: longitude follows the short arc, latitude clamps. */
export function interpolateGlobeCenter(
  from: GlobeCenter,
  to: GlobeCenter,
  t: number
): GlobeCenter {
  const targetLat = clampLat(to.lat)
  return {
    lon: wrapLon(from.lon + shortestLonDelta(from.lon, to.lon) * t),
    lat: from.lat + (targetLat - from.lat) * t,
  }
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

/** Open on the busiest country's centroid, else a neutral (0, 20) view. */
export function initialGlobeCenter(
  countries: readonly { code: string }[],
  centroids: Record<string, readonly [number, number]>
): GlobeCenter {
  for (const c of countries) {
    const centroid = centroids[c.code]
    if (!centroid) continue
    return { lon: wrapLon(centroid[1]), lat: clampLat(centroid[0]) }
  }
  return { ...DEFAULT_GLOBE_CENTER }
}

const GLOBE_LAND: GeoPermissibleObjects = {
  type: "MultiPolygon",
  coordinates: WORLD_LAND_GLOBE,
}

/** 30° graticule: 0.35ms per frame; the 10° default is 3× the cost and too busy. */
const GLOBE_GRATICULE = geoGraticule().step([30, 30])()

/**
 * Land + graticule SVG paths for one rotation. ~3.5ms per call — callers
 * must throttle rotation updates to one rAF per frame.
 */
export function globePaths(center: GlobeCenter): {
  land: string
  graticule: string
} {
  const path = geoPath(globeProjection(center)).digits(1)
  return {
    land: path(GLOBE_LAND) ?? "",
    graticule: path(GLOBE_GRATICULE) ?? "",
  }
}

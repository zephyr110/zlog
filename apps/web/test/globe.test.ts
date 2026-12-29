import { describe, expect, it } from "vitest"
import {
  clampFlingVelocity,
  clampLat,
  degreesPerPx,
  dragGlobeCenter,
  easeInOutCubic,
  GLOBE_CENTER,
  GLOBE_FLING_MAX_SPEED,
  GLOBE_FLING_STOP_SPEED,
  GLOBE_FLING_TAU_MS,
  GLOBE_RADIUS,
  globePaths,
  globeProjection,
  initialGlobeCenter,
  interpolateGlobeCenter,
  isFrontFacing,
  MAX_CENTER_LAT,
  shortestLonDelta,
  stepGlobeInertia,
  wrapLon,
} from "@/lib/globe"

describe("wrapLon", () => {
  it("wraps into [-180, 180)", () => {
    expect(wrapLon(370)).toBe(10)
    expect(wrapLon(-190)).toBe(170)
    expect(wrapLon(180)).toBe(-180)
    expect(wrapLon(-180)).toBe(-180)
  })
})

describe("clampLat", () => {
  it("clamps to the pole-safety band", () => {
    expect(clampLat(89)).toBe(MAX_CENTER_LAT)
    expect(clampLat(-89)).toBe(-MAX_CENTER_LAT)
    expect(clampLat(12.5)).toBe(12.5)
  })
})

describe("dragGlobeCenter", () => {
  // radiusPx = 40 → degPerPx = 180/π/40; dragging 40px is a quarter turn.
  it("dragging right moves the centre west (lon decreases)", () => {
    const next = dragGlobeCenter({ lon: 0, lat: 0 }, 40, 0, 40)
    expect(next.lon).toBeCloseTo(-57.2958, 3)
    expect(next.lat).toBe(0)
  })

  it("dragging down brings the northern hemisphere forward (lat increases)", () => {
    const next = dragGlobeCenter({ lon: 0, lat: 0 }, 0, 40, 40)
    expect(next.lat).toBeCloseTo(57.2958, 3)
  })

  it("wraps longitude and clamps latitude", () => {
    const next = dragGlobeCenter({ lon: 170, lat: 70 }, 40, 40, 40)
    expect(next.lon).toBeGreaterThanOrEqual(-180)
    expect(next.lon).toBeLessThan(180)
    expect(next.lat).toBe(MAX_CENTER_LAT)
  })

  it("guards against a zero radius", () => {
    const next = dragGlobeCenter({ lon: 0, lat: 0 }, 1, 0, 0)
    expect(Number.isFinite(next.lon)).toBe(true)
  })
})

describe("degreesPerPx", () => {
  it("matches dragGlobeCenter's quarter turn at radius 40", () => {
    expect(degreesPerPx(40) * 40).toBeCloseTo(180 / Math.PI, 5)
    expect(degreesPerPx(0)).toBe(degreesPerPx(1))
  })
})

describe("clampFlingVelocity", () => {
  it("drops sub-threshold and non-finite flings", () => {
    expect(clampFlingVelocity({ lon: 0.001, lat: 0 })).toEqual({
      lon: 0,
      lat: 0,
    })
    expect(clampFlingVelocity({ lon: NaN, lat: 0 })).toEqual({ lon: 0, lat: 0 })
  })

  it("caps the speed but keeps the direction", () => {
    const v = clampFlingVelocity({ lon: 3, lat: 4 })
    expect(Math.hypot(v.lon, v.lat)).toBeCloseTo(GLOBE_FLING_MAX_SPEED, 6)
    expect(v.lon / v.lat).toBeCloseTo(3 / 4, 6)
  })
})

describe("stepGlobeInertia", () => {
  it("moves along the velocity and decays it", () => {
    const r = stepGlobeInertia(
      { lon: 0, lat: 0 },
      { lon: 0.2, lat: 0 },
      16
    )
    expect(r.center.lon).toBeGreaterThan(0)
    expect(Math.hypot(r.velocity.lon, r.velocity.lat)).toBeLessThan(0.2)
  })

  it("total travel approaches v0·τ and the speed dies out", () => {
    let center = { lon: 0, lat: 0 }
    let v = { lon: 0.1, lat: 0 }
    for (let i = 0; i < 600; i++) {
      const r = stepGlobeInertia(center, v, 16)
      center = r.center
      v = r.velocity
    }
    expect(center.lon).toBeCloseTo(0.1 * GLOBE_FLING_TAU_MS, 1)
    expect(Math.hypot(v.lon, v.lat)).toBeLessThan(GLOBE_FLING_STOP_SPEED)
  })

  it("kills the latitude velocity at the clamp", () => {
    const r = stepGlobeInertia(
      { lon: 0, lat: MAX_CENTER_LAT },
      { lon: 0, lat: 0.2 },
      16
    )
    expect(r.center.lat).toBe(MAX_CENTER_LAT)
    expect(r.velocity.lat).toBe(0)
  })

  it("wraps longitude across the antimeridian", () => {
    const r = stepGlobeInertia({ lon: 179.5, lat: 0 }, { lon: 0.1, lat: 0 }, 30)
    expect(r.center.lon).toBeLessThan(-170)
  })
})

describe("shortestLonDelta / interpolateGlobeCenter", () => {
  it("crosses the antimeridian the short way", () => {
    expect(shortestLonDelta(170, -170)).toBeCloseTo(20)
    expect(shortestLonDelta(-170, 170)).toBeCloseTo(-20)
    expect(shortestLonDelta(0, 90)).toBe(90)
  })

  it("interpolates across the seam without the long way round", () => {
    const mid = interpolateGlobeCenter(
      { lon: 170, lat: 0 },
      { lon: -170, lat: 20 },
      0.5
    )
    expect(Math.abs(mid.lon)).toBeGreaterThan(175)
    expect(mid.lat).toBe(10)
  })

  it("reaches the clamped target at t=1", () => {
    const end = interpolateGlobeCenter(
      { lon: 10, lat: 0 },
      { lon: -20, lat: 89 },
      1
    )
    expect(end.lon).toBe(-20)
    expect(end.lat).toBe(MAX_CENTER_LAT)
  })
})

describe("easeInOutCubic", () => {
  it("pins the endpoints and the midpoint", () => {
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(0.5)).toBe(0.5)
    expect(easeInOutCubic(1)).toBe(1)
  })
})

describe("isFrontFacing", () => {
  const center = { lon: 0, lat: 0 }
  it("accepts the centre and rejects the antipode", () => {
    expect(isFrontFacing(center, 0, 0)).toBe(true)
    expect(isFrontFacing(center, 180, 0)).toBe(false)
  })

  it("leaves a margin at the limb", () => {
    expect(isFrontFacing(center, 80, 0)).toBe(true)
    expect(isFrontFacing(center, 88, 0)).toBe(false)
  })
})

describe("initialGlobeCenter", () => {
  const centroids = { US: [39.5, -98.5] as const }
  it("centres on the first country that has a centroid", () => {
    expect(
      initialGlobeCenter([{ code: "(not set)" }, { code: "US" }], centroids)
    ).toEqual({ lon: -98.5, lat: 39.5 })
  })

  it("falls back to the neutral view when nothing matches", () => {
    expect(initialGlobeCenter([{ code: "XX" }], centroids)).toEqual({
      lon: 0,
      lat: 20,
    })
  })
})

describe("globeProjection / globePaths", () => {
  it("puts the centre point at the disk centre", () => {
    const p = globeProjection({ lon: 20, lat: 10 })([20, 10])
    expect(p).not.toBeNull()
    expect(p![0]).toBeCloseTo(GLOBE_CENTER[0], 5)
    expect(p![1]).toBeCloseTo(GLOBE_CENTER[1], 5)
  })

  it("produces non-empty land and graticule paths that move with rotation", () => {
    const a = globePaths({ lon: 0, lat: 20 })
    const b = globePaths({ lon: 60, lat: 20 })
    expect(a.land.startsWith("M")).toBe(true)
    expect(a.graticule.length).toBeGreaterThan(0)
    expect(a.land).not.toBe(b.land)
    expect(GLOBE_RADIUS).toBeGreaterThan(0)
  })
})

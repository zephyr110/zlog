import { describe, expect, it } from "vitest"
import {
  gaRetainedFromDay,
  isCustomLiveWindow,
  monthSnapRange,
  presetWindowDays,
  vercelRetainedFromDay,
} from "@/lib/analytics-shared"

const FALLBACK = { start: "2026-11-09", end: "2026-12-08" }

describe("vercelRetainedFromDay", () => {
  it("30 天含当天 → 首日为今天减 29 天", () => {
    expect(vercelRetainedFromDay("2026-12-08")).toBe("2026-11-09")
  })
})

describe("gaRetainedFromDay", () => {
  it("14 个月保留期 → 当月减 14 个月的月初", () => {
    expect(gaRetainedFromDay("2026-12-08")).toBe("2025-10-01")
  })
})

describe("isCustomLiveWindow", () => {
  it("Vercel 保留期首日可选，前一天不行", () => {
    expect(
      isCustomLiveWindow(
        "vercel",
        { start: "2026-11-09", end: "2026-11-20" },
        "2026-12-08"
      )
    ).toBe(true)
    expect(
      isCustomLiveWindow(
        "vercel",
        { start: "2026-11-08", end: "2026-11-20" },
        "2026-12-08"
      )
    ).toBe(false)
  })

  it("GA 保留期首日可选，前一天不行", () => {
    expect(
      isCustomLiveWindow(
        "ga",
        { start: "2025-10-01", end: "2025-10-31" },
        "2026-12-08"
      )
    ).toBe(true)
    expect(
      isCustomLiveWindow(
        "ga",
        { start: "2025-09-30", end: "2025-10-31" },
        "2026-12-08"
      )
    ).toBe(false)
  })

  it("起止倒置不视为实时窗口", () => {
    expect(
      isCustomLiveWindow(
        "vercel",
        { start: "2026-12-01", end: "2026-11-01" },
        "2026-12-08"
      )
    ).toBe(false)
  })
})

describe("presetWindowDays", () => {
  it("7d = 今天再往前 7 天（与 Vercel 导出、GA 7daysAgo 一致）", () => {
    expect(presetWindowDays("7d", "2026-12-08")).toEqual({
      start: "2026-12-01",
      end: "2026-12-08",
    })
  })

  it("30d = 今天再往前 30 天", () => {
    expect(presetWindowDays("30d", "2026-12-08")).toEqual({
      start: "2026-11-08",
      end: "2026-12-08",
    })
  })

  it("today 只含当天", () => {
    expect(presetWindowDays("today", "2026-12-08")).toEqual({
      start: "2026-12-08",
      end: "2026-12-08",
    })
  })
})

describe("monthSnapRange", () => {
  const archived = ["2026-08", "2026-09", "2026-11"]

  it("custom 结束月已完整归档 → 终点吸附到月末", () => {
    const { effective } = monthSnapRange(
      "custom",
      { start: "2026-09-05", end: "2026-09-10" },
      archived,
      FALLBACK,
      [],
      "2026-12-08"
    )
    expect(effective).toEqual({ start: "2026-09-01", end: "2026-09-30" })
  })

  it("custom 结束月在当月 → 保留请求终点", () => {
    const { effective } = monthSnapRange(
      "custom",
      { start: "2026-12-01", end: "2026-12-05" },
      archived,
      FALLBACK,
      [],
      "2026-12-08"
    )
    expect(effective).toEqual({ start: "2026-12-01", end: "2026-12-05" })
  })

  it("all 以注入的 today 为终点", () => {
    const { effective } = monthSnapRange(
      "all",
      null,
      archived,
      FALLBACK,
      [],
      "2026-12-08"
    )
    expect(effective).toEqual({ start: "2026-08-01", end: "2026-12-08" })
  })
})

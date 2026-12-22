import { describe, expect, it } from "vitest"
import { isDatabaseUnavailable } from "../scripts/db-availability.mjs"

function failure(message: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(message), extra)
}

describe("isDatabaseUnavailable", () => {
  it("网络类错误码视为不可用", () => {
    for (const code of ["ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNRESET"]) {
      expect(isDatabaseUnavailable(failure("connect failed", { code }))).toBe(true)
    }
  })

  it("识别嵌套在 cause 里的连接错误", () => {
    const cause = failure("connect ECONNREFUSED 10.0.0.1:5432", { code: "ECONNREFUSED" })
    expect(isDatabaseUnavailable(failure("failed to connect", { cause }))).toBe(true)
  })

  it("识别 AggregateError.errors 里的子错误（autoSelectFamily）", () => {
    const child = failure("connect ETIMEDOUT 10.0.0.1:5432", { code: "ETIMEDOUT" })
    const agg = Object.assign(new Error(""), { name: "AggregateError", errors: [child] })
    expect(isDatabaseUnavailable(agg)).toBe(true)
  })

  it("连接超时/被断开的消息视为不可用", () => {
    expect(isDatabaseUnavailable(failure("timeout exceeded when trying to connect"))).toBe(true)
    expect(isDatabaseUnavailable(failure("Connection terminated unexpectedly"))).toBe(true)
    expect(isDatabaseUnavailable(failure("getaddrinfo ENOTFOUND db.example.com"))).toBe(true)
  })

  it("探测超时视为不可用", () => {
    expect(
      isDatabaseUnavailable(failure("probe timed out after 10000ms", { code: "PROBE_TIMEOUT" }))
    ).toBe(true)
  })

  it("PG 瞬态 SQLSTATE 视为不可用——可重试/降级", () => {
    expect(isDatabaseUnavailable(failure("the database system is starting up", { code: "57P03" }))).toBe(true)
    expect(isDatabaseUnavailable(failure("too many clients already", { code: "53300" }))).toBe(true)
    expect(isDatabaseUnavailable(failure("connection failure", { code: "08006" }))).toBe(true)
  })

  it("PG 鉴权/配置类 SQLSTATE 不算不可用——必须让构建失败", () => {
    expect(isDatabaseUnavailable(failure('password authentication failed', { code: "28P01" }))).toBe(false)
    expect(isDatabaseUnavailable(failure('database "x" does not exist', { code: "3D000" }))).toBe(false)
    expect(isDatabaseUnavailable(failure("permission denied", { code: "42501" }))).toBe(false)
  })
})

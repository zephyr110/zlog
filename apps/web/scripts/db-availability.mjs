/**
 * 构建期读库失败是否属于「远端暂不可用」。
 *
 * 网络抖动/超时/连接被拒可以让本次构建降级为动态渲染；鉴权、URL、库不存在
 * 等配置错误必须让构建失败——降级只会把问题藏到运行时。
 */
const UNAVAILABLE_CODES = new Set([
  "PROBE_TIMEOUT",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "ECONNABORTED",
])

// PG SQLSTATE：鉴权失败/库不存在/无权限/SQL 语法或表缺失——重试也不会好
const CONFIG_CODES = new Set([
  "28P01", // invalid_password
  "28000", // invalid_authorization_specification
  "3D000", // invalid_catalog_name
  "42501", // insufficient_privilege
  "42601", // syntax_error
  "42P01", // undefined_table
])

// 瞬态 SQLSTATE 前缀：08 连接异常、53 资源不足（53300 连接已满）、
// 57 运维中断（57P03 数据库启动中）——重试/降级构建可以恢复
const TRANSIENT_CODE_PREFIXES = ["08", "53", "57"]

export function isDatabaseUnavailable(error) {
  // pg 的连接错误常挂在 cause（或 AggregateError.errors）上
  const chain = []
  const seen = new Set()
  for (let current = error; current && !seen.has(current); current = current.cause) {
    seen.add(current)
    chain.push(current)
  }
  for (const err of [...chain]) {
    if (Array.isArray(err?.errors)) {
      for (const child of err.errors) {
        if (child && !seen.has(child)) {
          seen.add(child)
          chain.push(child)
        }
      }
    }
  }

  const codeOf = (err) => (typeof err?.code === "string" ? err.code : "")
  if (chain.some((err) => CONFIG_CODES.has(codeOf(err)))) return false

  return chain.some((err) => {
    const code = codeOf(err)
    if (UNAVAILABLE_CODES.has(code)) return true
    if (TRANSIENT_CODE_PREFIXES.some((prefix) => code.startsWith(prefix))) return true

    const message = String(err?.message ?? "")
    return (
      /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(message) ||
      /connection timeout|timeout exceeded when trying to connect|connection terminated/i.test(message) ||
      /timed? ?out/i.test(message)
    )
  })
}

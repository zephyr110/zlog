// 读取响应体时限制字节数：异常 feed 或代理返回超大响应不该把函数内存打爆。

export class ResponseTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`响应超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限`)
    this.name = "ResponseTooLargeError"
  }
}

export async function readTextCapped(
  res: Response,
  maxBytes: number
): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? "")
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {})
    throw new ResponseTooLargeError(maxBytes)
  }
  const reader = res.body?.getReader()
  if (!reader) {
    const text = await res.text()
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new ResponseTooLargeError(maxBytes)
    }
    return text
  }
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new ResponseTooLargeError(maxBytes)
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

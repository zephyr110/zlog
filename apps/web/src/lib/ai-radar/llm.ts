import type { AiLlmProvider } from "@zlog/database"
import { readTextCapped } from "./http"

export interface LlmConfig {
  provider: AiLlmProvider
  apiKey: string
  model: string
  baseUrl: string
}

export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-4-5-20251001"
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
// 与路由 maxDuration=60 配套：抓源最慢 20s + LLM 25s 仍留 15s 给 DB 写入
export const LLM_TIMEOUT_MS = 25_000

const LLM_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const ERROR_BODY_MAX_BYTES = 64 * 1024

export class LlmError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "LlmError"
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 错误信息里若回显了 Key（某些代理会把请求头打进报错），一律抹掉。 */
export function redactSecret(text: string, secret: string): string {
  if (!secret) return text
  return text.split(secret).join("[redacted]")
}

function isAbortError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name
  return name === "TimeoutError" || name === "AbortError"
}

function resolveModel(config: LlmConfig): string {
  const model = config.model.trim()
  if (model) return model
  return config.provider === "anthropic"
    ? DEFAULT_ANTHROPIC_MODEL
    : DEFAULT_OPENAI_MODEL
}

function anthropicUrl(baseUrl: string): string {
  const base = (baseUrl.trim() || "https://api.anthropic.com").replace(/\/+$/, "")
  return /\/v1$/.test(base) ? `${base}/messages` : `${base}/v1/messages`
}

function openaiUrl(baseUrl: string): string {
  const base = (baseUrl.trim() || "https://api.openai.com/v1").replace(/\/+$/, "")
  return /\/v\d+[^/]*$/.test(base)
    ? `${base}/chat/completions`
    : `${base}/v1/chat/completions`
}

function extractAnthropicText(data: unknown): string {
  const content = (data as { content?: unknown } | null)?.content
  if (!Array.isArray(content)) return ""
  const parts: string[] = []
  for (const block of content) {
    if (
      block &&
      typeof block === "object" &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
    ) {
      parts.push((block as { text: string }).text)
    }
  }
  return parts.join("\n")
}

function extractOpenAiText(data: unknown): string {
  const choices = (data as { choices?: unknown } | null)?.choices
  const first = Array.isArray(choices) ? choices[0] : undefined
  const content = (
    first as { message?: { content?: unknown } } | undefined
  )?.message?.content
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part
        if (part && typeof part === "object") {
          const text = (part as { text?: unknown }).text
          if (typeof text === "string") return text
        }
        return ""
      })
      .join("")
  }
  return ""
}

function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false }
  }
}

/** 从混杂文本里摘出所有括号配平的 {...} 候选（字符串内的括号不计），内层先于外层。 */
function balancedJsonObjects(text: string): string[] {
  const objects: string[] = []
  const starts: number[] = []
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === "\\") escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === "{") starts.push(i)
    else if (ch === "}" && starts.length > 0) {
      const start = starts.pop() as number
      objects.push(text.slice(start, i + 1))
    }
  }
  return objects
}

/** 允许模型偶尔包一层 ```json 代码块或前后带客套话。 */
export function parseLlmJson(text: string): unknown {
  const content = text.trim()
  const direct = tryParseJson(content)
  if (direct.ok) return direct.value
  for (const match of content.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const inner = tryParseJson(match[1].trim())
    if (inner.ok) return inner.value
  }
  for (const objectText of balancedJsonObjects(content)) {
    const parsed = tryParseJson(objectText)
    if (parsed.ok) return parsed.value
  }
  throw new LlmError("模型返回的不是有效 JSON")
}

function errorSnippet(text: string, apiKey: string): string {
  return redactSecret(text.replace(/\s+/g, " ").trim(), apiKey).slice(0, 240)
}

/**
 * 调一次聊天接口并解析出 JSON。支持 Anthropic Messages 与 OpenAI 兼容
 * Chat Completions；错误信息永不包含 API Key。
 */
export async function callLlmJson(params: {
  config: LlmConfig
  system: string
  user: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): Promise<{ data: unknown; model: string; provider: AiLlmProvider }> {
  const { config, system, user } = params
  const fetchImpl = params.fetchImpl ?? fetch
  const model = resolveModel(config)
  const isAnthropic = config.provider === "anthropic"
  const url = isAnthropic ? anthropicUrl(config.baseUrl) : openaiUrl(config.baseUrl)

  const headers: Record<string, string> = { "content-type": "application/json" }
  if (isAnthropic) {
    headers["x-api-key"] = config.apiKey
    headers["anthropic-version"] = "2023-06-01"
  } else {
    headers.authorization = `Bearer ${config.apiKey}`
  }
  const baseBody: Record<string, unknown> = isAnthropic
    ? {
        model,
        max_tokens: 3000,
        system,
        messages: [{ role: "user", content: user }],
      }
    : {
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: 0.2,
        response_format: { type: "json_object" },
      }

  const send = async (body: Record<string, unknown>): Promise<Response> => {
    try {
      return await fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        // 不跟随重定向：跨域跳转时 fetch 会把自定义头（如 x-api-key）带过去
        redirect: "manual",
        signal: AbortSignal.timeout(params.timeoutMs ?? LLM_TIMEOUT_MS),
      })
    } catch (err) {
      if (isAbortError(err)) throw new LlmError("LLM 请求超时")
      throw new LlmError(
        `LLM 请求失败：${redactSecret(errorMessage(err), config.apiKey).slice(0, 160)}`
      )
    }
  }

  let res = await send(baseBody)
  if (!isAnthropic && res.status === 400) {
    const firstText = await readTextCapped(res, ERROR_BODY_MAX_BYTES).catch(() => "")
    if (/response_format|json_object/i.test(firstText)) {
      // 部分 OpenAI 兼容端点不认 response_format，去掉后重试一次
      const retryBody = { ...baseBody }
      delete retryBody.response_format
      res = await send(retryBody)
    } else {
      const snippet = errorSnippet(firstText, config.apiKey)
      throw new LlmError(`LLM 接口返回 400${snippet ? `：${snippet}` : ""}`)
    }
  }

  if (res.status >= 300 && res.status < 400) {
    throw new LlmError(`LLM 接口返回重定向（${res.status}），请直接填写最终地址`)
  }
  if (!res.ok) {
    const bodyText = await readTextCapped(res, ERROR_BODY_MAX_BYTES).catch(() => "")
    const snippet = errorSnippet(bodyText, config.apiKey)
    throw new LlmError(`LLM 接口返回 ${res.status}${snippet ? `：${snippet}` : ""}`)
  }

  let text: string
  try {
    text = await readTextCapped(res, LLM_MAX_RESPONSE_BYTES)
  } catch (err) {
    if (isAbortError(err)) throw new LlmError("LLM 响应读取超时")
    throw new LlmError(
      `LLM 响应读取失败：${redactSecret(errorMessage(err), config.apiKey).slice(0, 160)}`
    )
  }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new LlmError("LLM 接口返回的不是 JSON")
  }
  const output = isAnthropic ? extractAnthropicText(data) : extractOpenAiText(data)
  if (!output.trim()) throw new LlmError("LLM 未返回内容")
  return { data: parseLlmJson(output), model, provider: config.provider }
}

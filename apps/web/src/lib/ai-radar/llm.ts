import type { AiLlmProvider } from "@zlog/database"

export interface LlmConfig {
  provider: AiLlmProvider
  apiKey: string
  model: string
  baseUrl: string
}

export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-4-5-20251001"
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
export const LLM_TIMEOUT_MS = 30_000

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

/** 允许模型偶尔包一层 ```json 代码块或前后带客套话。 */
export function parseLlmJson(text: string): unknown {
  let content = text.trim()
  const fence = content.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence) content = fence[1].trim()
  try {
    return JSON.parse(content)
  } catch {
    // fall through to substring extraction
  }
  const start = content.indexOf("{")
  const end = content.lastIndexOf("}")
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(content.slice(start, end + 1))
    } catch {
      // fall through
    }
  }
  throw new LlmError("模型返回的不是有效 JSON")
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
  const body = isAnthropic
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

  let res: Response
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(params.timeoutMs ?? LLM_TIMEOUT_MS),
    })
  } catch (err) {
    const name = (err as { name?: string } | null)?.name
    if (name === "TimeoutError" || name === "AbortError") {
      throw new LlmError("LLM 请求超时")
    }
    throw new LlmError(
      `LLM 请求失败：${redactSecret(errorMessage(err), config.apiKey).slice(0, 160)}`
    )
  }

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "")
    const snippet = redactSecret(
      bodyText.replace(/\s+/g, " ").trim(),
      config.apiKey
    ).slice(0, 240)
    throw new LlmError(`LLM 接口返回 ${res.status}${snippet ? `：${snippet}` : ""}`)
  }

  let data: unknown
  try {
    data = await res.json()
  } catch {
    throw new LlmError("LLM 接口返回的不是 JSON")
  }
  const text = isAnthropic ? extractAnthropicText(data) : extractOpenAiText(data)
  if (!text.trim()) throw new LlmError("LLM 未返回内容")
  return { data: parseLlmJson(text), model, provider: config.provider }
}

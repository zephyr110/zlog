import {
  deleteAiRadarItemsOlderThan,
  getAiRadarConfig,
  getAiRadarDigestByDate,
  getSiteSettings,
  insertAiRadarItems,
  listAiRadarCandidateItems,
  listAiRadarDigests,
  recordAiRadarRun,
  replaceAiRadarDigest,
  type AiRadarRunStatus,
  type NewAiRadarItem,
} from "@zlog/database"
import { AI_RADAR_SOURCES, type AiRadarSource } from "./sources"
import { normalizeDedupeUrl, parseFeed } from "./parse-feed"
import { parseGithubTrending } from "./github-trending"
import {
  buildDigestPrompt,
  normalizeDigestResponse,
  selectDigestCandidates,
} from "./digest"
import { callLlmJson, errorMessage, redactSecret } from "./llm"
import { readTextCapped } from "./http"
import { shanghaiDateString } from "./dates"

export const INGEST_WINDOW_HOURS = 72
export const DIGEST_WINDOW_HOURS = 24
export const RETENTION_DAYS = 30
export const FETCH_TIMEOUT_MS = 12_000
/** 定时运行只刷新比这更早生成、同日摘要（给白天手动生成的版本留出当晚补全的机会）。 */
export const SCHEDULED_REFRESH_MIN_AGE_MS = 6 * 3_600_000

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
/** 允许的未来时钟偏差；再远视为 feed 日期写错，直接丢弃。 */
const FUTURE_SKEW_MS = 24 * HOUR_MS
const MAX_FEED_BYTES = 10 * 1024 * 1024

export interface RunAiRadarOptions {
  /** 后台手动触发：跳过「展示/隐藏」开关，并覆盖刷新当天摘要。 */
  force?: boolean
  now?: Date
  fetchImpl?: typeof fetch
  /** 测试用：只抓指定源。 */
  sources?: AiRadarSource[]
}

export interface RunAiRadarResult {
  status: AiRadarRunStatus
  message: string
  fetched: number
  inserted: number
  sourceErrors: string[]
  digestDate: string
  digestItemCount: number
  model: string
  llmUsed: boolean
  lastRunAt: string
}

export interface IngestSourcesResult {
  items: NewAiRadarItem[]
  sourceErrors: string[]
  succeededSources: number
}

async function fetchSourceItems(
  source: AiRadarSource,
  nowIso: string,
  fetchImpl: typeof fetch
): Promise<NewAiRadarItem[]> {
  const res = await fetchImpl(source.url, {
    headers: {
      "user-agent": "zlog-ai-radar/1.0 (+https://zlog.app)",
      accept:
        source.kind === "github-trending"
          ? "text/html,application/xhtml+xml"
          : "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(source.timeoutMs ?? FETCH_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const text = await readTextCapped(res, MAX_FEED_BYTES)
  const parsed =
    source.kind === "github-trending"
      ? parseGithubTrending(text, nowIso)
      : parseFeed(text)
  // 登录/风控页或改版 HTML 解析出 0 条，不能当成功源吞掉
  if (source.kind === "github-trending" && parsed.length === 0) {
    throw new Error("页面未解析到 trending 条目（可能改版或触发风控）")
  }
  return parsed.map((entry) => ({
    sourceKey: source.key,
    track: source.track,
    externalId: entry.externalId,
    title: entry.title,
    url: entry.url,
    summary: entry.summary,
    publishedAt: entry.publishedAt,
  }))
}

/** 并发抓取全部源；单源失败不影响其余，失败原因带源 key 记入 sourceErrors。 */
export async function ingestSources(params: {
  sources?: AiRadarSource[]
  now: Date
  fetchImpl?: typeof fetch
}): Promise<IngestSourcesResult> {
  const sources = params.sources ?? AI_RADAR_SOURCES
  const fetchImpl = params.fetchImpl ?? fetch
  const nowIso = params.now.toISOString()
  const cutoffMs = params.now.getTime() - INGEST_WINDOW_HOURS * HOUR_MS
  const futureLimitMs = params.now.getTime() + FUTURE_SKEW_MS
  const settled = await Promise.allSettled(
    sources.map((source) => fetchSourceItems(source, nowIso, fetchImpl))
  )

  const items: NewAiRadarItem[] = []
  const seen = new Set<string>()
  const seenUrls = new Set<string>()
  const sourceErrors: string[] = []
  let succeededSources = 0

  settled.forEach((settledResult, index) => {
    const source = sources[index]
    if (settledResult.status === "rejected") {
      sourceErrors.push(
        `${source.key}: ${errorMessage(settledResult.reason).slice(0, 160)}`
      )
      return
    }
    succeededSources++
    for (const item of settledResult.value) {
      const ts = Date.parse(item.publishedAt)
      if (!Number.isFinite(ts) || ts < cutoffMs || ts > futureLimitMs) continue
      const dedupeKey = `${item.sourceKey}\u0000${item.externalId}`
      if (seen.has(dedupeKey)) continue
      // arXiv 交叉收录等同一链接只留一条（保留先到的源）
      const urlKey = normalizeDedupeUrl(item.url)
      if (urlKey && seenUrls.has(urlKey)) continue
      seen.add(dedupeKey)
      if (urlKey) seenUrls.add(urlKey)
      items.push(item)
    }
  })

  return { items, sourceErrors, succeededSources }
}

async function safeRecordRun(
  status: AiRadarRunStatus,
  message: string,
  atIso: string
): Promise<void> {
  try {
    await recordAiRadarRun(status, message, atIso)
  } catch {
    // 运行记录写失败不掩盖主流程结果
  }
}

function skippedInFlight(options: RunAiRadarOptions): RunAiRadarResult {
  const now = options.now ?? new Date()
  return {
    status: "skipped",
    message: "已有一次运行正在进行，跳过本次触发",
    fetched: 0,
    inserted: 0,
    sourceErrors: [],
    digestDate: shanghaiDateString(now),
    digestItemCount: 0,
    model: "",
    llmUsed: false,
    lastRunAt: now.toISOString(),
  }
}

// 同一进程内单飞：后台连点/cron 重投不会并行调两次 LLM（跨实例并发由原子替换兜底）
let inFlight: Promise<RunAiRadarResult> | null = null

/**
 * 一次完整运行：抓源 → 入候选池 → 清理过期 → 调 LLM 生成当日摘要 → 标记被选条目。
 * 无论 status 是 ok / skipped / failed 都把结果记到 ai_radar_config.last_run_*。
 */
export function runAiRadar(
  options: RunAiRadarOptions = {}
): Promise<RunAiRadarResult> {
  if (inFlight) return Promise.resolve(skippedInFlight(options))
  inFlight = executeRun(options).finally(() => {
    inFlight = null
  })
  return inFlight
}

async function executeRun(
  options: RunAiRadarOptions
): Promise<RunAiRadarResult> {
  const now = options.now ?? new Date()
  const atIso = now.toISOString()
  const digestDate = shanghaiDateString(now)
  let fetched = 0
  let inserted = 0
  let sourceErrors: string[] = []
  let model = ""
  let apiKey = ""

  const result = (
    status: AiRadarRunStatus,
    message: string,
    extra: Partial<RunAiRadarResult> = {}
  ): RunAiRadarResult => ({
    status,
    message,
    fetched,
    inserted,
    sourceErrors,
    digestDate,
    digestItemCount: 0,
    model,
    llmUsed: false,
    lastRunAt: atIso,
    ...extra,
  })

  try {
    const config = await getAiRadarConfig()
    apiKey = config.llmApiKey.trim()

    if (!options.force) {
      const settings = await getSiteSettings()
      if (!settings?.aiEnabled) {
        return result("skipped", "咨讯栏目未启用，跳过本次运行")
      }
    }

    const ingest = await ingestSources({
      sources: options.sources,
      now,
      fetchImpl: options.fetchImpl,
    })
    sourceErrors = ingest.sourceErrors
    fetched = ingest.items.length
    inserted = await insertAiRadarItems(ingest.items)
    await deleteAiRadarItemsOlderThan(
      new Date(now.getTime() - RETENTION_DAYS * DAY_MS).toISOString()
    )

    if (ingest.succeededSources === 0) {
      const message = `全部源抓取失败（${sourceErrors.length} 个）：${sourceErrors.join("; ")}`.slice(0, 300)
      await safeRecordRun("failed", message, atIso)
      return result("failed", message)
    }

    if (!apiKey) {
      const message = `已抓取 ${fetched} 条（新增 ${inserted} 条），未配置 LLM API Key，跳过摘要生成`
      await safeRecordRun("skipped", message, atIso)
      return result("skipped", message)
    }

    // 手动运行（force）允许覆盖刷新当天摘要；定时运行只跳过 6 小时内刚生成的版本，
    // 这样管理员白天手动生成后，当晚 cron 仍会用全天候选重生成，不会把后半日新闻锁在外面。
    const existing = await getAiRadarDigestByDate(digestDate)
    if (existing) {
      const generatedMs = Date.parse(existing.generatedAt)
      const ageMs = Number.isFinite(generatedMs)
        ? now.getTime() - generatedMs
        : Infinity
      if (!options.force && ageMs < SCHEDULED_REFRESH_MIN_AGE_MS) {
        const message = `已抓取 ${fetched} 条（新增 ${inserted} 条）；${digestDate} 的摘要已存在，跳过生成`
        await safeRecordRun("skipped", message, atIso)
        return result("skipped", message)
      }
    }

    // 候选窗口：默认回看 24h；若上一份摘要生成得更早（或正在重生成当天摘要），
    // 则从那时补起并封顶 72h，避免源故障/手动早跑留下的空档丢条目。
    const recentDigests = await listAiRadarDigests(3)
    const previous = recentDigests.find((d) => d.digestDate !== digestDate)
    let sinceMs = now.getTime() - DIGEST_WINDOW_HOURS * HOUR_MS
    const prevMs = previous ? Date.parse(previous.generatedAt) : NaN
    if (Number.isFinite(prevMs) && prevMs < now.getTime()) {
      sinceMs = Math.min(sinceMs, prevMs)
    }
    if (existing) {
      const existingMs = Date.parse(existing.generatedAt)
      if (Number.isFinite(existingMs)) {
        sinceMs = Math.min(sinceMs, existingMs - DIGEST_WINDOW_HOURS * HOUR_MS)
      }
    }
    sinceMs = Math.max(sinceMs, now.getTime() - INGEST_WINDOW_HOURS * HOUR_MS)

    const candidates = selectDigestCandidates(
      await listAiRadarCandidateItems({
        sinceIso: new Date(sinceMs).toISOString(),
        limit: 1000,
        includeDigestDate: existing ? digestDate : undefined,
      })
    )
    if (candidates.length === 0) {
      const message = `已抓取 ${fetched} 条（新增 ${inserted} 条），近 ${DIGEST_WINDOW_HOURS} 小时没有可摘要的候选条目`
      await safeRecordRun("skipped", message, atIso)
      return result("skipped", message)
    }

    const prompt = buildDigestPrompt(candidates, digestDate)
    const llm = await callLlmJson({
      config: {
        provider: config.llmProvider,
        apiKey,
        model: config.llmModel,
        baseUrl: config.llmBaseUrl,
      },
      system: prompt.system,
      user: prompt.user,
      fetchImpl: options.fetchImpl,
    })
    model = llm.model

    const content = normalizeDigestResponse(llm.data, candidates)
    if (content.tracks.length === 0) {
      throw new Error("模型未返回有效的精选条目")
    }
    const pickIds = [
      ...new Set(content.tracks.flatMap((t) => t.items.map((i) => i.itemId))),
    ]

    // 摘要快照、旧标记解除、新标记在一个事务里；运行记录失败不回滚已落库的摘要
    await replaceAiRadarDigest({
      digestDate,
      content: JSON.stringify(content),
      model,
      inputCount: candidates.length,
      pickIds,
    })

    const message = `已抓取 ${fetched} 条（新增 ${inserted} 条），${existing ? "更新" : "生成"} ${digestDate} 摘要：${content.tracks.length} 条线、${pickIds.length} 条精选${sourceErrors.length ? `；${sourceErrors.length} 个源失败` : ""}`
    await safeRecordRun("ok", message, atIso)
    return result("ok", message, { digestItemCount: pickIds.length, llmUsed: true })
  } catch (err) {
    const message = redactSecret(errorMessage(err), apiKey).slice(0, 300)
    await safeRecordRun("failed", message, atIso)
    return result("failed", message)
  }
}

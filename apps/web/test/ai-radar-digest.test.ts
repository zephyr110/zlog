import { describe, expect, it } from "vitest"
import type { AiRadarItem } from "@zlog/database"
import {
  MAX_PICKS_PER_TRACK,
  buildDigestPrompt,
  normalizeDigestResponse,
  parseDigestContent,
  selectDigestCandidates,
} from "@/lib/ai-radar/digest"
import {
  DEFAULT_ANTHROPIC_MODEL,
  DEFAULT_OPENAI_MODEL,
  callLlmJson,
  parseLlmJson,
  type LlmConfig,
} from "@/lib/ai-radar/llm"
import { shanghaiDateString } from "@/lib/ai-radar/dates"

let nextId = 1

function makeItem(over: Partial<AiRadarItem> = {}): AiRadarItem {
  const id = over.id ?? nextId++
  return {
    id,
    sourceKey: "qbitai",
    track: "engineering",
    externalId: `ext-${id}`,
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    summary: "summary",
    publishedAt: "2026-12-24T08:00:00.000Z",
    fetchedAt: "2026-12-24T15:45:00.000Z",
    digestDate: null,
    ...over,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

type FetchCall = { url: string; init?: RequestInit }

function captureFetch(handler: (url: string) => Response | Promise<Response>) {
  const calls: FetchCall[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    return handler(url)
  }) as typeof fetch
  return { calls, fetchImpl }
}

describe("selectDigestCandidates", () => {
  it("每条线按新→旧最多取 cap 条，按固定线序输出", () => {
    const items = [
      makeItem({ id: 1, track: "investment" }),
      makeItem({ id: 2, track: "engineering" }),
      makeItem({ id: 3, track: "engineering" }),
      makeItem({ id: 4, track: "engineering" }),
      makeItem({ id: 5, track: "research" }),
    ]
    const picked = selectDigestCandidates(items, 2)
    expect(picked.map((i) => i.id)).toEqual([2, 3, 5, 1])
  })

  it("同一 URL（忽略 hash 与尾斜杠）跨来源只留先到的一条", () => {
    const items = [
      makeItem({ id: 1, track: "research", url: "https://arxiv.org/abs/2612.1" }),
      makeItem({
        id: 2,
        track: "engineering",
        url: "https://arxiv.org/abs/2612.1/#s",
      }),
    ]
    expect(selectDigestCandidates(items, 5).map((i) => i.id)).toEqual([1])
  })
})

describe("buildDigestPrompt", () => {
  it("包含日期、三条线分组、候选 id/来源/标题/摘要与防注入声明", () => {
    const prompt = buildDigestPrompt(
      [
        makeItem({
          id: 11,
          track: "engineering",
          title: "Agent release",
          summary: "ships fast",
          sourceKey: "qbitai",
        }),
        makeItem({
          id: 22,
          track: "investment",
          title: "Funding round",
          summary: "",
          sourceKey: "crunchbase-news",
        }),
      ],
      "2026-12-24"
    )
    expect(prompt.user).toContain("2026-12-24")
    expect(prompt.user).toContain("## 应用开发（track: engineering）")
    expect(prompt.user).toContain(
      "- id=11 | 来源: 量子位 | 发布: 2026-12-24 | 标题: Agent release\n  摘要：ships fast"
    )
    expect(prompt.user).toContain("## 学术研究（track: research）\n（无候选条目）")
    expect(prompt.user).toContain("来源: Crunchbase News")
    expect(prompt.user).toContain("id 必须来自对应线候选列表")
    expect(prompt.user).toContain("不可信数据")
    expect(prompt.system).toContain("JSON")
  })
})

describe("normalizeDigestResponse", () => {
  it("按 id 回填 DB 标题/链接/来源，过滤未知/跨线/重复/空点评与模型伪造字段", () => {
    const candidates = [
      makeItem({
        id: 1,
        track: "engineering",
        title: "E1",
        url: "https://good.example/e1",
        sourceKey: "qbitai",
      }),
      makeItem({ id: 2, track: "engineering", title: "E2" }),
      makeItem({ id: 3, track: "research", title: "R1" }),
      makeItem({
        id: 4,
        track: "investment",
        title: "I1",
        url: "https://good.example/i1",
        sourceKey: "crunchbase-news",
      }),
    ]
    const out = normalizeDigestResponse(
      {
        tracks: {
          engineering: {
            summary: " 今日  工程 ",
            picks: [
              {
                id: "1",
                comment: "不错",
                title: "HACK",
                url: "https://evil.example",
              },
              { id: 1, comment: "重复" },
              { id: 2, comment: "   " },
              { id: 999, comment: "编造" },
              { id: 3, comment: "串线" },
            ],
          },
          research: { summary: "研究", picks: [] },
          investment: { picks: [{ id: 4, comment: "钱" }] },
        },
      },
      candidates
    )
    expect(out.tracks.map((t) => t.track)).toEqual(["engineering", "investment"])
    expect(out.tracks[0].summary).toBe("今日 工程")
    expect(out.tracks[0].items).toEqual([
      {
        itemId: 1,
        title: "E1",
        url: "https://good.example/e1",
        sourceKey: "qbitai",
        sourceName: "量子位",
        comment: "不错",
      },
    ])
    expect(out.tracks[1]).toEqual({
      track: "investment",
      summary: "",
      items: [
        {
          itemId: 4,
          title: "I1",
          url: "https://good.example/i1",
          sourceKey: "crunchbase-news",
          sourceName: "Crunchbase News",
          comment: "钱",
        },
      ],
    })
  })

  it("每条线最多 4 条，summary/comment 截断", () => {
    const candidates = Array.from({ length: 6 }, (_, i) =>
      makeItem({ id: i + 1, track: "research" })
    )
    const picks = candidates.map((c, i) => ({
      id: c.id,
      comment: `${i}-${"字".repeat(300)}`,
    }))
    const out = normalizeDigestResponse(
      { tracks: { research: { summary: "总".repeat(400), picks } } },
      candidates
    )
    expect(out.tracks[0].items).toHaveLength(MAX_PICKS_PER_TRACK)
    expect(out.tracks[0].items[0].comment.length).toBeLessThanOrEqual(160)
    expect(out.tracks[0].items[0].comment.endsWith("…")).toBe(true)
    expect(out.tracks[0].summary.length).toBeLessThanOrEqual(200)
  })

  it("结构不符合预期时抛错，空对象归一化为空轨", () => {
    expect(() => normalizeDigestResponse({ tracks: "nope" }, [])).toThrow(
      "模型返回结构不符合预期"
    )
    expect(() => normalizeDigestResponse(null, [])).toThrow()
    expect(normalizeDigestResponse({}, [])).toEqual({ tracks: [] })
  })

  it("不同线选中同一链接时只保留先出现的一条", () => {
    const candidates = [
      makeItem({ id: 1, track: "engineering", url: "https://example.com/same" }),
      makeItem({ id: 2, track: "investment", url: "https://example.com/same/" }),
    ]
    const out = normalizeDigestResponse(
      {
        tracks: {
          engineering: { summary: "e", picks: [{ id: 1, comment: "先" }] },
          investment: { summary: "i", picks: [{ id: 2, comment: "后" }] },
        },
      },
      candidates
    )
    expect(out.tracks.map((t) => t.track)).toEqual(["engineering"])
  })
})

describe("parseLlmJson", () => {
  it("支持纯 JSON、```json 代码块与带前后缀话术", () => {
    expect(parseLlmJson('{"a":1}')).toEqual({ a: 1 })
    expect(parseLlmJson('```json\n{"a":2}\n```')).toEqual({ a: 2 })
    expect(parseLlmJson('好的：\n{"a":3}\n以上')).toEqual({ a: 3 })
    expect(() => parseLlmJson("not json")).toThrow("模型返回的不是有效 JSON")
  })

  it("混杂文本里有多段花括号时能找到真正的 JSON；字符串里的括号不干扰", () => {
    expect(parseLlmJson('说明 {不是 json} 然后 {"a":4}')).toEqual({ a: 4 })
    expect(parseLlmJson('前言 {"a":"字符串 } 里的括号"} 结尾')).toEqual({
      a: "字符串 } 里的括号",
    })
    expect(parseLlmJson('{broken {"a":5}')).toEqual({ a: 5 })
  })
})

describe("callLlmJson - Anthropic", () => {
  const config: LlmConfig = {
    provider: "anthropic",
    apiKey: "sk-ant-secret",
    model: "",
    baseUrl: "",
  }

  it("默认端点、鉴权头、默认模型与消息体", async () => {
    const { calls, fetchImpl } = captureFetch(() =>
      jsonResponse({ content: [{ type: "text", text: '{"tracks":{}}' }] })
    )
    const res = await callLlmJson({
      config,
      system: "sys",
      user: "usr",
      fetchImpl,
    })
    expect(res).toEqual({
      data: { tracks: {} },
      model: DEFAULT_ANTHROPIC_MODEL,
      provider: "anthropic",
    })
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages")
    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers["x-api-key"]).toBe("sk-ant-secret")
    expect(headers["anthropic-version"]).toBe("2023-06-01")
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      model: DEFAULT_ANTHROPIC_MODEL,
      max_tokens: 3000,
      system: "sys",
      messages: [{ role: "user", content: "usr" }],
    })
  })

  it("自定义 baseUrl：带 /v1 不重复拼，不带则补 /v1；自定义 model 生效", async () => {
    const { calls, fetchImpl } = captureFetch(() =>
      jsonResponse({ content: [{ type: "text", text: '{"a":1}' }] })
    )
    await callLlmJson({
      config: { ...config, baseUrl: "https://proxy.example.com/v1/", model: "claude-x" },
      system: "s",
      user: "u",
      fetchImpl,
    })
    await callLlmJson({
      config: { ...config, baseUrl: "https://proxy.example.com" },
      system: "s",
      user: "u",
      fetchImpl,
    })
    expect(calls.map((c) => c.url)).toEqual([
      "https://proxy.example.com/v1/messages",
      "https://proxy.example.com/v1/messages",
    ])
    expect(JSON.parse(String(calls[0].init?.body)).model).toBe("claude-x")
  })
})

describe("callLlmJson - OpenAI 兼容", () => {
  const config: LlmConfig = {
    provider: "openai-compatible",
    apiKey: "sk-openai-secret",
    model: "",
    baseUrl: "",
  }

  it("默认端点、Bearer 鉴权、system 消息与 json_object 模式", async () => {
    const { calls, fetchImpl } = captureFetch(() =>
      jsonResponse({
        choices: [{ message: { content: '{"tracks":{"engineering":{}}}' } }],
      })
    )
    const res = await callLlmJson({
      config,
      system: "sys",
      user: "usr",
      fetchImpl,
    })
    expect(res.model).toBe(DEFAULT_OPENAI_MODEL)
    expect(res.data).toEqual({ tracks: { engineering: {} } })
    expect(calls[0].url).toBe("https://api.openai.com/v1/chat/completions")
    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers.authorization).toBe("Bearer sk-openai-secret")
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({
      model: DEFAULT_OPENAI_MODEL,
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "usr" },
      ],
      response_format: { type: "json_object" },
    })
  })

  it("自定义 baseUrl：无版本号补 /v1，已有 /v1 不重复；content 分片被拼接", async () => {
    const { calls, fetchImpl } = captureFetch(() =>
      jsonResponse({
        choices: [
          {
            message: {
              content: [
                { type: "text", text: '{"a":' },
                { type: "text", text: "1}" },
              ],
            },
          },
        ],
      })
    )
    const res = await callLlmJson({
      config: {
        ...config,
        baseUrl: "https://api.deepseek.com",
        model: "deepseek-chat",
      },
      system: "s",
      user: "u",
      fetchImpl,
    })
    await callLlmJson({
      config: { ...config, baseUrl: "https://api.openai.com/v1" },
      system: "s",
      user: "u",
      fetchImpl,
    })
    expect(res.data).toEqual({ a: 1 })
    expect(res.model).toBe("deepseek-chat")
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.deepseek.com/v1/chat/completions",
      "https://api.openai.com/v1/chat/completions",
    ])
  })

  it("不支持 response_format 的端点（400）去掉该字段自动重试一次", async () => {
    const bodies: Array<Record<string, unknown>> = []
    let calls = 0
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      calls++
      if (calls === 1) {
        return jsonResponse(
          { error: { message: "response_format is not supported" } },
          400
        )
      }
      return jsonResponse({
        choices: [{ message: { content: '{"tracks":{}}' } }],
      })
    }) as typeof fetch
    const res = await callLlmJson({
      config,
      system: "s",
      user: "u",
      fetchImpl,
    })
    expect(res.data).toEqual({ tracks: {} })
    expect(bodies).toHaveLength(2)
    expect(bodies[0]).toHaveProperty("response_format")
    expect(bodies[1]).not.toHaveProperty("response_format")
  })

  it("400 与 response_format 无关时直接报错并脱敏，不重试", async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return jsonResponse(
        { error: { message: "bad model sk-openai-secret" } },
        400
      )
    }) as typeof fetch
    const err = await callLlmJson({
      config,
      system: "s",
      user: "u",
      fetchImpl,
    }).catch((e: Error) => e)
    expect(calls).toBe(1)
    const message = (err as Error).message
    expect(message).toContain("LLM 接口返回 400")
    expect(message).toContain("[redacted]")
    expect(message).not.toContain("sk-openai-secret")
  })
})

describe("callLlmJson - 错误与脱敏", () => {
  const config: LlmConfig = {
    provider: "anthropic",
    apiKey: "sk-ant-very-secret",
    model: "",
    baseUrl: "",
  }

  it("接口报错回显 Key 时脱敏", async () => {
    const { fetchImpl } = captureFetch(() =>
      jsonResponse(
        { error: { message: "Invalid API key: sk-ant-very-secret" } },
        401
      )
    )
    const err = await callLlmJson({
      config,
      system: "s",
      user: "u",
      fetchImpl,
    }).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    const message = (err as Error).message
    expect(message).toContain("LLM 接口返回 401")
    expect(message).toContain("[redacted]")
    expect(message).not.toContain("sk-ant-very-secret")
  })

  it("网络错误消息脱敏；超时给出明确提示", async () => {
    const networkFetch = (async () => {
      throw new Error(`connect failed with sk-ant-very-secret`)
    }) as typeof fetch
    const netErr = await callLlmJson({
      config,
      system: "s",
      user: "u",
      fetchImpl: networkFetch,
    }).catch((e: Error) => e)
    expect((netErr as Error).message).toContain("LLM 请求失败")
    expect((netErr as Error).message).not.toContain("sk-ant-very-secret")

    const timeoutFetch = (async () => {
      const error = new Error("The operation was aborted")
      error.name = "TimeoutError"
      throw error
    }) as typeof fetch
    await expect(
      callLlmJson({
        config,
        system: "s",
        user: "u",
        fetchImpl: timeoutFetch,
      })
    ).rejects.toThrow("LLM 请求超时")
  })

  it("空内容 / 非 JSON 内容 / 非 JSON 响应分别报错", async () => {
    const empty = captureFetch(() =>
      jsonResponse({ content: [{ type: "text", text: "  " }] })
    )
    await expect(
      callLlmJson({ config, system: "s", user: "u", fetchImpl: empty.fetchImpl })
    ).rejects.toThrow("LLM 未返回内容")

    const notJson = captureFetch(() =>
      jsonResponse({ content: [{ type: "text", text: "hello" }] })
    )
    await expect(
      callLlmJson({ config, system: "s", user: "u", fetchImpl: notJson.fetchImpl })
    ).rejects.toThrow("模型返回的不是有效 JSON")

    const badBody = captureFetch(
      () => new Response("oops", { status: 200 })
    )
    await expect(
      callLlmJson({ config, system: "s", user: "u", fetchImpl: badBody.fetchImpl })
    ).rejects.toThrow("LLM 接口返回的不是 JSON")
  })

  it("3xx 重定向不跟随，提示填写最终地址", async () => {
    const { fetchImpl } = captureFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://evil.example/v1/messages" },
        })
    )
    await expect(
      callLlmJson({ config, system: "s", user: "u", fetchImpl })
    ).rejects.toThrow("重定向（302）")
  })

  it("响应体读取阶段超时给出读取超时提示", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const error = new Error("aborted")
        error.name = "TimeoutError"
        controller.error(error)
      },
    })
    const fetchImpl = (async () =>
      new Response(stream, { status: 200 })) as typeof fetch
    await expect(
      callLlmJson({ config, system: "s", user: "u", fetchImpl })
    ).rejects.toThrow("LLM 响应读取超时")
  })
})

describe("shanghaiDateString", () => {
  it("按 Asia/Shanghai 自然日切分（16:00Z 已是次日）", () => {
    expect(shanghaiDateString(new Date("2026-12-24T15:45:00.000Z"))).toBe(
      "2026-12-24"
    )
    expect(shanghaiDateString(new Date("2026-12-24T16:00:00.000Z"))).toBe(
      "2026-12-25"
    )
  })
})

describe("parseDigestContent", () => {
  const item = {
    itemId: 7,
    title: "Title",
    url: "https://example.com/a",
    sourceKey: "qbitai",
    sourceName: "量子位",
    comment: "值得关注",
  }

  it("原样读回三线内容并归一化顺序", () => {
    const raw = JSON.stringify({
      tracks: [
        { track: "investment", summary: "投", items: [item] },
        { track: "engineering", summary: "工", items: [item] },
      ],
    })
    const content = parseDigestContent(raw)
    expect(content.tracks.map((t) => t.track)).toEqual([
      "engineering",
      "investment",
    ])
    expect(content.tracks[0].items[0]).toEqual(item)
  })

  it("坏 JSON / 缺字段 → 空摘要不抛错", () => {
    expect(parseDigestContent("not json")).toEqual({ tracks: [] })
    expect(parseDigestContent("null")).toEqual({ tracks: [] })
    expect(parseDigestContent("{}")).toEqual({ tracks: [] })
    expect(
      parseDigestContent(JSON.stringify({ tracks: [{ track: "unknown" }] }))
    ).toEqual({ tracks: [] })
  })

  it("丢弃非 http(s) 链接与空标题条目，全丢的线整条省略", () => {
    const raw = JSON.stringify({
      tracks: [
        {
          track: "engineering",
          summary: "s",
          items: [
            { ...item, url: "javascript:alert(1)" },
            { ...item, title: "" },
            "garbage",
            item,
          ],
        },
        { track: "research", summary: "s", items: [{ ...item, url: "data:text/html,x" }] },
      ],
    })
    const content = parseDigestContent(raw)
    expect(content.tracks).toHaveLength(1)
    expect(content.tracks[0].items).toEqual([item])
  })
})

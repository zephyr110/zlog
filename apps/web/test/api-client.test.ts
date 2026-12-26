import { afterEach, describe, expect, it, vi } from "vitest"

type Handler = (url: string, init?: RequestInit) => Promise<Response> | Response

function jsonResponse(status: number): Response {
  return new Response(JSON.stringify({}), { status })
}

async function loadApiClient(fetchImpl: Handler) {
  vi.resetModules()
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    fetchImpl(String(input), init)
  )
  vi.stubGlobal("fetch", fetchMock)
  const store = new Map<string, string>()
  const localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  }
  vi.stubGlobal("localStorage", localStorage)
  const location = { pathname: "/admin/dashboard", href: "" }
  const events: string[] = []
  vi.stubGlobal("window", {
    localStorage,
    location,
    dispatchEvent: (e: Event) => {
      events.push(e.type)
      return true
    },
  })
  const mod = await import("@/lib/api-client")
  return { mod, fetchMock, location, localStorage, store, events }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("apiFetch refresh flow", () => {
  it("refreshes once after a 401 and retries the original request", async () => {
    let protectedCalls = 0
    const { mod, fetchMock } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(200)
      if (url === "/api/data") {
        protectedCalls += 1
        return jsonResponse(protectedCalls === 1 ? 401 : 200)
      }
      return jsonResponse(200)
    })
    const res = await mod.apiFetch("/api/data")
    expect(res.status).toBe(200)
    expect(protectedCalls).toBe(2)
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/auth/refresh")).toHaveLength(1)
  })

  it("replays the original method and body on retry", async () => {
    const seen: Array<{ method?: string; body?: BodyInit | null }> = []
    let calls = 0
    const { mod } = await loadApiClient((url, init) => {
      if (url === "/api/auth/refresh") return jsonResponse(200)
      calls += 1
      seen.push({ method: init?.method, body: init?.body ?? null })
      return jsonResponse(calls === 1 ? 401 : 200)
    })
    await mod.apiFetch("/api/posts", { method: "POST", body: JSON.stringify({ a: 1 }) })
    expect(seen).toEqual([
      { method: "POST", body: JSON.stringify({ a: 1 }) },
      { method: "POST", body: JSON.stringify({ a: 1 }) },
    ])
  })

  it("shares one refresh request across concurrent 401s", async () => {
    let refreshCalls = 0
    let protectedCalls = 0
    const { mod } = await loadApiClient(async (url) => {
      if (url === "/api/auth/refresh") {
        refreshCalls += 1
        await new Promise((r) => setTimeout(r, 5))
        return jsonResponse(200)
      }
      protectedCalls += 1
      return jsonResponse(protectedCalls <= 2 ? 401 : 200)
    })
    const [a, b] = await Promise.all([
      mod.apiFetch("/api/a"),
      mod.apiFetch("/api/b"),
    ])
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(refreshCalls).toBe(1)
    expect(protectedCalls).toBe(4)
  })

  it("redirects to login when the refresh fails and does not retry", async () => {
    let protectedCalls = 0
    const { mod, location, fetchMock, store } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(401)
      if (url === "/api/data") {
        protectedCalls += 1
        return jsonResponse(401)
      }
      return jsonResponse(200)
    })
    store.set("zlog-admin-session", "1")
    const res = await mod.apiFetch("/api/data")
    expect(res.status).toBe(401)
    expect(protectedCalls).toBe(1)
    expect(location.href).toBe("/admin/login")
    expect(store.has("zlog-admin-session")).toBe(false)
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/auth/refresh")).toBe(true)
  })

  it("redirects when the retried request is still 401", async () => {
    const { mod, location } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(200)
      return jsonResponse(401)
    })
    const res = await mod.apiFetch("/api/data")
    expect(res.status).toBe(401)
    expect(location.href).toBe("/admin/login")
  })

  it("does not refresh or redirect on exempt auth endpoints", async () => {
    for (const path of [
      "/api/auth/login",
      "/api/auth/change-password",
      "/api/auth/reset",
      "/api/auth/refresh",
    ]) {
      const { mod, location, fetchMock } = await loadApiClient(() => jsonResponse(401))
      const res = await mod.apiFetch(path, { method: "POST" })
      expect(res.status).toBe(401)
      expect(location.href).toBe("")
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it("still refreshes under skipAuthRedirect but never redirects on failure", async () => {
    let protectedCalls = 0
    const { mod, location, store } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(401)
      protectedCalls += 1
      return jsonResponse(401)
    })
    store.set("zlog-admin-session", "1")
    const res = await mod.apiFetch("/api/auth/me", { skipAuthRedirect: true })
    expect(res.status).toBe(401)
    expect(protectedCalls).toBe(1)
    expect(location.href).toBe("")
    expect(store.has("zlog-admin-session")).toBe(true)
  })

  it("retries under skipAuthRedirect when refresh succeeds", async () => {
    let protectedCalls = 0
    const { mod, location } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(200)
      protectedCalls += 1
      if (url === "/api/auth/me") return jsonResponse(protectedCalls === 1 ? 401 : 200)
      return jsonResponse(200)
    })
    const res = await mod.apiFetch("/api/auth/me", { skipAuthRedirect: true })
    expect(res.status).toBe(200)
    expect(location.href).toBe("")
  })

  it("does not refresh on non-401 responses", async () => {
    const { mod, fetchMock } = await loadApiClient(() => jsonResponse(500))
    const res = await mod.apiFetch("/api/data")
    expect(res.status).toBe(500)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("throws AuthUnavailableError when refresh fails with 5xx (keeps the session)", async () => {
    let protectedCalls = 0
    const { mod, location, fetchMock, store } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(500)
      if (url === "/api/data") {
        protectedCalls += 1
        return jsonResponse(401)
      }
      return jsonResponse(200)
    })
    store.set("zlog-admin-session", "1")
    await expect(mod.apiFetch("/api/data")).rejects.toMatchObject({
      name: "AuthUnavailableError",
    })
    expect(protectedCalls).toBe(1)
    expect(location.href).toBe("")
    expect(store.has("zlog-admin-session")).toBe(true)
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/auth/logout")).toBe(false)
  })

  it("throws AuthUnavailableError when the refresh request itself errors", async () => {
    const { mod, location, fetchMock, store } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return Promise.reject(new TypeError("network down"))
      return jsonResponse(401)
    })
    store.set("zlog-admin-session", "1")
    await expect(mod.apiFetch("/api/data")).rejects.toBeInstanceOf(
      mod.AuthUnavailableError
    )
    expect(location.href).toBe("")
    expect(store.has("zlog-admin-session")).toBe(true)
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/auth/logout")).toBe(false)
  })

  it("throws AuthUnavailableError for skipAuthRedirect callers too", async () => {
    let protectedCalls = 0
    const { mod, location, store } = await loadApiClient((url) => {
      if (url === "/api/auth/refresh") return jsonResponse(503)
      protectedCalls += 1
      return jsonResponse(401)
    })
    store.set("zlog-admin-session", "1")
    await expect(
      mod.apiFetch("/api/auth/me", { skipAuthRedirect: true })
    ).rejects.toMatchObject({ name: "AuthUnavailableError" })
    expect(protectedCalls).toBe(1)
    expect(location.href).toBe("")
    expect(store.has("zlog-admin-session")).toBe(true)
  })

  it("shares a failing refresh across concurrent 401s", async () => {
    let refreshCalls = 0
    const { mod } = await loadApiClient(async (url) => {
      if (url === "/api/auth/refresh") {
        refreshCalls += 1
        await new Promise((r) => setTimeout(r, 5))
        return jsonResponse(500)
      }
      return jsonResponse(401)
    })
    const results = await Promise.allSettled([
      mod.apiFetch("/api/a"),
      mod.apiFetch("/api/b"),
    ])
    expect(refreshCalls).toBe(1)
    expect(results.map((r) => r.status === "rejected" && (r.reason as Error).name)).toEqual([
      "AuthUnavailableError",
      "AuthUnavailableError",
    ])
  })
})

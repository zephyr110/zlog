/**
 * Client-side admin session helpers.
 *
 * The session tokens live ONLY in HttpOnly cookies set by /api/auth/* —
 * JavaScript never sees them (see lib/auth-cookie.ts). What the client
 * tracks instead:
 *  - a non-sensitive localStorage flag mirroring "a session exists",
 *    used for analytics suppression and the footer's admin link;
 *  - an event dispatched on login/logout so same-tab listeners (and the
 *    cross-tab `storage` event) can re-read the flag.
 */

/** localStorage flag — "1" while a session exists. Never holds the token.
 *  Exporting it lets client components (site-analytics bootstrap) read
 *  the same key instead of duplicating the literal. */
export const ADMIN_SESSION_FLAG = "zlog-admin-session"

/** Same-tab signal for analytics (and other listeners) when login/logout
 *  mutates the session flag — the browser `storage` event only fires
 *  cross-tab. */
export const ADMIN_SESSION_EVENT = "zlog:admin-session"
const REQUEST_TIMEOUT = 15_000

// Routes whose 401 responses are business errors (wrong password) or are
// handled by the refresh flow itself — never auto-refresh or redirect on these.
const AUTH_EXEMPT_PATHS = [
  "/api/auth/login",
  "/api/auth/change-password",
  "/api/auth/reset", // wrong recovery key is a business error, not a dead session
  "/api/auth/refresh",
]

function notifyAdminSessionChange(): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new Event(ADMIN_SESSION_EVENT))
}

/** True when this browser holds an admin session (localStorage flag).
 *  Used to suppress analytics collection for the owner's own browsing. */
export function hasAdminSession(): boolean {
  if (typeof window === "undefined") return false
  return localStorage.getItem(ADMIN_SESSION_FLAG) === "1"
}

/**
 * Called after a successful login. The server already set the HttpOnly
 * session cookies; this mirrors a localStorage flag (for client-side
 * session detection) and notifies same-tab listeners.
 */
export function setToken(): void {
  if (typeof window !== "undefined") {
    localStorage.setItem(ADMIN_SESSION_FLAG, "1")
    notifyAdminSessionChange()
  }
}

/** Clear the session: drop the local flag immediately (client state must
 *  not depend on a network round-trip), then ask the server to revoke
 *  the refresh token and delete both HttpOnly cookies. Best effort —
 *  the request is fire-and-forget. */
export async function clearToken(): Promise<void> {
  if (typeof window !== "undefined") {
    localStorage.removeItem(ADMIN_SESSION_FLAG)
    notifyAdminSessionChange()
  }
  try {
    await fetch("/api/auth/logout", { method: "POST" })
  } catch {
    // best effort — local state is already cleared
  }
}

/** Redirect to the login page (only when a session has genuinely expired). */
function redirectToLogin(): void {
  void clearToken()
  if (
    typeof window !== "undefined" &&
    !window.location.pathname.startsWith("/admin/login")
  ) {
    window.location.href = "/admin/login"
  }
}

// Single-flight refresh: concurrent 401s share one POST so a burst of
// parallel requests can't rotate the refresh token several times at once.
let refreshInFlight: Promise<boolean> | null = null

function refreshAdminSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch("/api/auth/refresh", { method: "POST" })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null
      })
  }
  return refreshInFlight
}

interface ApiFetchOptions extends RequestInit {
  /** Skip the final 401 → login redirect (refresh is still attempted). */
  skipAuthRedirect?: boolean
  /** Override the default 15s timeout (e.g. image uploads, which include
   *  compression + a GitHub push and can take 10-60s). */
  timeout?: number
}

function isAuthExempt(url: string): boolean {
  return AUTH_EXEMPT_PATHS.some((path) => url.includes(path))
}

/**
 * fetch wrapper with:
 * - automatic cookie-based auth (the HttpOnly session cookies are sent by
 *   the browser on same-origin requests — no Authorization header needed)
 * - FormData-aware Content-Type handling
 * - 15s timeout per attempt (fetch has no default timeout)
 * - 401 → one single-flight refresh + one retry; if the refresh fails,
 *   clear the session + redirect to /admin/login
 * - login/change-password/reset/refresh 401s are business errors or are
 *   handled by the refresh flow itself
 */
export async function apiFetch(
  url: string,
  options: ApiFetchOptions = {}
): Promise<Response> {
  const { skipAuthRedirect = false, timeout = REQUEST_TIMEOUT, ...init } = options
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string>),
  }

  // Don't set Content-Type for FormData (browser sets it with boundary)
  if (!(init.body instanceof FormData)) {
    headers["Content-Type"] = headers["Content-Type"] || "application/json"
  }

  const callerSignal = init.signal ?? undefined

  async function doFetch(): Promise<Response> {
    // Merge a caller-provided signal with the timeout. AbortSignal.any is
    // the clean way; where it is missing (Safari < 17.4) the two are wired
    // manually — a bare `init.signal ?? timeout` would silently drop the
    // timeout whenever a caller passed a signal.
    const timeoutSignal = AbortSignal.timeout(timeout)
    let signal: AbortSignal = timeoutSignal
    let removeAbortListeners: (() => void) | undefined
    if (callerSignal) {
      if (typeof AbortSignal.any === "function") {
        signal = AbortSignal.any([callerSignal, timeoutSignal])
      } else {
        const controller = new AbortController()
        const abort = (reason: unknown) => controller.abort(reason)
        const onCallerAbort = () => abort(callerSignal.reason)
        const onTimeout = () => abort(timeoutSignal.reason)
        callerSignal.addEventListener("abort", onCallerAbort, { once: true })
        timeoutSignal.addEventListener("abort", onTimeout, { once: true })
        if (callerSignal.aborted) onCallerAbort()
        removeAbortListeners = () => {
          callerSignal.removeEventListener("abort", onCallerAbort)
          timeoutSignal.removeEventListener("abort", onTimeout)
        }
        signal = controller.signal
      }
    }

    try {
      // Network failure or timeout propagates to the caller (which shows
      // its network-error toast).
      return await fetch(url, { ...init, headers, signal })
    } finally {
      removeAbortListeners?.()
    }
  }

  const res = await doFetch()

  if (res.status !== 401 || isAuthExempt(url)) {
    return res
  }

  const refreshed = await refreshAdminSession()
  if (!refreshed) {
    if (!skipAuthRedirect) redirectToLogin()
    return res
  }

  // Retry once with the same init — the browser stored the fresh access
  // cookie from the refresh response's Set-Cookie.
  const retry = await doFetch()
  if (retry.status === 401 && !skipAuthRedirect) {
    redirectToLogin()
  }
  return retry
}

"use client"

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
} from "react"
import { type Locale, defaultLocale } from "@/lib/i18n"
import { isDesktopBuild } from "@/lib/desktop"

const STORAGE_KEY = "blog-locale"

interface I18nContextValue {
  locale: Locale
  setLocale: (l: Locale) => void
}

const I18nContext = createContext<I18nContextValue>({
  locale: defaultLocale,
  setLocale: () => {},
})

function getStoredLocale(): Locale | null {
  if (typeof window === "undefined") return null
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === "zh" || stored === "en") return stored
  } catch {}
  return null
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  // Always start with defaultLocale to match the server render, then sync
  // from localStorage in an effect. Initialising from localStorage in the
  // useState initializer makes the FIRST client render differ from SSR for
  // every translated text node whenever the stored locale ≠ default —
  // a guaranteed hydration failure (React #418) on every page load.
  // DocumentTitle re-runs on locale change (locale is in its effect deps),
  // so the deferred sync still corrects document.title.
  const [locale, setLocaleState] = useState<Locale>(defaultLocale)
  // 挂载期 GET /api/lang 未返回时用户已切换：该响应是陈旧快照，须跳过。
  // （默认 false：无切换时桌面源仍优先；setLocale 置位）
  const userPickedRef = useRef(false)
  const desktopLangRef = useRef<boolean | null>(null)

  useEffect(() => {
    // 桌面端：语言单一事实源在主进程（lang.json，经 /api/lang）——
    // 设置窗口的语言切换优先，web 界面跟随。纯 web（desktop: false）
    // 回落 localStorage。两者都让 SSR 首帧保持 defaultLocale，
    // 与现有注释的 hydration 约束一致。
    let cancelled = false
    async function syncFromDesktopOrStorage() {
      // 纯 web 构建没有 lang.json，/api/lang 必回 desktop:false —— 直接走
      // localStorage，省掉每次页面挂载一次函数调用（Vercel Fluid Active CPU）。
      if (!isDesktopBuild()) {
        desktopLangRef.current = false
        const stored = getStoredLocale()
        if (stored && stored !== defaultLocale) setLocaleState(stored)
        return
      }
      try {
        const res = await fetch("/api/lang")
        if (res.ok) {
          const state = (await res.json()) as {
            resolved?: unknown
            desktop?: unknown
          }
          if (state.desktop === false) desktopLangRef.current = false
          else if (state.desktop === true) desktopLangRef.current = true
          if (state.resolved === "zh" || state.resolved === "en") {
            desktopLangRef.current = true
            // fetch 期间用户已手动切换过：陈旧响应不得覆盖（setLocale 置位）
            if (!cancelled && !userPickedRef.current) setLocaleState(state.resolved)
            return
          }
        }
      } catch {
        // 服务器未起/纯 web：走 localStorage 回落
      }
      if (cancelled) return
      const stored = getStoredLocale()
      if (stored && stored !== defaultLocale) {
        setLocaleState(stored)
      }
    }
    void syncFromDesktopOrStorage()
    // 设置窗口切换语言 → 主进程广播 → 本窗口即时跟随（无需刷新）
    const onLangChange = (e: Event) => {
      const resolved = (e as CustomEvent<{ resolved?: unknown }>).detail?.resolved
      if (resolved === "zh" || resolved === "en") setLocaleState(resolved)
    }
    window.addEventListener("zlog-lang-change", onLangChange)
    return () => {
      cancelled = true
      window.removeEventListener("zlog-lang-change", onLangChange)
    }
  }, [])

  // SSR always emits lang="zh"; keep the document language in sync once
  // the client resolves a different locale (screen readers + spellcheck).
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  const setLocale = useCallback((l: Locale) => {
    userPickedRef.current = true
    setLocaleState(l)
    try {
      localStorage.setItem(STORAGE_KEY, l)
    } catch {}
    // 桌面端：写回统一语言源。纯 web 不 POST，避免控制台 404。
    if (desktopLangRef.current !== false) {
      void fetch("/api/lang", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pref: l }),
      }).catch(() => {})
    }
  }, [])

  return (
    <I18nContext.Provider value={{ locale, setLocale }}>
      {children}
    </I18nContext.Provider>
  )
}

export function useLocale(): I18nContextValue {
  return useContext(I18nContext)
}

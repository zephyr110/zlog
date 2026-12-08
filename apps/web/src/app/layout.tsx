import type { Metadata } from "next"
import { Toaster } from "@/components/ui/sonner"
import { Header } from "@/components/layout/header"
import { Footer } from "@/components/layout/footer"
import { ThemeProvider } from "@/components/layout/theme-provider"
import { I18nProvider } from "@/components/layout/i18n-provider"
import { SiteConfigProvider } from "@/components/layout/site-config-provider"
import { DocumentTitle } from "@/components/layout/document-title"
import { DesktopShell } from "@/components/desktop/desktop-shell"
import { DesktopReadingShell } from "@/components/desktop/desktop-reading-shell"
import { SIDEBAR_COLLAPSED_COOKIE } from "@/lib/desktop-prefs"
import { cookies } from "next/headers"
import { SearchShortcut } from "@/components/layout/search-shortcut"
import { SiteAnalytics } from "@/components/layout/site-analytics"
import { ReplyNotifications } from "@/components/blog/reply-notifications"
import { getSiteConfig } from "@/lib/get-site-config"
import { FAVICON_DARK, FAVICON_LIGHT } from "@/lib/site-config"
import { defaultLocale } from "@/lib/i18n"
import { isDesktopBuild } from "@/lib/desktop"
import { getAllTags } from "@zlog/database"
import { unstable_cache } from "next/cache"
import { categoryKeys } from "@/lib/categories"
import "katex/dist/katex.min.css"
import "./globals.css"
import "./theme-colors.generated.css"

const gaMeasurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() || undefined

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSiteConfig()

  // Resolves relative OG/Twitter image URLs against the real domain —
  // without this Next falls back to localhost. Derived from site.siteUrl
  // (env-only); guarded so a malformed env value can't crash the build.
  let metadataBase: URL | undefined
  try {
    metadataBase = new URL(site.siteUrl)
  } catch {
    metadataBase = undefined
  }

  return {
    metadataBase,
    title: {
      default: site.title,
      // Brand first so tabs read "Zlog | Timeline", not "Timeline | Zlog".
      template: `${site.title} | %s`,
    },
    description: site.description,
    icons: site.logoUrl.trim()
      ? {
          // Custom logo: /icon proxies its bytes. ?u= cache-busts so a
          // logo change shows up on the next page render.
          icon: `/icon?u=${encodeURIComponent(site.logoUrl.trim())}`,
          apple: FAVICON_LIGHT,
        }
      : {
          // Follow the OS color scheme, not the in-app theme toggle.
          // Both marks use the same rounded canvas.
          icon: [
            {
              url: FAVICON_LIGHT,
              media: "(prefers-color-scheme: light)",
            },
            {
              url: FAVICON_DARK,
              media: "(prefers-color-scheme: dark)",
            },
          ],
          apple: FAVICON_LIGHT,
        },
    openGraph: {
      title: site.title,
      description: site.description,
      siteName: site.name,
      type: "website",
      locale: "en_US",
      images: [
        {
          url: site.ogImage,
          width: 1200,
          height: 630,
          alt: site.name,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: site.title,
      description: site.description,
      images: [site.ogImage],
    },
  }
}

// Nav category counts only need to track post writes, not per-request
// freshness — cache so every page load doesn't scan all posts' tags.
const getNavTags = unstable_cache(getAllTags, ["nav-tags"], {
  revalidate: 3600,
})

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const [tags, site] = await Promise.all([getNavTags(), getSiteConfig()])
  // Only show categories that have matching tags, with post count
  const navCategories = categoryKeys
    .map((key) => ({
      key,
      count: tags.filter((t) => t.startsWith(key + "-")).length,
    }))
    .filter((c) => c.count > 0)
  // Fallback: if DB empty, show all categories
  const displayCategories = navCategories.length > 0
    ? navCategories
    : categoryKeys.map((key) => ({ key, count: 0 }))
  const desktopShell = isDesktopBuild()
  // 只在桌面构建读 cookie（web/静态导出走不到）：服务端下发首帧折叠态，
  // 用户不会再看到「展开 → 200ms 收拢」的启动动画。
  const initialSidebarCollapsed = desktopShell
    ? (await cookies()).get(SIDEBAR_COLLAPSED_COOKIE)?.value === "1"
    : false

  return (
    <html
      lang={defaultLocale}
      data-base-color={site.baseColor}
      data-theme-color={site.themeColor}
      className="h-full antialiased"
      // globals.css sets `scroll-behavior: smooth` on <html>; Next.js 16
      // requires this explicit opt-in to keep smooth scrolling across
      // route transitions (otherwise it warns and forces instant jumps).
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body
        className="min-h-full flex flex-col"
        suppressHydrationWarning
      >
        {/* Low-power flag (≤4 logical cores or ≤4 GB RAM) set before
            first paint so ambient CSS — see globals.css
            html[data-low-power] rules — opts out without a flash. Same
            pre-hydration pattern next-themes uses. Reduced motion is left
            to the CSS media query so it stays live if the user changes
            the preference mid-session. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var c=navigator.hardwareConcurrency||8,m=navigator.deviceMemory||8;if(c<=4||m<=4)document.documentElement.dataset.lowPower="1"}catch(e){}})()`,
          }}
        />
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <I18nProvider>
            <SiteConfigProvider value={site}>
              <DocumentTitle />
              <DesktopShell />
              <SearchShortcut />
              {desktopShell ? (
                <DesktopReadingShell
                  categories={displayCategories}
                  initialCollapsed={initialSidebarCollapsed}
                >
                  {children}
                </DesktopReadingShell>
              ) : (
                <>
                  <Header categories={displayCategories} />
                  <main className="flex-1">{children}</main>
                  <Footer />
                </>
              )}
              <Toaster />
              <ReplyNotifications />
            </SiteConfigProvider>
          </I18nProvider>
        </ThemeProvider>
        <SiteAnalytics gaId={gaMeasurementId} />
      </body>
    </html>
  )
}

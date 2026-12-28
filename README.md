# Zlog

English | [简体中文](./README.zh-CN.md)

A minimal, fast, and bilingual personal blog with a local admin CMS. Built with [Next.js](https://nextjs.org) 16 (App Router), [Tailwind CSS](https://tailwindcss.com) 4, [shadcn/ui](https://ui.shadcn.com), [MDX](https://mdxjs.com), and [Neon](https://neon.com) (serverless Postgres). One codebase, three ways to run it — Vercel (SSR + admin), GitHub Pages (static export), or the desktop app. A Neon database is the shared source of truth: both web targets read posts from it, and the desktop app reads and writes it directly once you paste the connection string — or runs fully local on SQLite when none is configured.

Live (Vercel): [zephyr110.vercel.app](https://zephyr110.vercel.app)

Static mirror (GitHub Pages): [zephyr110.github.io](https://zephyr110.github.io)

Live demo (visitor playground): [zlog-test.vercel.app](https://zlog-test.vercel.app) — browse the blog and sign in to the admin at `/admin` with `admin-test` / `admin123456` (password changes are blocked and analytics are mocked in the demo; credentials are pre-filled on the login form)

![home page](https://cdn.jsdelivr.net/gh/zephyr110/blog-img/1797696636955-zephyr110-home-full-dark-20261220.png)

![article](https://cdn.jsdelivr.net/gh/zephyr110/blog-img/1797745459169-zephyr110-post-zlog-deployment-guide-en-full-dark-.png)

![admin](https://cdn.jsdelivr.net/gh/zephyr110/blog-img/1797745478325-zephyr110-admin-dashboard-dark-20261220.png)

![desktop app — home](https://cdn.jsdelivr.net/gh/zephyr110/blog-img/1797683274510-__2026-12-19_20.24.12.png)

![desktop app — article](https://cdn.jsdelivr.net/gh/zephyr110/blog-img/1797692566852-__2026-12-19_22.51.17.png)

![desktop app — dashboard](https://cdn.jsdelivr.net/gh/zephyr110/blog-img/1797692565122-__2026-12-19_22.51.43.png)

![desktop app — posts](https://cdn.jsdelivr.net/gh/zephyr110/blog-img/1797746352892-1797692568278-__2026-12-19_22.52.10.png)

![desktop app — media library](https://cdn.jsdelivr.net/gh/zephyr110/blog-img/1797692571330-__2026-12-19_22.52.22.png)

![desktop app — module settings](https://cdn.jsdelivr.net/gh/zephyr110/blog-img/1797692572277-__2026-12-19_22.52.31.png)

## Features

- **Two deploy targets** — Vercel (SSR + admin) and GitHub Pages (static export); Neon (Postgres) is the single data source
- **Desktop app** — run the whole blog — reading and writing — as a macOS / Windows / Linux app: bundled standalone server + local SQLite, or connect your Neon database directly, the full admin CMS, media library, module settings, comments inbox and read-only traffic analytics, plus one-click Vercel deploy
- **Blog pages** — sitemap, RSS, and Open Graph built in
- **Article TOC** — sticky scroll-spy table of contents beside the prose on wide screens, collapsing above the article on narrow ones (web and desktop reading views)
- **Admin CMS** — write, edit, publish, and delete posts from `/admin` (Vercel / local `pnpm dev`)
- **Custom navigation** — define, reorder, and icon-pick topic categories in the admin panel; one definition drives the header navigation, topic pages, and archive grouping (up to 20, restore defaults anytime)
- **Site modules in one place** — navigation, About page, projects showcase, AI Radar, and Git Wrapped live in one tabbed `/admin/modules` panel
- **AI Radar (咨讯)** — optional AI news page at `/ai`: a daily LLM-curated digest across three tracks — engineering, research, investment — drawn from 13 RSS/API sources (QbitAI, Latent Space, Simon Willison, arXiv, GitHub Trending, Crunchbase News, …); LLM provider (Anthropic or OpenAI-compatible), API key and manual run live in `/admin/modules` (the key is stored in the database and never returned by the API); Vercel Cron `/api/cron/ai-news` refreshes the digest daily at 14:45 UTC (22:45 Beijing) behind `CRON_SECRET`. Off by default — the page and nav entry appear only when enabled
- **Hardened auth** — bcrypt (cost 12), 15-minute access JWT plus a 7-day rotating refresh token (reuse detection; revoked on logout or password change), login-failure lockout, recovery key
- **Media library** — raster uploads are re-encoded to WebP (PNG lossless, animated GIF → animated WebP, longest edge capped at 4096 px, quality via `BLOG_IMG_QUALITY`, default 85); Neon storage + GitHub/jsdelivr CDN dual-write
- **Custom logo & favicon** — upload your own logo in Site Settings; the favicon follows it automatically
- **Bilingual & themable** — zh/en switching, light/dark/system themes
- **Self-hosted comments** — guest comments with no login required; Cloudflare Turnstile + rate limits + content filters against spam; unread-badge inbox in the admin panel. Turnstile keys are configured in the desktop app Settings → Comments and are carried into Vercel deploys automatically
- **Traffic analytics** — optional dual sources on the admin dashboard (Vercel / local `pnpm dev`): **Vercel Analytics** (default) and **GA4** Data API, with a site-wide GA4 gtag when `NEXT_PUBLIC_GA_MEASUREMENT_ID` is set
- **Pre-commit checks** — Husky runs `pnpm check` (ESLint + `tsc --noEmit`) and `pnpm test` before each commit

## Architecture

pnpm workspace monorepo:

| Package | Role |
|---------|------|
| `apps/web` | Next.js app — blog pages + admin panel |
| `packages/database` | Database access (Neon Postgres or local SQLite) — posts, media, settings, users, refresh tokens, auth lockout |
| `packages/auth` | Credential verification, access/refresh token sessions, login lockout |
| `packages/core` | Shared domain logic — MDX utilities, types |

## Deployment

Both targets share one Neon (Postgres) database. They differ in **when** posts are read and whether the admin API is available.

### 0. First-time setup (no accounts yet)

If you have **no GitHub / Vercel / Neon accounts** yet, this is the
one-time path to get a blog that anyone can visit:

1. **Create a Neon database** at https://neon.com (or install the Neon
   integration from the Vercel Marketplace) → create a project → copy
   the `postgresql://…` connection string (the pooled endpoint is
   recommended for serverless).
2. **Deploy the app** at https://vercel.com → *Add New → Project* →
   import this repository (you can fork it first, or import directly
   from GitHub) → Root Directory `apps/web` → Build Command `pnpm build`.
3. **Set Vercel environment variables** (Project → Settings →
   Environment Variables):
   - `DATABASE_URL` = the `postgresql://…` connection string from step 1
     (`ZLOG_DATABASE_URL` and `POSTGRES_URL` are accepted as well; the
     Neon integration injects `DATABASE_URL` automatically)
   - `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH` — generate the hash with
     `node -e "const b=require('bcryptjs');b.hash('YOUR_PASSWORD',10).then(h=>console.log(Buffer.from(h).toString('base64')))"`
   - `SESSION_SECRET` — `openssl rand -hex 32`
   - `CRON_SECRET` (required for the daily crons) — `openssl rand -hex 32`.
     Authorizes the two daily Vercel Crons in `apps/web/vercel.json`:
     `/api/cron/archive-analytics` (archives GA4/Vercel traffic history
     before Vercel's 30-day retention drops it) and `/api/cron/ai-news`
     (AI Radar daily digest, 14:45 UTC = 22:45 Beijing); without it those
     routes answer 503 and nothing updates automatically (the admin AI
     Radar settings show a warning). One-click desktop deploys inject it
     automatically.
   - AI Radar has no env var of its own: after deploying, enable it under
     `/admin/modules` → AI Radar and paste an Anthropic or OpenAI-compatible
     API key there (stored in the database; the API only reports whether a
     key is set).
4. **Redeploy** the project after saving env vars (Deployments → ⋯ →
   Redeploy), then visit your `*.vercel.app` URL.

Writing then happens in three places, all reading and writing the same Neon DB:

- **Desktop app** — Settings → Database, paste the same `postgresql://`
  connection string; posts you publish are live on the web within ~60s
  (no redeploy needed for content).
- **Local `pnpm dev`** — put the connection string in
  `apps/web/.env.local` (see the template) as `ZLOG_DATABASE_URL` (or
  `DATABASE_URL`). Without a Postgres URL the app falls back to a local
  SQLite file (`SQLITE_DATABASE_URL=file:./bitlog.db`).

See the [deployment guide](https://zlog-test.vercel.app/posts/zlog-deployment-guide)
for diagrams and checklists (English: [zlog-deployment-guide-en](https://zlog-test.vercel.app/posts/zlog-deployment-guide-en)).

### 1. Vercel (SSR + admin)

Full Next.js server deployment. Blog pages and `/api/*` run as Server Components / Route Handlers and query Neon **on each request** (CDN `s-maxage=60`). `/admin` works in production.

| | |
|---|---|
| Build | `pnpm build` |
| Data | Request-time from Neon |
| Content updates | Publish in `/admin` → live within ~60s; **no redeploy** for posts |
| Code updates | Push `main` → Vercel rebuilds the app |
| Secrets | Vercel Environment Variables (`DATABASE_URL`, `SESSION_SECRET`, optional `GA_*` / `VERCEL_*` analytics, …) |

Setup: import the repo → Root Directory `apps/web` → Build Command `pnpm build` → set env vars. Do **not** use `pnpm export` on Vercel (that drops SSR and admin).

### 2. GitHub Pages (static export)

CI runs `pnpm export` (`NEXT_EXPORT=true`), queries Neon **at build time**, and publishes pure HTML/CSS/JS from `apps/web/out`. No `/api` or `/admin` on the static host.

| | |
|---|---|
| Build | `pnpm export` via `.github/workflows/deploy.yml` |
| Data | Build-time snapshot from Neon |
| Content updates | Only after the next Actions run |
| Code / content refresh | Push `main` (or `workflow_dispatch`) → Actions rebuilds |
| Secrets | GitHub Actions Secrets (`ZLOG_DATABASE_URL`, `GH_PAT`) |

Writing happens on local `pnpm dev` or on the Vercel `/admin`; the Pages site is a static mirror refreshed by CI.

See the [deployment guide](https://zlog-test.vercel.app/posts/zlog-deployment-guide) for diagrams and checklists (English: [zlog-deployment-guide-en](https://zlog-test.vercel.app/posts/zlog-deployment-guide-en)).

## Desktop App (macOS / Windows / Linux)

Download the latest installer from [GitHub Releases](https://github.com/zephyr110/zlog/releases/latest):

| Platform | Installer |
|---|---|
| macOS (Intel) | [`Zlog-<version>-x64.dmg`](https://github.com/zephyr110/zlog/releases/latest/download/Zlog-1.2.1-x64.dmg) |
| macOS (Apple Silicon) | [`Zlog-<version>-arm64.dmg`](https://github.com/zephyr110/zlog/releases/latest/download/Zlog-1.2.1-arm64.dmg) |
| Windows | [`Zlog-Setup-<version>.exe`](https://github.com/zephyr110/zlog/releases/latest/download/Zlog-Setup-1.2.1.exe) |
| Linux (AppImage) | [`Zlog-<version>-x86_64.AppImage`](https://github.com/zephyr110/zlog/releases/latest/download/Zlog-1.2.1-x86_64.AppImage) |
| Linux (deb) | [`Zlog-<version>-amd64.deb`](https://github.com/zephyr110/zlog/releases/latest/download/Zlog-1.2.1-amd64.deb) |

**Supported environments**

- **macOS 12+** — Intel (`x64`) and Apple Silicon (`arm64`) DMGs
- **Windows 10/11** — x64 NSIS installer (`.exe`)
- **Linux x64** — AppImage (most distributions) and `.deb` (Debian/Ubuntu family)

Run the whole blog — reading and writing — as a desktop application. The
app bundles a local standalone server and works out of the box on a local
SQLite database; paste a Neon connection string in Settings and it reads
and writes that Postgres database directly instead (the same database the
web deploy uses).

**What's in the app**

- **Reading** — the full blog: home, topics, archive, tags, series, timeline, projects, AI Radar (when enabled) and About, with the same sticky article TOC as the web reading view
- **Writing** — the complete admin panel: posts (drafts, scheduled, hidden, pin, search, status/topic filters), media library, module settings (navigation categories, projects, AI Radar, About page, Git Wrapped), comments inbox and read-only traffic analytics
- **Local or cloud** — a bundled standalone server serves the app from a local SQLite database by default; paste a Neon connection string and it uses that Postgres database directly
- **One-click deploy** — paste a Vercel API token in Settings to publish the blog to Vercel; the project, env vars (Neon database + admin credentials) and the deploy are wired up automatically

**Build & run**

- Build: `pnpm --filter @zlog/desktop package` (per platform)
- Dev: `pnpm --filter @zlog/desktop build:standalone && pnpm --filter @zlog/desktop dev`
- First launch: create your admin account; optionally paste your Neon
  connection string in the wizard to use the cloud database.
- Data & logs: user data directory (`zlog.db` in local mode,
  `zlog-config.json`, `logs/`). Back up the directory to back up a local
  blog; in cloud mode your data lives in Neon.

### macOS first install (unsigned builds)

Release builds are ad-hoc signed but not notarized (no Apple Developer
account), so Gatekeeper shows a warning on first launch:

1. Download the `.dmg` from Releases and drag `Zlog.app` into
   `Applications`.
2. First open: **right-click the app → Open → Open** (confirm once;
   macOS remembers the approval afterwards). Alternatively run
   `xattr -dr com.apple.quarantine /Applications/Zlog.app` in Terminal.
3. If you see "Zlog can no longer be opened" after replacing an older
   installed version, run `xattr -cr /Applications/Zlog.app` and open it
   again — the signature is ad-hoc, so LaunchServices caches the old
   registration until the extended attributes are cleared.

Fully silent installs (double-click, no prompts) require signing with an
Apple Developer ID certificate and notarization.

> Unsigned builds: macOS Gatekeeper and Windows SmartScreen will warn —
> right-click → Open on macOS, "More info → Run anyway" on Windows.

> Analytics note: the desktop app's traffic reports are a read-only
> dashboard for the **online** site (configured in app Settings, or via
> the usual env vars on Vercel). The desktop never sets
> `NEXT_PUBLIC_GA_MEASUREMENT_ID` — local visits must not pollute your
> GA4 data.

## Running web + desktop together (account model)

The web deploy (Vercel), the desktop app and Neon are one system. Three
rules keep all of them working at once:

1. **One database.** Point the desktop's connection string and the Vercel
   `DATABASE_URL` at the **same** Neon database. That single DB is the
   shared source of truth.
2. **One admin account.** The `users` table has a single row, seeded
   from env only when the table is empty ("seed on first login").
   Use the **same username and password** for the desktop wizard and
   for Vercel's `ADMIN_USERNAME`/`ADMIN_PASSWORD_HASH`. Both ends write
   to the same table, so seeding a different password from the other
   end overwrites the first hash — that end can no longer log in.
3. **Order: web first, then desktop.** Deploy Vercel and log in once to
   seed the admin, then install the desktop app and enter the same
   credentials in the wizard. Both ends then log in with the same
   password. (Desktop `SESSION_SECRET` is generated per install and
   independent of Vercel's — no conflict.)

The image-hosting repo (`BLOG_IMG_*`) is **optional** everywhere: media
bytes live in the database, so the desktop app needs no GitHub token at
all; on Vercel, unset `BLOG_IMG_*` just means images are served from the
database API instead of the jsdelivr CDN. GitHub Pages (static mirror)
additionally needs `GH_PAT`, unrelated to the desktop app.

Design spec: `docs/superpowers/specs/2026-08-13-desktop-app-design.md`

## Getting Started

### Prerequisites

Node.js 20+ · pnpm 11+ (see root `packageManager`)

### Install & run

```bash
pnpm install      # also installs Husky git hooks via prepare
cd apps/web && cp .env.local.example .env.local   # fill in the values
pnpm dev          # blog at :3000, admin at /admin/login
```

Key env vars: `ZLOG_DATABASE_URL` / `DATABASE_URL` / `POSTGRES_URL` (a `postgresql://` connection string — the first one found wins; without one the app uses local SQLite via `SQLITE_DATABASE_URL`, e.g. `file:./bitlog.db`), `SESSION_SECRET`, `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH` (seed the admin user on first login), `NEXT_PUBLIC_SITE_URL`, for guest comments `NEXT_PUBLIC_TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` (free Cloudflare Turnstile widget — see `apps/web/.env.local.example` for the local-dev test keys), and optionally `BLOG_IMG_QUALITY` (1–100, default 85) for WebP upload quality.

Optional Traffic analytics (admin dashboard, Vercel / local only):

- **Vercel Analytics** (default source in the UI): `VERCEL_API_TOKEN`, `VERCEL_ANALYTICS_PROJECT_ID`, optional `VERCEL_ANALYTICS_TEAM_ID`
- **GA4**: `NEXT_PUBLIC_GA_MEASUREMENT_ID` (public gtag), plus server-only `GA_PROPERTY_ID` / `GA_CLIENT_EMAIL` / `GA_PRIVATE_KEY`. Enable the **Google Analytics Data API** on the GCP project and add the service account as **Viewer** on the GA4 property

Details: `apps/web/.env.local.example` and the [deployment guide](https://zephyr110.vercel.app/posts/zlog-deployment-guide).

Create or reset the admin user without env vars:

```bash
pnpm create-admin --username admin --password "your-password"
```

### Build & quality checks

```bash
pnpm build       # Vercel / Node — SSR + admin
pnpm export      # static export to apps/web/out (GitHub Pages)
pnpm check       # lint + typecheck
pnpm test        # vitest suites (Husky runs check + test on commit)
```

Skip hooks when needed: `HUSKY=0 git commit …`.

## License

MIT

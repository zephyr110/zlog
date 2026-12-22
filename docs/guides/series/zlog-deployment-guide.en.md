# Zlog Deployment Guide (1/3): Which Mode Should You Choose?

Zlog is a blog system with a built-in admin panel: the desktop app ships a complete web server and writing dashboard. You can use it locally, connect a Neon cloud database, or publish to the public web in one click. This first post helps you pick the right mode; the next two cover [connecting a Neon cloud database](zlog-deployment-guide-sync-en) and [one-click Vercel deployment](zlog-deployment-guide-vercel-en).

## The Three Modes at a Glance

| | **Local use** | **Connect a Neon database** | **One-click Vercel** |
| --- | --- | --- | --- |
| Best for | Private notes, local preview | Safe backup, multi-device | Public website for everyone |
| Setup | Zero config | Neon account + connection string | Vercel account + token |
| Where data lives | Local SQLite | Cloud DB (Neon) | Cloud DB (Neon) |
| Who can see the blog | Only you | Only you | Everyone |
| Effort | ★☆☆ | ★★☆ | ★★★ |

## Decision Tree

1. **Just want to write privately, no hassle** → install the desktop app and start locally (below).
2. **Worried about losing data, or writing from several devices** → sign up for Neon and paste the connection string into the desktop app, see [part 2](zlog-deployment-guide-sync-en).
3. **Want to share the blog with anyone** → on top of the cloud database, use the in-app "Go Live" deploy to Vercel, see [part 3](zlog-deployment-guide-vercel-en).

> Recommended path: start locally (5 minutes), connect the cloud database (10 minutes), then publish when ready (2–5 minutes). Each step builds on the previous one — nothing needs redoing.

## Quick Start: Local Use

1. Install the Zlog desktop app (macOS / Windows) and open it.
2. First launch completes initialization automatically: set the admin account in Settings → Account; the local database is created alongside the app.
3. Click "Open Admin" to start writing: Markdown, post covers, tags, comment moderation, media library, and a traffic dashboard.

Data lives in the user data directory (macOS: `~/Library/Application Support/@zlog`), fully offline; the blog is served at `http://localhost:<port>`.

## FAQ

**Q: Are the free tiers enough?**
A: Vercel Hobby and the Neon free plan comfortably cover a personal blog (a few hundred visits/day, dozens of posts).

**Q: Forgot the admin password?**
A: Regenerate a recovery key in Settings → Account, or re-initialize the local config.

**Q: Do I have to redo anything to switch modes later?**
A: No. Local → cloud database → publish is progressive; you can do just one step at any time. Note that existing local SQLite content is not copied into Neon automatically — once connected, the cloud database is the source of truth.

Next: [Connect a Neon Cloud Database](zlog-deployment-guide-sync-en)

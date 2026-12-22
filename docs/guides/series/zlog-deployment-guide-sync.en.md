# Zlog Deployment Guide (2/3): Connect a Neon Cloud Database

The first post covered the three modes; this one is step two: put your blog on a Neon cloud database — the desktop app then reads and writes it directly, giving you safe data and multi-device consistency.

## Why a Cloud Database

- **Data safety**: posts, images, and comments live on this machine. If the disk dies or the directory is deleted, everything is gone. Connected to Neon, your data is stored in the cloud in real time.
- **Multi-device consistency**: install Zlog on a desktop and a laptop, paste the same connection string, and both read and write the same data.
- **Ready for publishing**: the Vercel deploy reuses this exact connection string — see part 3.

## Step 1: Sign Up for Neon and Create a Database

1. Open [Neon](https://neon.com) and sign up (the free tier covers a personal blog: 0.5 GB storage, ~190 compute hours/month, auto-suspends when idle).
2. In the console click **Create project**, pick a name (e.g. `my-blog`), and choose a region close to you (e.g. US East / Singapore).
3. In the project's **Connect** dialog copy the connection string:
   - e.g. `postgresql://user:password@ep-xxx-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require`
   - Prefer the **Pooled connection** (hostname contains `-pooler`) — more robust for serverless
   - The password is shown in full only once — copy it immediately

## Step 2: Paste the Connection String into the Desktop App

1. Open Zlog → Settings → **Database**.
2. Paste the `postgresql://...` connection string into **Database connection string**.
3. Click **Save** — the app restarts its bundled server with the new connection string; from then on all reads and writes go straight to Neon.
4. The database status shows **Connected to Neon** once it works.

## Verify & Day-to-Day

- The database status is visible in Settings: Local mode (no cloud database) / Connected to Neon / Cannot reach Neon.
- New machine: install Zlog → paste the same connection string → everything is restored.
- To confirm your data is in the cloud, open the **SQL Editor** in the Neon console and query the `posts` and `media` tables.
- Clear the connection string and save to switch back to local SQLite.

## Notes

- **Always online**: the desktop app talks to Neon directly with no local copy — you need a network connection to read or write.
- **The connection string contains a password**: it is stored only in your local config — don't share it.
- **Free tier**: Neon's free plan has storage and compute-hour limits; the console warns you before you'd hit them.
- **Existing local data**: local SQLite content is not copied into Neon automatically — once connected, the cloud database is the source of truth.

Next: [One-Click Deploy to Vercel](zlog-deployment-guide-vercel-en)

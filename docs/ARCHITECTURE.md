# How AFM Connect is built

```
 Staff (Microsoft 365 sign-in)                    Members (WhatsApp, phone calendar, website, social)
        │                                                   ▲                    │ JOIN / AMEN / PRAY / STOP
        ▼                                                   │                    ▼
 ┌──────────────────────── one container ────────────────────────────────────────────────────┐
 │  React back office  →  API (Fastify)  →  Publishing engine  →  Channel plug-ins ──────────┼──► WhatsApp Cloud API
 │                                    ▲         ▲                  (whatsapp, website,       │    WordPress REST API
 │                                    │         │                   facebook, instagram,     │    Meta Graph API
 │  Scheduler (every minute) ─────────┘         │                   telegram, email,         │    Telegram, SMTP
 │   • event reminders  • due posts  • retries  │                   youtube/tiktok/x =       │
 │   • memory verse import  • live alerts       │                   volunteer-assisted)      │
 │   • website clean-up                          │                                           │
 │  WhatsApp webhook  ───────────────────────────┘   /calendar/CODE.ics   /join/CODE   /media │
 └───────────────────────────────────────┬───────────────────────────────────────────────────┘
                                         ▼
                         PostgreSQL (the church's Azure server)
```

## Main ideas

- **One plan, every channel.** Events and posts are stored once; channel plug-ins turn them into the right shape
  for each platform (`server/lib/format.ts`).
- **Locations.** Every event, post, member and connection belongs to a location, or to "national" (`null`).
  Permissions are checked on the server (`server/auth.ts`, `can()`), and the screens mirror them.
- **Modules.** `location_modules` switches features per location. A post to a channel whose module is off is
  recorded as *skipped*.
- **Connections.** A location uses its own account for a channel, otherwise the national one
  (`server/services/connections.ts`). Secrets are AES-256-GCM encrypted (`server/lib/crypto.ts`).
- **Deliveries.** Each post × channel has one delivery row: `sent`, `manual` (volunteer task), `skipped` or
  `failed` (retried up to 3 times). Publishing is idempotent: a retry never re-sends a channel that succeeded.
- **The free WhatsApp window.** Members' `last_inbound_at` is updated on every message or button tap. Only members
  inside the 24-hour window are messaged (`server/lib/messaging.ts`), unless **Reach everyone** is on, which uses wording approved by Meta (`server/services/reach.ts`).
- **Coexistence safety.** The webhook only replies to keywords and button taps (`server/services/inbound.ts`).
- **Repeating events** use iCalendar RRULEs computed in local time, so 06:00 stays 06:00 across clock changes
  (`server/lib/recurrence.ts`, `server/lib/time.ts`).
- **Scheduler.** `server/services/worker.ts` runs every minute under a PostgreSQL advisory lock, so several
  containers can run safely. Each step is independent.

## Sermon clips

```
upload (browser → storage directly)  ─┐
direct link → fetch_source job       ─┴─▶ transcript (captions file, or transcribe job: ffmpeg → MP3 chunks → speech-to-text)
  ─▶ suggest job (Claude Opus 5.5 with structured output, or keyword method) ─▶ render_clip jobs (ffmpeg 1080×1920 + ASS captions)
  ─▶ pastor approves ─▶ post with video_file_id ─▶ channel plug-ins (WhatsApp video, Facebook /videos, Instagram Reels, Telegram, website)
```

- Jobs are rows in `jobs`, claimed with `FOR UPDATE SKIP LOCKED`, retried 3 times; they survive restarts.
- Files live in `server/storage.ts`: a local folder (Railway volume / Azure Files) or an S3-compatible bucket.
  `/files/:id` streams them with HTTP Range so browsers can seek and platforms can download.
- `MEDIA_BASE_URL` is the API server's own address (used for uploads, webhooks and platform downloads) when
  the screens are served from somewhere else (Vercel).

## Data model (main tables)

`locations` · `users` · `role_assignments` · `location_modules` · `audience_lists` · `events` · `reminder_runs` ·
`posts` · `deliveries` · `media` · `memory_verses` · `members` · `prayer_requests` · `inbound_messages` ·
`connections` · `settings` · `audit_log` · `files` · `sermons` · `sermon_clips` · `jobs`. See `db/migrations/001_init.sql`.

To change the database, add a new numbered file in `db/migrations/` (never edit an applied one). It runs
automatically on the next start.

## Adding a channel plug-in

1. Create `server/channels/<name>.ts` implementing `ChannelPlugin` (`server/channels/types.ts`):
   `configFields`, `secretFields`, `howToConnect`, `publish()` and optionally `test()`.
2. Add the key to `CHANNELS` in `server/lib/format.ts` and register it in `server/channels/index.ts`.
3. If it should be switchable per location, add a module in `server/data/seed-data.ts` and map it in
   `services/connections.ts`.
4. Add it to `POST_CHANNELS` in `web/src/pages/Posts.tsx`.
5. Write a test with a fake `fetch` (see `tests/api.test.ts`).

The Connections screen builds its form from the plug-in's field list automatically.

## Security notes

- Sign-in: Microsoft Entra ID (OpenID Connect), tokens verified against Microsoft's keys; only
  `@apostolicfaith.org.uk` accounts that an admin has added can sign in. Sessions are signed, HTTP-only cookies.
- Development sign-in is refused when `NODE_ENV=production`.
- WhatsApp webhooks are verified with the Meta app secret (HMAC-SHA256).
- Uploaded photos are re-encoded (removes GPS/EXIF data). Images are public by unguessable URL, because
  Instagram and Facebook must fetch them.
- Inputs are validated with zod; all SQL uses parameters.

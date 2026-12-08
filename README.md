# AFM Connect

**The communications back office for Apostolic Faith Mission UK.** One place to plan meetings and posts for
Bexley (Western Europe HQ), the churches, the UK groups and the European groups. Every reminder and post goes out
on time, by itself, to WhatsApp, phone calendars, the website and social media.

> *"Write the vision, and make it plain."* (Habakkuk 2:2)

## What it does

| Area | What staff and members get |
|---|---|
| **Schedule** | Events that happen once, daily, on weekdays, weekly, fortnightly, monthly ("first Sunday"), quarterly, yearly or on a custom rule. National events show in every location. Times stay right across the clock changes. |
| **Reminders** | Automatic reminders (1 week, 1 day, 1 hour, 30 minutes before…) on WhatsApp, Telegram, Facebook or email, with a **Join** button that sends the Zoom/YouTube link. |
| **Phone calendar** | A subscribe link per location (`/calendar/BEXLEY.ics`). Members' phones alert them before every meeting. Free. |
| **Free daily WhatsApp loop** | Messages go only to members who tapped in the last 24 hours, so WhatsApp charges nothing. Tapping **Amen** or **Join** keeps it going. |
| **Posts** | Write once, tick where it goes: website (WordPress), WhatsApp, Facebook, Instagram, Telegram, email, YouTube, TikTok, X. Schedule, approve, auto-remove from the website after the event. 16 ready-made templates for church programmes. |
| **Sermon clips** | Upload Sunday's sermon (or give a download link). AFM Connect gets the transcript (from YouTube captions or automatic speech-to-text), finds the strongest 30–60 second moments (Claude, or a free keyword method), and cuts vertical 1080×1920 clips with captions and a title. A pastor watches, edits the times, approves; clips go out one a day to WhatsApp, Facebook, Instagram Reels and Telegram, with YouTube Shorts and TikTok ready in the Outbox, each pointing to the full sermon. |
| **Memory verse** | Every week the Key Verse is read from the Sunday School lesson on apostolicfaith.org.uk, made into a branded card, approved by a pastor, and posted everywhere. |
| **"We're live" alerts** | Watches the website's live-stream status and alerts members the moment the webcast starts. |
| **Members & consent** | Members join by sending `JOIN BEXLEY` (or their location's code) on WhatsApp. `STOP` stops everything. Consent is recorded; members can be erased completely. |
| **Prayer requests** | Members send `PRAY …` on WhatsApp. Pastors see the requests privately. |
| **Outbox** | Platforms not yet connected or approved (e.g. TikTok) become a volunteer task: copy caption, download image, mark as posted. |
| **Locations & modules** | 18 locations from the website are pre-loaded. Each switches on only the features it's ready for. |
| **Staff & roles** | Sign in with the church Microsoft 365 account. Roles: national admin, location admin, pastor, media volunteer. |
| **Activity log** | Every change is recorded with who made it. |

It never auto-replies to ordinary conversations, because the WhatsApp number can be the pastor's own (Coexistence).
It only answers its keywords and button taps.

## Run it on your computer

Needs Node.js 20+, PostgreSQL 13+ and ffmpeg (for sermon clips).

```bash
cd Apostolic_faith_communication
npm install
cp .env.example .env            # then edit DATABASE_URL if needed
ADMIN_EMAIL=you@apostolicfaith.org.uk npm run seed
npm run dev                     # back office on http://localhost:5173
```

Sign in with the email you gave as `ADMIN_EMAIL` (development sign-in; production uses Microsoft).

Or with Docker: `docker compose up --build`, and open http://localhost:8080 (the `ADMIN_EMAIL` in `docker-compose.yml` is made admin at start-up).

## Checks

```bash
npm run check     # checks your settings and the database connection
npm run typecheck
npm test          # unit + integration tests (needs a test database; see tests/api.test.ts)
npm run build
```

GitHub runs the same checks on every change (`.github/workflows/ci.yml`).

## Documents

| For | Read |
|---|---|
| Volunteers, pastors and admins | [docs/USER-GUIDE.md](docs/USER-GUIDE.md) |
| Putting it live on Railway (+ Vercel) | [docs/DEPLOY-RAILWAY-VERCEL.md](docs/DEPLOY-RAILWAY-VERCEL.md) |
| Putting it live on Azure | [docs/DEPLOY-AZURE.md](docs/DEPLOY-AZURE.md) |
| Moving it from Railway/Vercel to the church | [docs/TRANSFER.md](docs/TRANSFER.md) |
| Connecting WhatsApp, the website and social media | [docs/CONNECTIONS.md](docs/CONNECTIONS.md) |
| Handing it over to the church | [docs/HANDOVER.md](docs/HANDOVER.md) |
| How it is built, and how to extend it | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| What to build next | [docs/ROADMAP.md](docs/ROADMAP.md) |

## Folder map

```
Apostolic_faith_communication/
  server/            API, sign-in, scheduler (Node.js + TypeScript)
    channels/        one plug-in per platform (WhatsApp, WordPress, Meta, Telegram, email, assisted)
    modules/         memory verse cards; sermons/ (captions, moment picking, ffmpeg clip cutting, speech-to-text)
    services/        publishing engine, WhatsApp inbound, scheduler, background jobs
    routes/          API endpoints
    lib/             repeat rules, time zones, calendar feed, formatting, encryption
  web/               the back office screens (React)
  db/migrations/     database changes, applied automatically at start-up
  tests/             automated tests
  docs/              guides
```

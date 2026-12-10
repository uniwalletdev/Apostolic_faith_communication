# Running AFM Connect on Railway (+ Vercel)

The quickest way to get AFM Connect live for a pilot, before handing it to the church
(see `TRANSFER.md`).

```
 Vercel  (optional)                     Railway
 ──────────────────                     ─────────────────────────────────────────────
 connect.apostolicfaith.org.uk  ──────▶  afm-connect service (Docker)
 back office screens                     API · scheduler · sermon-clip worker · ffmpeg
 forwards /api, /auth, /files…           │            │
                                         ▼            ▼
                                     PostgreSQL    Volume /data  (or an R2/S3 bucket)
```

- **Railway only** is the simplest: the container also serves the screens. Skip the Vercel section.
- **Vercel + Railway**: Vercel serves the screens on your domain and forwards API calls to Railway.
  Big sermon uploads go **straight to Railway** (Vercel has request size limits), and platforms
  (Instagram, Facebook, WhatsApp) download clips **from Railway**.

## 1. Railway

1. Create a project at railway.com → **Deploy from GitHub repo** → this repository.
2. In the service's **Settings**:
   - **Root Directory:** leave empty (Railway uses `railway.json` and the Dockerfile at the repo root).
   - **Networking → Generate Domain** (e.g. `afm-connect-production.up.railway.app`).
3. **+ New → Database → PostgreSQL** in the same project.
4. **+ New → Volume**, attach it to the service, mount path **`/data`** (sermon videos and clips live here).
   Pick a size for a few months of sermons (a 1-hour 1080p sermon is roughly 1–3 GB; clips are ~10 MB each).
5. Service **Variables** (use "Add Reference" for the database):

| Variable | Value |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `NODE_ENV` | `production` |
| `PUBLIC_BASE_URL` | the address people use: the Vercel domain, or the Railway domain if not using Vercel |
| `MEDIA_BASE_URL` | the **Railway** domain, e.g. `https://afm-connect-production.up.railway.app` |
| `SESSION_SECRET` | a long random string (`openssl rand -base64 48`) |
| `ENCRYPTION_KEY` | another long random string. **Keep a copy safe; never change it.** |
| `AUTH_MODE` | `entra` |
| `ENTRA_TENANT_ID` | the church tenant ID, or `organizations` (see step 3 below) |
| `ENTRA_CLIENT_ID` / `ENTRA_CLIENT_SECRET` | from the app registration |
| `ALLOWED_EMAIL_DOMAIN` | `apostolicfaith.org.uk` |
| `ADMIN_EMAIL` | your @apostolicfaith.org.uk address (any email in pilot mode): you become the first national admin |
| `STORAGE_DIR` | `/data/files` (already the default in the image) |
| `META_APP_ID` / `META_APP_SECRET` / `META_WHATSAPP_CONFIG_ID` | optional: one-click Facebook, Instagram and WhatsApp (see CONNECTIONS.md › One-time setup) |
| `ANTHROPIC_API_KEY` | optional: lets Claude pick sermon moments |
| `TRANSCRIBE_API_KEY` | optional: automatic transcripts (OpenAI); or upload YouTube captions instead |

6. Deploy. Database tables, the 18 locations and the `ADMIN_EMAIL` national admin are created automatically
   on start-up (no shell needed).
7. Check `https://<railway-domain>/health` returns `{"ok":true}`.

Keep **one** replica to start: video work runs inside it. If you later need more, run a second service from the
same repo with `RUN_JOBS=true`, set `RUN_JOBS=false` on the web service, and give both the same storage
(use the S3/R2 option below, because a Railway volume attaches to one service).

### Testing with any email (before Microsoft sign-in)

For a trial run with your own email address, before the church's Microsoft accounts are set up:

| Variable | Value |
|---|---|
| `AUTH_MODE` | `pilot` |
| `PILOT_PASSWORD` | a long random password, at least 16 characters (`openssl rand -base64 24`) |

Leave out the `ENTRA_*` variables. Set `ADMIN_EMAIL` to your own email (any domain), then sign in
with that email and the test password. Add other testers on the **Staff & roles** page with any email; they use the same
password. After 5 wrong attempts an email is locked for 15 minutes.

Use test data only in this mode: one shared password is weaker than Microsoft sign-in. Before real members,
switch to `AUTH_MODE=entra` (section 2) and delete `PILOT_PASSWORD`. Then add staff with their
`@apostolicfaith.org.uk` emails, because only those can sign in with Microsoft.

## 2. Microsoft sign-in

Staff sign in with their @apostolicfaith.org.uk Microsoft account.

1. In Azure (portal.azure.com → Microsoft Entra ID → **App registrations → New registration**).
   - If you have admin rights in the church's Microsoft 365: register it there,
     "Accounts in this organizational directory only", and set `ENTRA_TENANT_ID` to the church tenant ID.
   - If not yet: register it in **your own** Azure account with
     "Accounts in any organizational directory (multitenant)", and set `ENTRA_TENANT_ID=organizations`.
     Only `@apostolicfaith.org.uk` users that an admin has added in AFM Connect can get in.
     (Some organisations require an admin to approve new apps the first time.)
2. **Redirect URI (Web):** `https://<PUBLIC_BASE_URL>/auth/callback`.
3. **Certificates & secrets → New client secret** → `ENTRA_CLIENT_SECRET`. Note its expiry date.
4. Application (client) ID → `ENTRA_CLIENT_ID`.

## 3. Vercel (optional)

1. On your computer, point the front end at Railway and commit:
   ```bash
   cd Apostolic_faith_communication
   npm run vercel:api -- https://afm-connect-production.up.railway.app
   git commit -am "Point Vercel at the Railway API" && git push
   ```
2. vercel.com → **Add New → Project** → this repository → **Root Directory:** leave empty.
   Vercel reads `vercel.json` (build `npm run build:web`, output `dist/web`). No variables needed.
3. Add your domain (e.g. `connect.apostolicfaith.org.uk`) under **Domains**.
4. On Railway set `PUBLIC_BASE_URL` to that domain, and use it in the Entra redirect URI.

Sign-in cookies, the calendar feed and JOIN links all work through the Vercel domain.

## 4. Storage options

- **Railway volume** (default): simplest. Tied to one service.
- **S3-compatible bucket**, recommended once in production and **the easiest to hand over**: Cloudflare R2
  (no download fees), Backblaze B2 or AWS S3. Create the bucket **in a church-owned account**, then set
  `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
  Browsers upload straight to the bucket, so add a CORS rule on the bucket allowing `PUT` from your
  `PUBLIC_BASE_URL` with header `Content-Type`.

## 5. Webhooks and platform links

- WhatsApp webhook URL: `https://<MEDIA_BASE_URL>/webhooks/whatsapp` (shown on the Connections page).
- Clips are served to platforms from `https://<MEDIA_BASE_URL>/files/…`.

## 6. Costs (rough)

- Railway: usage-based; a small always-on service plus Postgres is typically around $5–$20 a month;
  video cutting adds CPU minutes on Sundays. Volume storage is billed per GB.
- Vercel: the free (Hobby) plan is for personal, non-commercial use; a church organisation should check
  Vercel's current plan terms, or simply use Railway alone.
- Claude (optional): one sermon transcript is roughly 10–20k tokens, a few cents per sermon on Claude Opus 5.5.
- Speech-to-text (optional): billed per audio minute by the provider.

Check each provider's current pricing; these change.

## 2. Microsoft sign-in

Staff sign in with their @apostolicfaith.org.uk Microsoft account.

1. In Azure (portal.azure.com → Microsoft Entra ID → **App registrations → New registration**).
   - If you have admin rights in the church's Microsoft 365: register it there,
     "Accounts in this organizational directory only", and set `ENTRA_TENANT_ID` to the church tenant ID.
   - If not yet: register it in **your own** Azure account with
     "Accounts in any organizational directory (multitenant)", and set `ENTRA_TENANT_ID=organizations`.
     Only `@apostolicfaith.org.uk` users that an admin has added in AFM Connect can get in.
     (Some organisations require an admin to approve new apps the first time.)
2. **Redirect URI (Web):** `https://<PUBLIC_BASE_URL>/auth/callback`.
3. **Certificates & secrets → New client secret** → `ENTRA_CLIENT_SECRET`. Note its expiry date.
4. Application (client) ID → `ENTRA_CLIENT_ID`.

## 3. Vercel (optional)

1. On your computer, point the front end at Railway and commit:
   ```bash
   cd Apostolic_faith_communication
   npm run vercel:api -- https://afm-connect-production.up.railway.app
   git commit -am "Point Vercel at the Railway API" && git push
   ```
2. vercel.com → **Add New → Project** → this repository → **Root Directory:** leave empty.
   Vercel reads `vercel.json` (build `npm run build:web`, output `dist/web`). No variables needed.
3. Add your domain (e.g. `connect.apostolicfaith.org.uk`) under **Domains**.
4. On Railway set `PUBLIC_BASE_URL` to that domain, and use it in the Entra redirect URI.

Sign-in cookies, the calendar feed and JOIN links all work through the Vercel domain.

## 4. Storage options

- **Railway volume** (default): simplest. Tied to one service.
- **S3-compatible bucket**, recommended once in production and **the easiest to hand over**: Cloudflare R2
  (no download fees), Backblaze B2 or AWS S3. Create the bucket **in a church-owned account**, then set
  `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
  Browsers upload straight to the bucket, so add a CORS rule on the bucket allowing `PUT` from your
  `PUBLIC_BASE_URL` with header `Content-Type`.

## 5. Webhooks and platform links

- WhatsApp webhook URL: `https://<MEDIA_BASE_URL>/webhooks/whatsapp` (shown on the Connections page).
- Clips are served to platforms from `https://<MEDIA_BASE_URL>/files/…`.

## 6. Costs (rough)

- Railway: usage-based; a small always-on service plus Postgres is typically around $5–$20 a month;
  video cutting adds CPU minutes on Sundays. Volume storage is billed per GB.
- Vercel: the free (Hobby) plan is for personal, non-commercial use; a church organisation should check
  Vercel's current plan terms, or simply use Railway alone.
- Claude (optional): one sermon transcript is roughly 10–20k tokens, a few cents per sermon on Claude Opus 5.5.
- Speech-to-text (optional): billed per audio minute by the provider.

Check each provider's current pricing; these change.

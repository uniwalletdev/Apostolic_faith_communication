# Connecting the church's accounts

Every account must be **owned by the church** (church Meta Business portfolio, church Google account,
church Zoom account, church WordPress site), with **two admins each** and two-step sign-in.
In AFM Connect go to **Connections**, choose *National / shared* or a location and press **Connect**.
A short guide walks through each one; nobody needs to copy IDs or tokens:

| Platform | What the person connecting does |
|---|---|
| Facebook + Instagram | **Continue with Facebook**, tick the church Page, choose it in AFM Connect. Instagram comes with it. |
| WhatsApp | **Connect WhatsApp**, sign in to Meta, scan a QR code with the WhatsApp Business app (or verify a new number). |
| Website | Type the address, sign in to WordPress, press **Yes, I approve**. |
| Telegram | Make a bot with @BotFather, paste its token, add the bot to the channel; AFM Connect finds the channel. |
| Email | Pick Microsoft 365 or Gmail, enter the address and password. AFM Connect signs in to check. |

Each guide also has **Enter details by hand** (the older method below) for unusual set-ups.
Secrets are encrypted and never shown again.

Apply for the platform approvals in the first week: they take the longest.

## One-time setup: the church's Meta app (turns on one-click Facebook, Instagram and WhatsApp)

Done once by whoever installs AFM Connect. After this every location connects with one click.

1. Sign in at **developers.facebook.com** with an admin of the church's Meta Business portfolio.
   **Create app › Other › Business**, and choose the church business portfolio as the owner.
2. **App settings › Basic:** add the App domain shown at the bottom of the Connections page (your
   `PUBLIC_BASE_URL` host), a privacy policy URL, and copy the **App ID** and **App secret**.
3. **Add product › Facebook Login for Business › Settings:** under *Valid OAuth Redirect URIs* paste
   `https://<PUBLIC_BASE_URL>/api/connect/meta/callback` (also shown on the Connections page).
4. **Add product › WhatsApp.** Then **WhatsApp › Embedded Signup › Create configuration**, tick
   WhatsApp Cloud API (and *WhatsApp Business app onboarding* for Coexistence), and copy the **Configuration ID**.
5. On the AFM Connect **Connections** page (signed in as a national admin), open *Turn on one-click Facebook,
   Instagram and WhatsApp* and paste the App ID, App secret and Configuration ID, then **Save and check**.
   AFM Connect checks the ID and secret with Meta before saving; the secret is stored encrypted. No redeploy needed.
   (Setting `META_APP_ID`, `META_APP_SECRET`, `META_WHATSAPP_CONFIG_ID` in Railway still works; keys saved on the page win.)
6. **App Review:** request Advanced Access for `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`,
   `business_management`, `instagram_basic`, `instagram_content_publish`, `whatsapp_business_management` and
   `whatsapp_business_messaging`, and complete **Business verification**. Until approved, only people with a role
   on the app (admins, developers, testers) can use the one-click buttons, which is enough to connect the
   church's own accounts.

AFM Connect sets the WhatsApp webhook on the app automatically when a number is connected.
If that fails (shown on the WhatsApp card), set it by hand: callback `https://<MEDIA_BASE_URL>/webhooks/whatsapp`,
field **messages**.

## Entering details by hand

## Website (WordPress): apostolicfaith.org.uk

No plugin needed; WordPress has a built-in API.

1. In WordPress admin, **Users → Add New**: username `afm-connect`, role **Editor**, a church email address.
2. Open that user's profile, scroll to **Application Passwords**, name it "AFM Connect", click **Add**, and copy
   the password (shown once).
3. In AFM Connect: site address `https://apostolicfaith.org.uk`, username `afm-connect`, the application password.
   Optionally the category ID for News & Updates (**Posts → Categories**, hover the category: `tag_ID=` in the link).

Posts appear as WordPress posts with the image as the featured image. Posts with an end date are set back to
draft after that date.

*Note:* the site's REST API is public and also lists an "MCP" route. Ask whoever runs the website to confirm it is
intended and restricted to logged-in administrators.

## WhatsApp (Meta Cloud API, keeping the pastor's number with Coexistence)

1. Create a **Meta Business portfolio** for the church and complete **Business Verification**.
2. At developers.facebook.com create an app (type Business) and add **WhatsApp**.
3. Connect the number with **Embedded Signup → "Connect your existing WhatsApp Business app"** (Coexistence).
   The pastor's phone must use the **WhatsApp Business app**, kept up to date. Choose **not** to share chat history.
   (If the app is not a Tech Provider, an official Meta partner can do this step.)
4. In Business Settings create a **System User**. Under **Assign assets** give it the church app and the
   WhatsApp account (full control), then generate a **permanent token** with `whatsapp_business_messaging` and
   `whatsapp_business_management`. The system user, app and number must be in the same Meta business, or Meta
   answers "Object with ID ... does not exist, cannot be loaded due to missing permissions".
5. In AFM Connect enter just two things: the **Phone number ID** (WhatsApp Manager → Phone numbers, under the
   number) and the **token**, then **Save and check**. AFM Connect reads the number and name from Meta, makes a
   verify token, and, when the Meta app keys are saved on the Connections page, fills in the App secret and sets the
   webhook itself. Without saved Meta app keys, also enter the App secret and set the webhook as AFM Connect shows.
6. Send `JOIN BEXLEY` from your phone to test.

**Who receives messages.** WhatsApp only allows free wording to people who wrote in the last 24 hours. To reach everyone
else who agreed to messages, press **Reach everyone** on the WhatsApp card, send the wording to Meta for approval, and
tick the box once it is approved. Meta charges per message for these, and since 1 October 2026 also for messages inside
the 24 hours, so add a payment method in WhatsApp Manager.

## Facebook Page and Instagram

1. Switch each Instagram account to a **Business** account and link it to the church Facebook Page.
2. In the same Meta app add **Facebook Login for Business** and the Instagram API.
3. Request **Advanced Access** (App Review) for `pages_manage_posts`, `pages_read_engagement`,
   `instagram_basic`, `instagram_content_publish`.
4. Generate a long-lived **Page access token** (Graph API Explorer → your Page → exchange for long-lived token).
5. Facebook: Page ID + Page token. Instagram: Instagram business account ID (Graph API: `/{page-id}?fields=instagram_business_account`) + the same token.

Images must be reachable on the internet: AFM Connect serves them at `/media/...` on its public address.

## Telegram (free, optional)

1. In Telegram message **@BotFather**, send `/newbot`, copy the token.
2. Create a channel (e.g. *AFM UK*), add the bot as an administrator.
3. In AFM Connect: channel `@yourchannel` and the bot token.

## Email (optional)

Use a Microsoft 365 shared mailbox with **Authenticated SMTP** enabled (Microsoft 365 admin → user → Mail → Manage
email apps), server `smtp.office365.com`, port `587`. Send to a **distribution group** so membership is managed in
Microsoft 365.

## YouTube, TikTok, X

Staff press **Connect** and sign in to the church account. AFM Connect keeps an encrypted refresh token and gets a
fresh access token each time it posts. Each platform needs one developer app, made once. The exact redirect address
is shown on the Connections page (press Connect on the card). A national admin then pastes the app's client ID and
secret into the same dialog (stored encrypted), or sets the Railway variables below instead.

| Platform | Where | What to do | Railway variables |
|---|---|---|---|
| YouTube | console.cloud.google.com | New project › enable **YouTube Data API v3** › OAuth consent screen (External) › Credentials › **OAuth client ID** (Web application), redirect `https://<PUBLIC_BASE_URL>/api/connect/youtube/callback` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| TikTok | developers.tiktok.com | Create app › add **Login Kit** and **Content Posting API** › redirect `https://<PUBLIC_BASE_URL>/api/connect/tiktok/callback` › scopes `user.info.basic`, `video.upload` | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` |
| X | developer.x.com | Project › App › **User authentication settings**: OAuth 2.0, Web App, Read and write, callback `https://<PUBLIC_BASE_URL>/api/connect/x/callback` | `X_CLIENT_ID`, `X_CLIENT_SECRET` |

What happens until each platform approves the app:

- **YouTube** uploads work straight away, but Google keeps them **private** until the app passes the YouTube API
  audit. Publish them from YouTube Studio meanwhile.
- **TikTok** clips go to the church account's **TikTok inbox**; tap the notification in the TikTok app to post.
  After TikTok's Content Posting audit, add the `video.publish` scope, set the connection's mode to `direct` and press Connect again to post automatically.
- **X** posts work on the free API plan, which allows a limited number of posts a month.

YouTube and TikTok only take videos (sermon clips). Text and picture posts for them are left in the Outbox.

## Phone calendars and "We're live"

No connection needed. The calendar link is `https://<address>/calendar/<CODE>.ics`. Live alerts read the website's
existing `/wp-json/afm/v1/live` status endpoint.

# Connecting the church's accounts

Every account must be **owned by the church** (church Meta Business portfolio, church Google account,
church Zoom account, church WordPress site), with **two admins each** and two-step sign-in.
In AFM Connect go to **Connections**, choose *National / shared* or a location, click **Connect**, paste the
details, **Save**, then **Test**. Secrets are encrypted and never shown again.

Apply for the platform approvals in the first week: they take the longest.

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
4. In Business Settings create a **System User** with full control of the WhatsApp account and generate a
   **permanent token** with `whatsapp_business_messaging` and `whatsapp_business_management`.
5. In AFM Connect enter: Phone number ID, the WhatsApp number (e.g. `447868630451`), the token, the **App secret**
   (App settings → Basic) and a **verify token** (any phrase you choose).
6. In the Meta app → WhatsApp → Configuration: Callback URL `https://<AFM Connect address>/webhooks/whatsapp`,
   the same verify token, then subscribe to **messages**.
7. Send `JOIN BEXLEY` from your phone to test.

AFM Connect only sends inside the free 24-hour window. Paid "template" messages are not used, so there are no
WhatsApp charges.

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

These are **volunteer-assisted** for now: AFM Connect prepares the caption and image and puts them in the Outbox.

- **YouTube** automatic uploads need Google to verify the church's Google Cloud app (YouTube Data API audit).
- **TikTok** automatic posting needs TikTok to audit the app (Content Posting API).
- **X** automatic posting needs a paid API plan.

When approvals arrive, each becomes a plug-in like the others (see `ARCHITECTURE.md`).

## Phone calendars and "We're live"

No connection needed. The calendar link is `https://<address>/calendar/<CODE>.ics`. Live alerts read the website's
existing `/wp-json/afm/v1/live` status endpoint.

# Transferring AFM Connect to the church

AFM Connect is plain PostgreSQL + files + one container, so it can move from your
Railway/Vercel pilot to church ownership (church Railway team, or the church's Azure)
without changing any code.

## What has to move

| Piece | How to move it |
|---|---|
| Code | Transfer the GitHub repository to the church's GitHub organisation (Settings → Transfer), or push this repository to a church repository. |
| Database | `pg_dump` from Railway, `pg_restore` into the new server (below). |
| Files (sermon videos, clips) | Copy the storage folder or bucket (below). |
| `ENCRYPTION_KEY` | **Must move with the database**: it unlocks the stored platform tokens. |
| Accounts (Meta, Google, Zoom, WordPress, Telegram) | Already church-owned (see `CONNECTIONS.md`); nothing moves. Rotate tokens afterwards. |
| Entra app registration | Create one in the church tenant, switch `ENTRA_TENANT_ID` to the church tenant ID, delete yours. |

## Option A: hand the Railway project to the church

Railway lets you move a project to another workspace/team (project **Settings**). Invite the church's
technical owner, move the project to the church's team, and have them add a payment method. Nothing else
changes. Then rotate secrets (`HANDOVER.md` § 2).

Do the same for Vercel (project **Settings → Transfer**), or drop Vercel and use the Railway domain.

## Option B: move to the church's Azure

1. **Database**
   ```bash
   # from your computer, with the Railway Postgres public URL
   pg_dump --format=custom --no-owner "$RAILWAY_DATABASE_URL" > afm_connect.dump
   pg_restore --no-owner --dbname "$AZURE_DATABASE_URL" afm_connect.dump
   ```
2. **Files**
   - From an S3/R2 bucket: nothing to copy if the bucket is church-owned; otherwise `rclone sync` to the
     new bucket.
   - From a Railway volume: open the service shell and pack the files, or temporarily switch the service to
     `STORAGE_DRIVER=s3` after copying them up with `rclone`. On Azure, mount an Azure Files share at
     `/data` (local driver) or use an S3-compatible bucket.
3. **Container**: follow `DEPLOY-AZURE.md`, reusing the same `ENCRYPTION_KEY`.
4. **Switch over**: point the domain at the new deployment, update `PUBLIC_BASE_URL` / `MEDIA_BASE_URL`,
   the Entra redirect URI and the WhatsApp webhook URL in the Meta app.
5. Check `/health`, sign in, open a sermon and play a clip, send a test post.
6. Delete the Railway project once the church is happy.

**Tip:** if you know a transfer is coming, store files in a **church-owned R2/S3 bucket from day one**:
then only the database moves.

## Afterwards

Follow `HANDOVER.md` for the ownership checklist and the secrets to rotate.

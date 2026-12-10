# Putting AFM Connect live on Azure

AFM Connect is **one container** plus **one PostgreSQL database**. It uses the church's existing
Azure Database for PostgreSQL and Microsoft 365 sign-in. Everything is created in the church's Azure subscription.

## 1. Database (the church's Azure PostgreSQL)

1. In the Azure portal open the PostgreSQL server and check its type. It should say
   **Azure Database for PostgreSQL flexible server** (the older "single server" is being retired; move to flexible
   server first if needed). PostgreSQL 13 or newer.
2. Create a **separate database** `afm_connect` on that server, and a login used only by AFM Connect:
   ```sql
   create database afm_connect;
   create user afm_connect with password '<long random password>';
   grant all privileges on database afm_connect to afm_connect;
   \c afm_connect
   grant all on schema public to afm_connect;
   ```
   AFM Connect never touches other databases on the server. It needs no extensions.
3. Networking: allow the Container App to reach the server (same virtual network, or the server's firewall rule
   "Allow Azure services"). Keep SSL required.
4. Backups: confirm automated backups are on (7–35 days), ideally with geo-redundant backup.

Connection string (store in Key Vault):
`postgres://afm_connect:<password>@<server>.postgres.database.azure.com:5432/afm_connect?sslmode=require`
and set `DATABASE_SSL=true`.

## 2. Microsoft sign-in (Entra ID app registration)

1. Microsoft Entra admin centre → **App registrations → New registration**: name *AFM Connect*,
   "Accounts in this organizational directory only".
2. Redirect URI (Web): `https://connect.apostolicfaith.org.uk/auth/callback` (use your chosen address).
3. **Certificates & secrets → New client secret.** Copy it (store in Key Vault). Note the expiry date: renew it
   before it expires.
4. Note the **Directory (tenant) ID** and **Application (client) ID**.

## 3. Key Vault secrets

Create a Key Vault (or use the church's) and add:

| Secret | Value |
|---|---|
| `database-url` | the connection string above |
| `session-secret` | a long random string (e.g. `openssl rand -base64 48`) |
| `encryption-key` | another long random string. **Never lose or change it**: it unlocks the stored platform tokens. |
| `entra-client-secret` | from step 2 |

## 4. The container (Azure Container Apps)

1. Build the image from `afm-connect/Dockerfile` and push it to an **Azure Container Registry**
   (`az acr build --registry <acr> --image afm-connect:1 afm-connect`).
2. Create a **Container App** from that image: port **8080**, ingress **external**, **min replicas 1**
   (the scheduler must always be running), max replicas 2. Running more than one copy is safe: a database lock
   makes sure only one runs the scheduler at a time.
3. Give the Container App a **managed identity** with access to the Key Vault, and reference the secrets.
4. Environment variables:

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `PUBLIC_BASE_URL` | `https://connect.apostolicfaith.org.uk` |
| `DATABASE_URL` | secret `database-url` |
| `DATABASE_SSL` | `true` |
| `SESSION_SECRET` | secret `session-secret` |
| `ENCRYPTION_KEY` | secret `encryption-key` |
| `AUTH_MODE` | `entra` |
| `ENTRA_TENANT_ID` / `ENTRA_CLIENT_ID` | from step 2 |
| `ENTRA_CLIENT_SECRET` | secret `entra-client-secret` |
| `ALLOWED_EMAIL_DOMAIN` | `apostolicfaith.org.uk` |

5. **Custom domain:** add `connect.apostolicfaith.org.uk` with a free managed certificate (needs a CNAME and TXT
   record at the domain's DNS provider).

Azure App Service (Linux, container) works the same way if the church prefers it: set "Always On".

## 5. First run

The database tables are created automatically when the container starts. Then add the starting data and the
first national admin, once, from the Container App's **Console**:

```bash
ADMIN_EMAIL=firstname.lastname@apostolicfaith.org.uk node dist/server/cli.js seed
```

Sign in at the address, then add other staff under **Staff & roles**, and connect the accounts
(see `CONNECTIONS.md`).

## 6. Updates

Build a new image tag and point the Container App at it. Database changes in `db/migrations` apply automatically
on start-up. Tests must pass on GitHub first (`.github/workflows/afm-connect.yml`).

## 7. Monitoring

- Health check: `GET /health` returns `{"ok":true}`.
- Logs: Container App → **Log stream** / Log Analytics. Search for `scheduler` and `delivery failed`.
- Set an Azure alert if the health check fails or the container restarts repeatedly.

## Rough monthly cost

- Container App (1 small replica, always on): roughly £10–£25.
- Database: no extra cost if it shares the church's existing server.
- Key Vault, registry: a few pounds.
- WhatsApp: £0 (only the free 24-hour window is used).

Microsoft offers charity grants and discounts (Microsoft for Nonprofits). Check the current offer.

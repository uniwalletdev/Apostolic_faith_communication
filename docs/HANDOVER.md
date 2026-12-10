# Handing AFM Connect over to the church

AFM Connect is built so the church can own and run it completely. Use this checklist when handing over.

## 1. Ownership checklist

| Item | Should be owned by | Done |
|---|---|---|
| Source code (GitHub repository) | Church GitHub organisation (transfer the repo, or move `afm-connect/` into a church repo) | ☐ |
| Azure subscription, Container App, registry, Key Vault | Church Azure tenant | ☐ |
| PostgreSQL database `afm_connect` | Church Azure PostgreSQL server | ☐ |
| Entra app registration "AFM Connect" | Church Microsoft 365 tenant | ☐ |
| Domain `connect.apostolicfaith.org.uk` | Church DNS | ☐ |
| Meta Business portfolio, WhatsApp account, Meta app | Church (two admins, 2-step sign-in) | ☐ |
| Facebook Page, Instagram accounts | Church Business portfolio | ☐ |
| Google account / YouTube channel and any Google Cloud project | Church Google account | ☐ |
| WordPress user `afm-connect` | Church website | ☐ |
| Telegram bot and channel (if used) | Church Telegram account | ☐ |
| At least two national admins in AFM Connect | Named church staff | ☐ |

## 2. Secrets to rotate at handover

After handover, the church should replace every secret the builder has seen:

1. **Entra client secret:** create a new one, update Key Vault, delete the old one.
2. **Database password:** `alter user afm_connect with password '…'`, update Key Vault.
3. **Session secret:** change in Key Vault (everyone is signed out once).
4. **Platform tokens:** regenerate the WhatsApp System User token, Page tokens, WordPress application password and
   Telegram bot token, then re-enter them under **Connections** (blank fields keep the old value).
5. Remove the builder's access from Azure, Meta, Google, WordPress and **Staff & roles**.

**Do not change `ENCRYPTION_KEY`** unless you re-enter every connection afterwards: it decrypts the stored tokens.

## 3. Running it day to day

| Task | How |
|---|---|
| Add staff | **Staff & roles → Add person** (their @apostolicfaith.org.uk email) |
| Someone leaves | Untick "Can sign in". Disabling their Microsoft account also blocks them. |
| New branch or group | **Locations → Add location** (national admin), then **Modules** |
| A platform stops posting | **Connections → Test**, then **Update** with a fresh token |
| Member asks to be removed | **Members → bin icon** (erases everything about them) |
| Restore after a problem | Azure PostgreSQL point-in-time restore to a new server, then point `DATABASE_URL` at it |

## 4. Data protection (UK GDPR)

A list of church members reveals religious belief, which is **special category data**.

- Lawful basis: explicit consent (members send JOIN; staff record consent when adding someone).
- Only admins and pastors of a location see its members; media volunteers cannot.
- Every change is in the activity log. Members can opt out (STOP) or be erased.
- Data stays in the church's Azure database in a UK/EU region.
- **Recommended:** a short Data Protection Impact Assessment (DPIA), and a line in the church privacy policy
  explaining WhatsApp reminders, what is stored and how to stop.
- Suggested retention: delete inbound WhatsApp message logs after 12 months and closed prayer requests after
  6 months (see ROADMAP for an automatic clean-up).

## 5. Support

- How it works and how to extend it: `ARCHITECTURE.md`
- Deployment: `DEPLOY-AZURE.md`
- Any developer familiar with Node.js, TypeScript, React and PostgreSQL can maintain it. The automated tests
  (`npm test`) show whether a change breaks anything.

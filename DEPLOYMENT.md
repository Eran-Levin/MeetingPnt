# Deployment cookbook

Live: portal `https://app.meetingpnt.com` · API `https://api.meetingpnt.com` · DB Neon · Android via EAS.

`Me` = Eran (dashboards, phone, anything interactive or credentialed). `Claude` = agent (repo, shell,
verification).

---

## Release flow — two developers, test before production

Staging is a second, separate copy of the whole system (own API, database, portal and phone-app
channel), so a change is tried there before it can touch real users. See "Environments" below for
the addresses.

| Step | What |
|---|---|
| 1 | One developer starts the change on **a branch off `master`**. Never push work in progress straight to `staging` — two people's unfinished changes would end up mixed together there |
| 2 | Check it before merging: `npm run typecheck` (and `npm run typecheck -w mobile` + `npx expo export --platform android` if `mobile/` changed). Run `npm run build:shared` first if `shared/` changed |
| 3 | Merge the branch into **`staging`**. Render redeploys the staging API (~5 min) and Cloudflare builds the staging portal |
| 4 | **Test on staging.** `npm run wake` first (free servers sleep). Portal: the Cloudflare preview of `staging`. Phone: `cd mobile && npx eas-cli@latest update --channel staging --message "<what>"`, then reopen the app twice. Use fake data |
| 5 | Works → merge to **`master`**; the server and portal deploy on their own (~5 min). Phone-app changes then go out with `npm run update:mobile` (from `master`; it publishes to the `preview` channel — the installed app that talks to production) |
| 6 | Broken → fix on the branch and merge to `staging` again. Production never saw it |

**Database changes:** each environment has its own database, so a migration is applied to staging
first (`prisma migrate deploy` against the staging connection string), checked, and only then
applied to production.

**Trying a UI or flow change from your own PC:** see "Test a branch on your PC" below.

Staging and production share Render's free 750 hours a month, so don't leave either awake on a
schedule.

---

## Test a branch on your PC (UI and flow changes, against staging)

For a branch that changes only how things look or flow. The app code runs on your PC; the API and
database are staging in the cloud, so no Docker, no `dev:backend`. If the branch changes the API or
the database, merge it to `staging` first instead (see "Release flow").

**One-time setup**

| # | What |
|---|---|
| 1 | Android Studio → Device Manager → create a Pixel with the latest recommended system image |
| 2 | `mobile/.env.local` (gitignored; Expo loads it over `mobile/.env`): `EXPO_PUBLIC_API_BASE_URL` and `EXPO_PUBLIC_SOCKET_URL` both `https://meetingpnt-api-staging.onrender.com` |
| 3 | `portal/.env.local` (gitignored; Vite loads it over `portal/.env`): `VITE_API_BASE_URL` and `VITE_SOCKET_URL`, same address |
| 4 | Render → staging API → Environment: `CORS_ORIGINS` must include `http://localhost:5173`, comma-separated, **with** `http://` and no trailing slash. Without it, portal login fails with a CORS error. Check: `curl -si -X OPTIONS <staging>/health -H "Origin: http://localhost:5173" -H "Access-Control-Request-Method: GET"` shows `access-control-allow-origin` |

Delete a `.env.local` to point that app back at a local backend.

**Each time**

```bash
git checkout <branch>
npm run wake                              # wakes production and staging (free servers sleep)
cd mobile && npx expo start --go --android -c    # start the emulator first
npm run dev:portal                        # in another terminal; http://localhost:5173
```

- Log in with a real staging account (staging's database started as a copy of production's); create
  only fake data.
- `--go` is needed because the project has a development client and Expo would otherwise look for a
  dev build on the emulator. Expo Go has no push notifications and no native code beyond its own.
- Restart with `-c` after changing a `.env.local` (values are baked in at bundle time) or after
  switching branches.
- This runs the branch's UI against the code staging is *running*. If the branch needs a new
  endpoint or column, staging won't have it until the branch is merged there.

**Neon:** the `staging` branch must have Auto Delete set to Never.

---

## Testing day to day — start here

> This section describes testing against **production** from the `preview` app. For anything that
> should be tried before real users see it, use the release flow above.

Everything runs in the cloud. Your phone needs nothing on your laptop: no backend, no Metro, no
Wi-Fi address, no Docker.

| Step | What | Who |
|---|---|---|
| 1 | Install the **`preview`** app on the phone — once. The link is on the build page at expo.dev (Builds → the latest `preview` build → Install). Anyone you send it to can install it too | Me |
| 2 | Open the app and test. It talks to `api.meetingpnt.com`, which stays up by itself. The first request after a quiet spell takes up to a minute (free tier) — `npm run wake` wakes it | Me |
| 3 | Tell Claude what's wrong | Me |
| 4 | **Server or portal fix:** merged to `master`, live in ~5 minutes on its own | Claude |
| 5 | **Phone-app fix:** `npm run update:mobile -- "what changed"`, from `master`. Reopen the app **twice** on the phone | Claude + Me |

A new APK is only needed when a native dependency, a config plugin or native settings change — rare.
Then: bump `version` in `mobile/app.json` and run
`cd mobile && npx eas-cli@latest build -p android --profile preview --non-interactive --no-wait`.

`update:mobile` refuses to run from any branch but `master`, with uncommitted changes, or when the
phone app doesn't typecheck — phones should only ever get what is deployed. It always uses the server
address from the `preview` profile in `mobile/eas.json`, never `mobile/.env` (an update is compiled on
this machine and would otherwise carry the local `http://192.168…` address, which a release build
refuses to call), and it refuses to publish if the bundle doesn't contain that address.

The `preview` build and the `development` build share one app identity, so only one can be on a
phone at a time. Use `preview`. The development build is for editing the app with instant reload
(Metro, a local backend and a Wi-Fi address kept up to date) and is not part of testing.

---

## Before any push

| # | Action | Who |
|---|---|---|
| 1 | `npm run build:shared` — only if `shared/` changed | Claude |
| 2 | `npm run typecheck` | Claude |
| 3 | `npm run typecheck -w mobile` — only if `mobile/` changed | Claude |
| 4 | `cd mobile && npx expo export --platform android` — only if `mobile/` changed | Claude |
| 5 | Commit and push to `master` | Claude (ask first) |

---

## Backend change

| # | Action | Who |
|---|---|---|
| 1 | Steps above | Claude |
| 2 | Wait for Render auto-deploy (~4–6 min) | — |
| 3 | Check the Render deploy log | Me |
| 4 | Verify `GET /health` returns `{"status":"ok"}` | Claude |
| 5 | Verify a real login returns 200 | Claude |

## Backend change that touches `schema.prisma`

| # | Action | Who |
|---|---|---|
| 1 | Write the migration SQL by hand under `backend/prisma/migrations/<timestamp>_<name>/` | Claude |
| 2 | Apply locally: `npm run db:up`, then `cd backend && npx prisma migrate deploy` | Claude |
| 3 | Stop the backend dev server, then `npm run prisma:generate -w backend` | Claude |
| 4 | Commit migration + schema together, push | Claude (ask first) |
| 5 | Confirm the migration name appears in the Render boot log | Me |
| 6 | Verify `/health` and a login | Claude |

## Portal change

| # | Action | Who |
|---|---|---|
| 1 | Steps in "Before any push" | Claude |
| 2 | Wait for the Cloudflare Workers build | — |
| 3 | Hard-refresh `app.meetingpnt.com` (Ctrl+Shift+R) | Me |
| 4 | Verify page loads, deep link resolves, CORS preflight passes | Claude |

## Mobile change

| # | Action | Who |
|---|---|---|
| 1 | Steps in "Before any push" | Claude |
| 2 | `cd mobile && npx eas-cli@latest build -p android --profile preview` | Claude |
| 3 | Wait for the free-tier queue (hours) | — |
| 4 | Fetch the APK URL: `npx eas-cli@latest build:list --platform android --limit 1` | Claude |
| 5 | Open the APK link on the phone, install over the existing app | Me |
| 6 | Grant notification permission if prompted | Me |

## Testing on a phone against the local backend

The `preview` APK cannot do this. It is a release build: the JavaScript is compiled in and
`https://api.meetingpnt.com` is baked into it, so it always runs its own code against production.
Pointing it at a local machine is not a configuration problem, it is impossible. A client asked for
a bundle it cannot fetch reports **"Failed to download remote update"**.

Use a **development build** instead — built once from the `development` profile, it loads its
JavaScript from Metro on your machine and supports push, which Expo Go does not (Android remote
push was dropped there in SDK 53).

| # | Action | Who |
|---|---|---|
| 1 | `cd mobile && npx eas-cli@latest build -p android --profile development --non-interactive --no-wait` | Claude |
| 2 | Install the APK — a one-off, not repeated per code change | Me |
| 3 | Set `EXPO_PUBLIC_API_BASE_URL` / `EXPO_PUBLIC_SOCKET_URL` in `mobile/.env` and `BACKEND_PUBLIC_URL` in `backend/.env` to the machine's current LAN IP | Me |
| 4 | `npm run dev:backend`, then `cd mobile && npx expo start -c` | Claude |
| 5 | Open the dev build on the phone; it connects to Metro over the LAN | Me |

Rebuild only when native dependencies change. Ordinary JS edits reload from Metro.

The `development` profile deliberately sets **no** `EXPO_PUBLIC_API_BASE_URL`. `EXPO_PUBLIC_*` is
inlined by whichever bundler produces the JavaScript, and for a development build that is local
Metro reading `mobile/.env` — so a value here would never reach the app while looking like it
governs the thing. It previously held a LAN address that had long since gone stale.

## Env var change — Render

| # | Action | Who |
|---|---|---|
| 1 | Render → service → Environment → edit → Save | Me |
| 2 | Wait for the automatic redeploy | — |
| 3 | Verify the affected behaviour | Claude |

## Turn on event reminders

| # | Action | Who |
|---|---|---|
| 1 | Render → production API → Environment: `EVENT_REMINDERS=on`. Leave it unset on staging except while testing: that database started with production's push tokens | Me |
| 2 | Boot log says `[reminders] on` | Me |
| 3 | The server is woken hourly by `.github/workflows/wake-for-reminders.yml` (GitHub Actions, at :55, free for a public repo). It starts running once merged to `master`; check Actions → "Wake API for reminders" shows hourly runs. GitHub turns scheduled workflows off after 60 days without repository activity — re-enable it there if it stops. This is the one exception to "nothing is pinged on a schedule": about 16 minutes awake per call, so up to ~200 of the shared 750 hours a month. Never more often than hourly | Claude |

With an hourly wake, the evening reminder goes between 19:00 and 20:00, and the two-hour one between
two hours and one hour before. It is a stopgap for the free tier; a server that stays awake makes the wake unnecessary.

## Env var change — Cloudflare (`VITE_*`)

| # | Action | Who |
|---|---|---|
| 1 | Cloudflare → Worker → Settings → Variables → edit | Me |
| 2 | Trigger **Retry deployment** on the latest build — values are baked at build time | Me |
| 3 | Verify the portal picks up the new value | Claude |

## Public site on `www.meetingpnt.com`

One build serves both: on a host starting `www.` the portal shows only the landing page (and
sends a signed-in visitor on to the app); anywhere else it is the app, and a signed-out visitor
at `/` is sent to the public site. Set once, in this order:

| # | Action | Who |
|---|---|---|
| 1 | Cloudflare → Worker → Settings → Domains: add `www.meetingpnt.com` as a second custom domain next to `app.` | Me |
| 2 | Same page: redirect the bare `meetingpnt.com` to `https://www.meetingpnt.com` (Redirect Rule) | Me |
| 3 | Build variables: `VITE_APP_URL` = `https://app.meetingpnt.com`, `VITE_MARKETING_URL` = `https://www.meetingpnt.com` | Me |
| 4 | Render → API → Environment: append `https://www.meetingpnt.com` to `CORS_ORIGINS` (comma-separated). Without it the "already signed in?" check from `www.` is blocked and everyone sees the landing page | Me |
| 5 | Retry the Cloudflare build (variables are baked in), then verify: signed out, `www.` shows the landing page and its buttons open `app.`; signed in, `www.` lands on `/groups` | Claude |

Leave `PORTAL_URL` alone — invitation links stay on `app.`. Until step 3 is done, nothing
redirects and the app still shows the landing page itself at `/`.

## Reseed the database

| # | Action | Who |
|---|---|---|
| 1 | Open a terminal; `cd backend` | Me |
| 2 | `$env:DATABASE_URL="<neon string with connect_timeout=30>"` and `$env:REDIS_URL=""` | Me |
| 3 | `npx prisma migrate status` — confirm the host is `neon.tech`, not localhost | Me |
| 4 | `npm run seed` | Me |
| 5 | Verify all three personas log in | Claude |

## Database backups

Neon's free plan can only go back six hours. `.github/workflows/backup-database.yml` copies the
production database to a private Backblaze bucket every night (01:17 UTC), after restoring the copy
into a throwaway database to prove it works. GitHub emails you if a night fails.

**One-time setup**

| # | Action | Who |
|---|---|---|
| 1 | Backblaze → Create a bucket, e.g. `meetingpnt-backups`, **Private**, separate from the photos | Me |
| 2 | Its Lifecycle Settings → custom rule, empty prefix: hide after 30 days, delete 1 day after hiding. Without it, copies pile up forever | Me |
| 3 | Application Keys → new key limited to that bucket, **write only**: a leaked key can then neither read nor delete a backup | Me |
| 4 | Neon → production branch → connection string | Me |
| 5 | GitHub → repo → Settings → Secrets and variables → Actions, add: `BACKUP_DATABASE_URL`, `BACKUP_S3_ENDPOINT` (with `https://`), `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`. Only there, never in chat or a commit | Me |
| 6 | Once merged: GitHub → Actions → "Back up database" → Run workflow. It should end green with a `.dump` file in the bucket | Me |

The repository is public, and so are its logs and artifacts: the dump goes only to the bucket.

**Restoring** — into a new, empty Neon branch or database, never over production. Download the
`.dump` from Backblaze, then, with the client of the same Postgres major version or newer:
`pg_restore --no-owner --no-privileges --exit-on-error -d "<direct connection string of the EMPTY database>" <file>.dump`.
Check it, then point Render's `DATABASE_URL` at it. Photos are not in it; they live in their own bucket.

## Someone didn't get a notification

Render → the API service → Logs, search `[push]`. Render's free plan keeps only recent logs, so look soon.

| Line | Meaning |
|---|---|
| `can't get notifications: permission_denied` | They turned notifications off for the app; it's in their phone's settings |
| `can't get notifications: token_error` | The phone couldn't sign up; the reason follows. Logged each time the app opens |
| `the app is gone from that phone` | Removed or reinstalled. Opening the app signs the phone up again |
| `rejected (InvalidCredentials)` | The Firebase key is wrong, for everyone on Android: see "Rotate the FCM key" |
| Nothing | It was delivered; or they never opened the app signed in (or have a version from before this was logged); or the server restarted within minutes of sending, before it could check |

## Rotate the FCM key

| # | Action | Who |
|---|---|---|
| 1 | Firebase → Project settings → Service accounts → Generate new private key | Me |
| 2 | expo.dev → meetingpnt → Credentials → Android → `com.meetingpnt.app` → replace FCM V1 key | Me |
| 3 | Rebuild and reinstall (see "Mobile change") | Claude + Me |

---

## Environments (free plan)

> **Staging is live** (set up 2026-10-29). Test a change there before merging it to `master` — see
> "Release flow" at the top.

| | Production | Staging |
|---|---|---|
| Branch | `master` | `staging` |
| Portal | `app.meetingpnt.com` | `https://staging-meetingpnt.eranlevin.workers.dev` (Cloudflare branch preview of `staging`) |
| API | `api.meetingpnt.com` (Render) | `meetingpnt-api-staging.onrender.com` (Render) |
| Database | Neon `main` branch | Neon `staging` branch — starts as a copy of production, then diverges |
| Photos | Backblaze B2 bucket | the same bucket, or a second one |
| Phone app | EAS channel `preview` (build profile `preview` — named for the kind of build, but it talks to the production API). The `production` profile and channel in `eas.json` are for a store build and are not in use | EAS channel `staging` (build profile `staging`) |

Day to day: push to `staging` (a Cloudflare build setting a variable does not rebuild — push, or retry
the build), test from any machine, merge to `master` when it's good. Every
Cloudflare *preview* of the portal, for any branch, talks to staging and never to production —
the choice is made from the host name in `portal/src/lib/env.ts`, because Cloudflare gives all
builds the same variables.

### Free-tier limits that shape this

Figures are from each provider's pricing page as of October 2026. Check before relying on them.

| Service | Limit | What it means here |
|---|---|---|
| Render | **750 instance hours a month, shared by every free service.** Spins down after 15 idle minutes; waking takes up to a minute. | One service kept awake 24/7 uses ~720 hours, leaving none for staging — and when the pool runs out Render suspends **all** free services, production included, until the 1st. So nothing is pinged on a schedule — except the hourly wake for event reminders. Run `npm run wake` before a test session instead. |
| Neon | 10 branches, 100 compute-hours per project a month, 0.5 GB storage per project (branches share it). Compute sleeps after 5 idle minutes. | Plenty for one staging branch. |
| Backblaze B2 | First 10 GB free; Backblaze says no card is needed to sign up. | Photos. |
| EAS Update | 1,000 monthly active users free. | JS fixes reach phones without a build. |

### One-time setup — photos (Backblaze B2)

Render's free disk is wiped on every restart, so without this uploaded photos disappear.

| # | Action | Who |
|---|---|---|
| 1 | backblaze.com → sign up → Buckets → Create a bucket, name `meetingpnt-uploads`, **Private**. Leave it private: making a bucket public needs a card on file, and the server hands photos out itself | Me |
| 2 | On the bucket page note the **S3 endpoint** (`s3.<region>.backblazeb2.com`) | Me |
| 3 | Application Keys → Add a new key, limited to that bucket, read + write. The secret is shown once | Me |
| 4 | Render → service → Environment, on **both** services: `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_REGION` (the `<region>` part), `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. **Do not set `S3_PUBLIC_BASE_URL`** (delete it if it's there) — with it unset the server serves each photo itself. Check `BACKEND_PUBLIC_URL` is the API's real public address, `https://api.meetingpnt.com` | Me |
| 5 | Upload a profile photo; confirm it loads and survives a redeploy | Claude + Me |

`S3_PUBLIC_BASE_URL` is only for a **public** bucket; set it and photos load from that address directly, bypassing the server.

The key goes only into Render's dashboard — never into chat, a commit or `.env` in git. The
server refuses to boot with `STORAGE_DRIVER=s3` if any value is missing, naming it. Photos already
on a local disk are not migrated.

### One-time setup — staging

| # | Action | Who |
|---|---|---|
| 1 | Neon console → Branches → create `staging` from `main`; set **Auto Delete to Never** (the staging branch went missing once and the API failed with "can't reach database"; it was recreated with this set); copy its connection string (add `connect_timeout=30`) | Me |
| 2 | Render → New → Web Service → this repo, branch `staging`, runtime Docker, Dockerfile `backend/Dockerfile`, root directory empty, **name `meetingpnt-api-staging`**, Free | Me |
| 3 | Its environment: `NODE_ENV=production`, `DATABASE_URL` (the staging branch), **new random** `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`, `BACKEND_PUBLIC_URL` (its own URL), `PORTAL_URL` and `CORS_ORIGINS` (the staging portal URL), the `S3_*` values from above, and `GOOGLE_MAPS_API_KEY` / `RESEND_*` copied from production | Me |
| 4 | Create and push the `staging` branch from `master` | Claude |
| 5 | Cloudflare → Worker → Settings → Build variables: `VITE_STAGING_API_BASE_URL` = the staging API URL. Retry the `staging` build | Me |
| 6 | `cd mobile && npx eas-cli@latest build -p android --profile staging --non-interactive --no-wait` | Claude |
| 7 | Install that APK on the test phones — once, not per change | Me |
| 8 | `npm run wake`, then check `/health` and a login against staging | Claude |

If Render won't give the service the exact name in step 2, tell Claude: the `staging` profile in
`mobile/eas.json` bakes that URL in and has to match.

Staging starts as a **copy of production data**, because that is what a Neon branch is. If
production ever holds real people's data, branch from an empty or seeded database instead.

### Waking the servers

`npm run wake` calls `/health` on both and prints how long each took. A sleeping server takes up to
a minute; run it, wait, then test.

### Phone updates without a build (EAS Update)

| Change | What to do | Who |
|---|---|---|
| JavaScript or text only | `cd mobile && npx eas-cli@latest update --channel staging --message "<what>"` — phones on that channel pick it up after the app is restarted once or twice | Claude |
| A native dependency, a config plugin, or native settings in `app.json` | Bump `version` in `mobile/app.json` (the runtime version follows it) and build again | Claude + Me |

An update is only delivered to builds with the same `version`. That is the safety: an update that
needs a native module can't reach an APK that doesn't have it.

---

## Notes

- Render free tier sleeps after 15 min idle; first request then takes ~50 s. Run `npm run wake` before
  testing — see "Environments (free plan)" for why nothing pings on a schedule.
- `.env` never ships — `**/.env` is in `.dockerignore`, and the seeded connection string lives only
  in the shell session it was set in.
- `google-services.json` is committed on purpose. The FCM **service account key** never is.
- Postponed security work is not covered here. See the list in `BACKLOG.md`.

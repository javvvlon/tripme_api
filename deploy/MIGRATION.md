# Cutover runbook: Railway + Supabase → VPS in Uzbekistan

The move:

| | Before | After |
|---|---|---|
| API | Railway (abroad) | Docker on an Eskiz VPS |
| Database | Supabase Postgres (ap-southeast-1) | Postgres in the same stack |
| Files | Supabase Storage, buckets `tripme_content` (public) and `tripme_documents` (private) | Garage, buckets `tripme-content` (public) and `tripme-documents` (private, signed links on `files.tripme.uz`) |
| `api.tripme.uz` | CNAME to Railway (`t967m223.up.railway.app`) | A record to the VPS |
| Website | Vercel | Vercel, unchanged |

The callback host stays `api.tripme.uz`, so no provider has to change a URL.
Only IP allowlists may need the new address (step 10).

Plan:

- Steps 1–8 take a few hours and can run days ahead with nothing visible to users.
- Steps 9–10 are the cutover window, about 15 minutes of API downtime.
- Rollback stays possible for 7 days.

Run server commands as `deploy` in `/opt/tripme` unless a step says otherwise.

## 0. Before ordering: facts to collect (read-only)

1. **Supabase Postgres version and locale.**
   - Dashboard → Project Settings → Infrastructure shows the version.
   - Or, once the VPS exists, run `scripts/db-dump-supabase.sh --info`.
   - Use the session-pooler URL from Dashboard → Connect → "Session pooler" (port 5432), with `?sslmode=require` appended.
   - It prints `server_version`, `datcollate` and the database size.
   - If the version is 17, set `POSTGRES_IMAGE=postgres:17-bookworm` in step 4. That avoids a downgrade. `db-import.sh` can load a 17 dump into 16, and that was tested, but matching or exceeding the source is the supported path.
   - If `datcollate` is `en_US.UTF-8`, set `POSTGRES_INITDB_ARGS=--encoding=UTF8 --locale=en_US.UTF-8`. The default `C.UTF-8` keeps byte-order sorting.
2. **Railway variables:** tripme_api → Variables → Raw Editor. Keep the text in your password manager; step 4 copies values from it.
3. **Supabase Storage S3 access:**
   - Railway has these as `SUPABASE_S3_ENDPOINT`, `SUPABASE_S3_REGION`, `SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY` and `SUPABASE_BUCKET` (`tripme_content`).
   - Public URLs look like `https://<ref>.supabase.co/storage/v1/object/public/tripme_content/<key>`. `<ref>` is the Supabase project ref.
4. **TTL of the `api` record:** Vercel → Domains → tripme.uz → DNS Records. If it is above 60, set it to 60 at least 24 hours before step 9.
5. **Order documents are already private on Supabase.** Run the API's `documents:privatize` CLI there (dry run, then `--apply`), then check `select count(*) from order_documents where url <> ''` returns 0. Otherwise step 7's URL rewrite turns old document URLs into public Garage URLs.
6. **Sizes:** both buckets (Supabase → Storage) and the database, to check they fit the 40 GB disk with the local backup mirror.

## 1. Order the VPS

1. Order Eskiz.uz "VPS 2" with Ubuntu 24.04.
2. Write down the public IPv4 address (`<VPS_IP>` below).
3. If Eskiz offers snapshots or backups for the plan, turn them on as a second safety net.

## 2. SSH key

The deploy keypair is at `~/.ssh/tripme_vps_deploy` on your Mac. The same key serves GitHub Actions and your own logins. To use a personal key as well, add it to `DEPLOY_PUBKEYS` in the next step, one key per line.

## 3. Bootstrap the server (as root, once)

```bash
# from the API repo root on your Mac
rsync -a deploy/ root@<VPS_IP>:/root/tripme-deploy/
ssh root@<VPS_IP> 'DEPLOY_PUBKEYS="$(cat)" bash /root/tripme-deploy/bootstrap.sh' < ~/.ssh/tripme_vps_deploy.pub

# in a NEW terminal, before closing the root session:
ssh -i ~/.ssh/tripme_vps_deploy deploy@<VPS_IP> 'docker version --format {{.Server.Version}}; free -h; timedatectl | grep zone'
```

After this, root and password logins are off.

- Re-running bootstrap is safe: `sudo bash /opt/tripme/bootstrap.sh`, uploading the deploy folder first if it changed.
- If the root login uses a password, `ssh` asks for it once. The deploy key is installed from stdin.

## 4. Fill `/opt/tripme/.env` (rehearsal values)

```bash
ssh -i ~/.ssh/tripme_vps_deploy deploy@<VPS_IP>
cd /opt/tripme && nano .env      # bootstrap created it from .env.server.example
```

**Infrastructure secrets.** Generate each on the server:

| Variable | Command |
|---|---|
| `POSTGRES_PASSWORD` | `openssl rand -hex 24` |
| `REDIS_PASSWORD` | `openssl rand -hex 24` |
| `GARAGE_RPC_SECRET` | `openssl rand -hex 32` |
| `GARAGE_ADMIN_TOKEN` | `openssl rand -hex 32` |
| `STORAGE_ACCESS_KEY_ID` | `echo "GK$(openssl rand -hex 12)"` |
| `STORAGE_SECRET_ACCESS_KEY` | `openssl rand -hex 32` |

**Stack settings:**

- `API_IMAGE=ghcr.io/javvvlon/tripme_api` and `API_TAG=main`. The tag is rewritten by every release.
- `API_HOSTS=api-new.tripme.uz`. Leave `api.tripme.uz` out until step 9.
- `FILES_HOSTS=files.tripme.uz`, `STORAGE_PRIVATE_BUCKET=tripme-documents`, `STORAGE_SIGNED_URL_ORIGIN=https://files.tripme.uz`.
- `ACME_EMAIL`.
- `POSTGRES_IMAGE` and `POSTGRES_INITDB_ARGS` from step 0, set before the first `up`.

**App values copied from Railway:**

- `JWT_SECRET`. It must be the same value, or every user is signed out.
- `CORS_ORIGINS`, `SITE_URL`, `SITE_REVALIDATE_URL`, `SITE_REVALIDATE_SECRET`.
- `GEMINI_*`, `ESIM_*`, `IOKA_*`, `ESIMO_*`.
- `PHONE_TEST_*`, `SMS_NOTIFICATIONS`.
- Any tuning variables Railway has.
- Do not copy `DATABASE_URL`, `DATABASE_SSL`, `REDIS_URL`, `PORT` or the `SUPABASE_*` variables. Compose sets those.

**Rehearsal-only settings.** Nothing may leave the VPS on behalf of users yet:

- `ORDER_CLOCK=off`.
- Leave empty: `ESKIZ_EMAIL`/`ESKIZ_PASSWORD`, `TELEGRAM_*`, `UZUM_ENABLED=0` with no keys, `PAYME_*` and `CLICK_*`.

Then set up backups, as root:

1. Edit `/opt/tripme/backup.env` (target, keys, optional `BACKUP_AGE_RECIPIENT` and `BACKUP_PING_URL`). Then `sudo systemctl start tripme-backup` and `journalctl -u tripme-backup -n 30` to test.
2. For the ssh target:
   ```bash
   sudo ssh-keygen -t ed25519 -N "" -f /root/.ssh/tripme_backup
   sudo sh -c 'ssh-keyscan -t ed25519 <backup-host> > /opt/tripme/backup_known_hosts'
   ```
3. Set up the backup host with `backup-host.sh` (usage in its header). Then give the app server's key write access to the backup folder only, through rrsync and from the app server's private address:
   ```bash
   ssh deploy@<backup-host> 'sudo BACKUP_PUBKEY="$(cat)" BACKUP_FROM=<app-private-ip> bash /opt/tripme-backup-host/backup-host.sh' < tripme_backup.pub
   ```
4. Eskiz drops traffic between two VMs on their public addresses. Put both on a VXLAN in VMmanager (VM page → IP addresses → Add an IP address) and use the private addresses in `BACKUP_SSH_TARGET`, the keyscan and `BACKUP_FROM`.

## 5. Temporary hostname

1. In Vercel DNS, add A records `api-new` → `<VPS_IP>` and `files` → `<VPS_IP>`, both with TTL 60.
2. Check them: `dig +short api-new.tripme.uz @ns1.vercel-dns.com` and the same for `files.tripme.uz`.

## 6. Bring up the stack

```bash
cd /opt/tripme
docker compose up -d postgres redis garage caddy
scripts/storage-init.sh
docker compose ps        # postgres, redis, garage healthy; caddy up
```

Caddy gets a certificate for `api-new.tripme.uz` within a minute. Watch it with `docker compose logs caddy | grep -i certificate`.

## 7. Rehearsal: copy the data

Run this from the VPS. Supabase is reached over the international link; the DB is small.

```bash
cd /opt/tripme
scripts/db-dump-supabase.sh --info                 # prompts for the session-pooler URL
scripts/db-dump-supabase.sh                        # -> backups/supabase-<stamp>.dump
scripts/db-import.sh backups/supabase-<stamp>.dump # type the DB name to confirm
scripts/storage-copy.sh                            # both buckets; prompts for the Supabase S3 values from step 0

OLD='https://<ref>.supabase.co/storage/v1/object/public/tripme_content/'
NEW='https://api.tripme.uz/storage/v1/object/public/tripme-content/'
docker compose exec -T postgres psql -U tripme -d tripme -v old="$OLD" -v new="$NEW" < scripts/rewrite-storage-urls.sql
docker compose exec -T postgres psql -U tripme -d tripme -v old="$OLD" -v new="$NEW" -v apply=1 < scripts/rewrite-storage-urls.sql
```

Notes on these commands:

- The dump script reads the URL without echo; it never lands in shell history.
- The first rewrite run is a dry run that counts matches per column.
- The second run applies the rewrite. It should end with `0 value(s) still mention .supabase.co/storage/`. If anything else remains, look at the reported columns: some other bucket or URL form may be in use.

Then release the API:

1. In GitHub, add the secrets `VPS_HOST`, `VPS_USER` (`deploy`), `VPS_SSH_KEY` and `VPS_KNOWN_HOSTS`. Get the last one with `ssh-keyscan -t ed25519 <VPS_IP>`.
2. Run Actions → "Deploy API to VPS" → Run workflow on `main`.
3. It builds the image, pushes it to GHCR, uploads the stack files, runs migrations (expected: "schema already up to date") and starts the API.

## 8. Smoke test on `https://api-new.tripme.uz`

```bash
H=https://api-new.tripme.uz/api/v1
curl -fsS $H/health
curl -fsS $H/users/auth/capabilities
curl -fsS $H/references/rates          # "source":"cbu" proves cbu.uz is reachable now
curl -fsS $H/references/departures | head -c 300
curl -fsSN --max-time 20 "$H/search/offers/stream?from=tashkent&to=turkey&date=<YYYY-MM-DD>&nights=7&adults=2" | head -5
curl -fsS -o /dev/null -w '%{http_code} %{content_type}\n' "https://api-new.tripme.uz/storage/v1/object/public/tripme-content/<a key from media_files>"
curl -sS -o /dev/null -w '%{http_code}\n' "https://files.tripme.uz/tripme-documents/documents/<a key from order_documents>"   # 403: unsigned
curl -sS -o /dev/null -w '%{http_code}\n' "https://api-new.tripme.uz/storage/v1/object/public/tripme-documents/<same key>"   # 404: never public
```

A signed document link is checked in the UI test below: open an order document from the CMS and confirm the new tab loads from `files.tripme.uz`.

Also check from the VPS that outbound providers answer from Uzbekistan:

- `curl -sS -o /dev/null -w '%{http_code}\n' https://generativelanguage.googleapis.com/` should not return a location error. If Gemini refuses the region, AI features need another route; decide that before the cutover.
- `https://api.telegram.org` and `https://notify.eskiz.uz/api`.
- The eSIM catalogue: `curl -fsS $H/esim/countries | head -c 200`.

Then the full UI against the VPS:

1. Run the Nuxt site locally with `NUXT_PUBLIC_API_BASE=https://api-new.tripme.uz/api/v1`.
2. Temporarily add `http://localhost:3010` to `CORS_ORIGINS` and run `docker compose up -d api`.
3. Sign in as staff, open the CMS media library, open an order with documents, and run a search.
4. Remove the localhost origin afterwards.

Throw the rehearsal data away by simply repeating step 7 during the window.

## 9. Cutover window (about 15 minutes of API downtime)

Pick a quiet hour. Before starting, check that the `api` record's TTL is 60.

1. **Freeze writes.** In Railway, open tripme_api → Deployments → the active deployment → ⋮ → Remove. The service and its variables stay, so "Redeploy" brings it back. From here the site cannot reach the API.
2. **Final copy:**
   ```bash
   cd /opt/tripme
   scripts/db-dump-supabase.sh
   scripts/db-import.sh backups/supabase-<stamp>.dump --yes
   scripts/storage-copy.sh                   # only new objects
   docker compose exec -T postgres psql -U tripme -d tripme -v old="$OLD" -v new="$NEW" -v apply=1 < scripts/rewrite-storage-urls.sql
   ```
3. **Production settings in `.env`:**
   - Delete the `ORDER_CLOCK=off` line.
   - Fill `ESKIZ_*`, `TELEGRAM_*`, `UZUM_*`, `PAYME_*` and `CLICK_*` from Railway.
   - Set `API_HOSTS=api.tripme.uz, api-new.tripme.uz`.
4. **Start the API:**
   ```bash
   docker compose run --rm --no-deps api node dist/shared/database/migrate.js   # expect "up to date"
   docker compose up -d api caddy
   ```
5. **Switch DNS.** In Vercel DNS:
   1. Delete the CNAME `api` → `t967m223.up.railway.app`.
   2. Add an A record `api` → `<VPS_IP>` with TTL 60.
   3. Check it: `dig +short api.tripme.uz @ns1.vercel-dns.com`.
6. **Certificate.** Let's Encrypt asks Vercel's name servers directly, so issuance works as soon as the record exists. Watch for "certificate obtained successfully" in `docker compose logs -f caddy`. It takes 10–60 s. If Caddy had already backed off, run `docker compose restart caddy`.
7. **Verify:**
   - `curl -fsS https://api.tripme.uz/api/v1/health` from your Mac.
   - tripme.uz shows tours.
   - Staff and client sign-in work, and images load.
   - `docker compose logs --tail 50 api` is clean.
8. **Stop Railway from deploying, and make the workflow deploy on push instead:**
   1. Railway → tripme_api → Settings → Source: disconnect the repo, or turn off automatic deploys. The service stays for rollback.
   2. In `.github/workflows/deploy-vps.yml`, uncomment the `push:` block and commit.
   3. Set the repository variable `VPS_HEALTH_URL=https://api.tripme.uz/api/v1/health`.

How the downtime adds up:

| Phase | Time |
|---|---|
| Dump (international link) | ~1 min |
| Import | ~1 min |
| Storage delta and URL rewrite | < 1 min |
| `.env` edit and restart | ~2 min |
| DNS and certificate | 1–2 min |
| Checks | ~5 min |
| **Total** | **~10–15 min** |

Resolvers that ignore the 60 s TTL may keep sending a few clients to the stopped Railway service for a few more minutes.

## 10. Providers: callbacks and IP allowlists

Callback URLs keep the host `api.tripme.uz`, so none of them change. What changes is our outbound IP: Railway's pool becomes `<VPS_IP>`.

| Provider | Direction | URL / note | Action |
|---|---|---|---|
| Uzum Checkout | callback to us | `https://api.tripme.uz/api/v1/payments/uzum/callback` | None for the URL. If Uzum limits merchant API calls by source IP, send them `<VPS_IP>`. `UZUM_ALLOWED_IPS` lists Uzum's own callback IPs and stays as is; behind Caddy the check sees the true peer address. |
| Eskiz SMS | outbound + delivery callback | callback built from `API_PUBLIC_URL` (`/api/v1/sms/eskiz/callback?key=…`) | None for the URL. If an IP whitelist is enabled in my.eskiz.uz, add `<VPS_IP>`. |
| Payme (eSIM) | callback to us | `/api/v1/esim/payme`, set in the merchant cabinet | None for the URL. Check whether the cabinet restricts by IP. |
| Click (eSIM) | callback to us | `/api/v1/esim/click/prepare`, `/complete` | Same as Payme. |
| Telegram bot | webhook | `TELEGRAM_WEBHOOK_URL` | None. The API calls setWebhook on every start. |
| IOKA eSIM, eSIMo | outbound | token auth | If IOKA allowlists IPs, send `<VPS_IP>`. |
| Tour operators (SAMO) | outbound | public search; Centrum needs an agent login | If an operator binds agent sessions or B2B access to an IP, re-register it. |
| Gemini | outbound | Google API | Region checked in step 8. |
| Vercel site | outbound to us | `NUXT_PUBLIC_API_BASE` must be `https://api.tripme.uz/api/v1` | Check it before step 9: until 2026-12-02 it held Railway's own URL (`tripmeapi-production.up.railway.app`), so the DNS switch alone left the site on Railway. Change it and redeploy the site right after step 5. |
| Site revalidation | outbound from us | `SITE_REVALIDATE_URL` | None. |

## 11. Watch (first days)

**First hours:**

- `docker compose logs -f api caddy`
- `docker stats`
- the external uptime check (README → Monitoring)

**Next morning:**

- `journalctl -u tripme-backup` shows a successful run, and the off-server copy arrived.
- `curl https://api.tripme.uz/api/v1/references/rates` reports `source: cbu`.
- The finance pages show ЦБ rates.

## Rollback

**Before step 9.5 (DNS not switched yet):**

1. Railway → Deployments → Redeploy the last deployment.
2. Nothing was written on the VPS, so nothing is lost.

**After the DNS switch, within 7 days** (about 20–30 minutes of downtime):

1. Stop writes on the VPS: `docker compose stop api`.
2. Carry the data written since the cutover back to Supabase. Skip this if the cutover was minutes ago and losing those writes is acceptable.
   1. Dump the VPS database:
      ```bash
      docker compose --profile tools run --rm pg-tools pg_dump -n public --no-owner --no-privileges -Fc -f /backups/vps-rollback.dump
      ```
   2. Restore it into Supabase through the session pooler. Use a Postgres 17 client:
      ```bash
      pg_restore --clean --if-exists --no-owner --no-privileges -d "<session-pooler-URL>" vps-rollback.dump
      ```
   3. Copy objects uploaded since the cutover from Garage back to Supabase: `rclone copy garage:tripme-content src:tripme_content` and `rclone copy garage:tripme-documents src:tripme_documents`, with the same `RCLONE_CONFIG_SRC_*` variables `storage-copy.sh` uses.
   4. Run `rewrite-storage-urls.sql` against Supabase with `old` and `new` swapped.
3. Railway → Redeploy, and reconnect its source.
4. In Vercel DNS, put back the CNAME `api` → Railway's target (shown under Railway → Settings → Networking).
5. Wait for TTL plus the time Railway's certificate check takes. Railway re-validates `_railway-verify.api`, so keep that TXT record until decommission.

## 12. Decommission (after 7 quiet days)

1. Take one last Supabase dump and keep it only as long as policy allows. The point of the move is that personal data stops living abroad.
2. Delete the Supabase Storage S3 keys and the project's bucket, then the Supabase project.
3. Delete the Railway service or project.
4. In Vercel DNS, remove the `_railway-verify.api` TXT record. Keep `api-new` for maintenance checks, or remove it and drop it from `API_HOSTS`.
5. Delete `backups/supabase-*.dump` from the VPS (`shred -u`). The nightly backups cover the data from now on.
6. Update the internal docs and memory: prod API is on the VPS, the DB is local Postgres, files are in Garage.

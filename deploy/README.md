# TripMe API on a VPS in Uzbekistan

One Eskiz.uz "VPS 2" (2 vCPU 2.4 GHz, 2 GB RAM, 40 GB NVMe, Ubuntu 24.04,
TAS-IX 200 Mbit/s, international 30 Mbit/s) runs the whole API side:

- the NestJS API,
- Postgres,
- Redis,
- S3-compatible file storage.

The Nuxt site stays on Vercel and keeps calling `https://api.tripme.uz/api/v1`.

Why this move:

- Uzbekistan's personal-data law: citizens' personal data must be stored in
  Uzbekistan. Today the API runs on Railway (abroad), Postgres on Supabase
  (Singapore) and files in Supabase Storage.
- Railway cannot reach cbu.uz, so there is no official ЦБ rate on prod.

The cutover runbook is [MIGRATION.md](MIGRATION.md); restores are in
[restore.md](restore.md).

## Architecture

```
            Internet / TAS-IX
                   │ 80, 443/tcp, 443/udp (the only published ports)
            ┌──────▼──────┐
            │    caddy    │  Let's Encrypt, HTTP→HTTPS, security headers, gzip/zstd
            └──┬───────┬──┴───────────────────────────┐
   /api/*      │       │ /storage/v1/object/public/   │ files.tripme.uz: signed GET/HEAD only
               │       │   tripme-content/*           │ (order documents, 5-minute links)
        ┌──────▼──┐  ┌─▼────────────────┐   ┌─────────▼────────────┐
        │   api   │  │ garage :3902 web │   │ garage :3900 S3 API  │
        │ Node 22 │  └──────────────────┘   └──────────────────────┘
        └┬───┬───┬┘    public images          Garage checks the signature
         │   │   └── garage :3900 (S3 API, keyed): tripme-content, tripme-documents
         │   └────── redis :6379 (cache, 64 MB LRU, no persistence)
         └────────── postgres :5432 (16 by default, tuned for 2 GB)

  networks: edge = caddy + api (internet access)
            backend (internal: true) = caddy, api, postgres, redis, garage
            postgres, redis and garage have no route to the internet at all
```

| File | Purpose |
|---|---|
| `Dockerfile` (+ `Dockerfile.dockerignore`) | Multi-stage Node 22 alpine image. It contains only `dist/` and production `node_modules`, with npm removed. It runs as `node` and has a healthcheck on `/api/v1/health`. The build context is an allowlist, so `.env` can never get in. |
| `docker-compose.yml` | The stack: memory limits, log rotation, named volumes, `restart: unless-stopped`, and read-only root filesystems where possible. It also defines the `tools` profile: `rclone` and `pg-tools`. |
| `caddy/Caddyfile` | TLS, headers, compression, and routing for `/api` and `/storage`. |
| `garage/garage.toml` | Single-node Garage. Its secrets come from `.env`. |
| `.env.server.example` | Every variable the server needs, grouped and documented. |
| `bootstrap.sh` | Idempotent first-time setup of Ubuntu 24.04. |
| `backup.sh`, `backup.env.example`, `systemd/` | The weekly backup (Sundays 03:30) and the timer that runs it. Only `db/`, `storage/`, `storage-trash/` and `LAST_SUCCESS` leave the server, so other files in `backups/` (such as a migration dump) stay local. |
| `backup-host.sh` | Idempotent setup of the second VPS that receives the backups: admin user, `tripme-backup` user with an rrsync-only key, SSH hardening, ufw, fail2ban. |
| `scripts/deploy.sh` | Releases one image: pull, migrate in a one-off container, recreate api, health check, and automatic rollback. |
| `scripts/storage-init.sh` | Garage layout, access key, bucket and public reads. Idempotent. |
| `scripts/db-dump-supabase.sh`, `scripts/db-import.sh` | Cutover dump, and restores of any dump. |
| `scripts/storage-copy.sh`, `scripts/rewrite-storage-urls.sql` | Copy of the Supabase Storage objects, and the rewrite of stored URLs. |
| `local/` | Local rehearsal of the whole stack on Docker Desktop. |
| `../.github/workflows/deploy-vps.yml` | CI: build and push to GHCR, then release over SSH. Manual-only until cutover. |

On the server everything lives in `/opt/tripme`. That folder holds:

- `docker-compose.yml`, `caddy/`, `garage/`, `scripts/` and `backup.sh`, which CI uploads on every release;
- `.env` (mode 600, owned by `deploy`);
- `backup.env` (mode 600, owned by root);
- `backups/`.

### Storage: why Garage, not MinIO

The API uses only these S3 calls:

- PutObject with Content-Type and Cache-Control,
- GetObject and HeadObject,
- ListObjectsV2,
- CopyObject,
- DeleteObject,
- presigned GET links for the private bucket.

There are two buckets:

- `tripme-content`, public images. It needs anonymous reads at `…/storage/v1/object/public/<bucket>/<key>`. That is the URL shape Supabase used, and it is the shape already stored in the database.
- `tripme-documents`, private order documents. Nothing reads it anonymously. The API signs a five-minute GET for `STORAGE_SIGNED_URL_ORIGIN` (`https://files.tripme.uz`), and Caddy passes only signed GET/HEAD requests on that host to the S3 API, keeping the Host header that SigV4 signs.

- **Garage v2.5** (Rust, single binary):
  - Measured at 6–8 MiB RSS in this stack, even under load.
  - It supports every call above.
  - Public reads come from its website endpoint behind Caddy, while the S3 API itself never answers anonymous requests.
  - Single-node mode (`replication_factor = 1`) is a supported setup.
  - It is actively released: v2.5.0 in October 2026, v2.6.0 in November.
- **MinIO**:
  - Typically 150–300 MB RSS.
  - The community edition was cut back to source-only distribution in late 2025 and then put into maintenance mode, so there is no maintained official image to pin.
- **SeaweedFS**: needs master, volume, filer and s3 components. That is more moving parts and memory than this box should spend.

Trade-offs of Garage:

- S3 bucket names cannot contain `_`, so Supabase's `tripme_content` becomes `tripme-content`. `scripts/rewrite-storage-urls.sql` swaps origin and bucket in every stored URL.
- Setup is three CLI steps (layout, key, bucket), which `scripts/storage-init.sh` performs.

Public file responses carry `Access-Control-Allow-Origin: *`, as Supabase's did, so canvas exports in the marketing studio keep working.

## Memory budget (2 GB)

| Service | Hard limit (`mem_limit`) | Tuning | Idle (measured) | Light load, peak (measured) |
|---|---|---|---|---|
| caddy | 96 MiB | | 19 MiB | 35 MiB |
| api | 640 MiB | `--max-old-space-size=384`, pool 10 | 75–99 MiB | 182 MiB |
| postgres | 512 MiB | `shared_buffers=128MB`, `work_mem=4MB`, `max_connections=30`, `effective_cache_size=512MB`, `jit=off`, `oom_score_adj=-500` | 30–33 MiB | 49 MiB |
| redis | 96 MiB | `maxmemory 64mb`, `allkeys-lru`, no RDB/AOF | 12 MiB | 12.5 MiB |
| garage | 128 MiB | sqlite metadata, no compression | 6–8 MiB | 8 MiB |
| **containers** | **1 472 MiB** | | **~165 MiB** | **~286 MiB** |
| host: kernel, dockerd, containerd, sshd, fail2ban, journald | n/a | | ~250–300 MiB (typical; not measured here) | |
| one-off containers: migrate (api limits), rclone 256 MiB, pg-tools 256 MiB | transient | | | |
| swap | 2 GiB swapfile, `vm.swappiness=10` | | | |

The limits plus the host overhead come to about 1.75 GB, inside the ~1.9 GB the kernel leaves usable. The 2 GB swapfile absorbs spikes instead of the OOM killer. If the host itself runs out, the kernel kills api before postgres (`oom_score_adj`), and Docker restarts it.

How the numbers were measured (2026-11-28, `docker stats`, Docker Desktop on arm64):

- **Idle:** the stack had been up for a few minutes, with the order clock and the showcase warm-up running.
- **Light load:**
  - 24 000 requests over HTTP/2 through Caddy with 20–40 in flight: `search/routes`, `users/auth/capabilities`, `references/*`, `search/routes/:from/:to` and a public storage file;
  - plus 800 SSE `search/offers/stream` searches, 40 at a time;
  - all in about 60 s, with suppliers on fixtures.
- **Results:** no 5xx, no errors.
- **On the VPS:**
  - Expect the same memory on amd64 and lower throughput.
  - Postgres will grow towards 150–250 MiB as real data fills `shared_buffers`. That is still well inside its limit.

`docker stats` excludes page cache, so these figures are what the kernel cannot reclaim.

## Security notes

- **Exposure:**
  - Only Caddy publishes ports.
  - Docker-published ports bypass ufw, so never add `ports:` to postgres, redis or garage. Use `docker compose exec` to reach them.
- **TLS and headers:**
  - HSTS, nosniff, `X-Frame-Options: DENY` and a referrer policy are on every response.
  - API responses also carry a `default-src 'none'` CSP.
  - Caddy strips `Server` and `X-Powered-By`.
  - Access logs redact `key` and `token` query parameters and drop the Telegram webhook secret header. Authorization and Cookie headers are redacted by Caddy by default.
- **Client IP:**
  - Caddy discards client-sent `X-Forwarded-For` and sets its own, so both `clientIp()` helpers see the real peer.
  - That makes `UZUM_ALLOWED_IPS` trustworthy, which it was not behind Railway's proxy chain.
  - Do not add `trusted_proxies` unless a CDN is put in front.
- **Containers:**
  - The api and garage containers run with a read-only root filesystem, all capabilities dropped and `no-new-privileges`.
  - The api runs as uid 1000.
- **Access:**
  - SSH accepts keys only; root and password logins are off; fail2ban guards sshd.
  - `deploy` has passwordless sudo and is in the `docker` group. Both make it root-equivalent, so treat its key as a root key.
- **Order documents:** they sit in the private bucket `tripme-documents` and open only through five-minute signed links from `GET /api/v1/cms/documents/:id/url` (staff who can see the order) or `GET /api/v1/account/documents/:id/url` (the order's client). On `files.tripme.uz` Caddy forwards only GET/HEAD requests that carry `X-Amz-Signature`, redacts the signature from access logs and answers 403 to anything else; Garage verifies each signature.

## Day-2 operations

All commands run on the server as `deploy`, in `/opt/tripme`.

```bash
docker compose ps                        # health of every service
docker compose logs -f --tail 100 api    # also: caddy, postgres, garage
docker stats --no-stream                 # memory against the limits
docker compose restart api               # restart one service
docker compose up -d                     # (re)create anything whose config changed
docker compose exec postgres psql -U tripme -d tripme
journalctl -u tripme-backup -n 50        # last backup run; backups/LAST_SUCCESS has the time
systemctl list-timers tripme-backup.timer
```

**Release:**

- Usual path: GitHub → Actions → "Deploy API to VPS" → Run workflow. After cutover it runs on every push to main.
- By hand: `scripts/deploy.sh sha-<commit>`. It needs `docker login ghcr.io` with a classic PAT with `read:packages`.
- Every release goes through one-off migrations. Keep migrations additive, because a failed health check rolls the image back but never the schema.
- If the new image fails its health check, the API is down for up to ~90 s before the automatic rollback.
- A normal release stalls requests for 1–2 s: Caddy holds them for up to 30 s while the container swaps. In the local test, 159 requests during a redeploy got 0 errors.

**Rollback by hand:** `scripts/deploy.sh "$(cat .release-previous)"`. The previous image is kept on disk.

**Config changes:**

1. Edit `.env`.
2. Run `docker compose up -d`, which recreates only the affected services.
3. Caddyfile edits arrive with the next CI release, or apply one by hand with `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`.

**Rotating secrets.** Generate each new value on the server.

- `JWT_SECRET`: edit `.env`, then `docker compose up -d api`. Every user is signed out.
- `POSTGRES_PASSWORD`:
  1. `docker compose exec postgres psql -U tripme -d tripme -c "ALTER USER tripme PASSWORD '<new>'"`.
  2. Update `.env`.
  3. `docker compose up -d api`.
- `REDIS_PASSWORD`: edit `.env`, then `docker compose up -d redis api`.
- Garage API key:
  1. Put a new `GK…`/secret pair in `.env`.
  2. Run `scripts/storage-init.sh`, which imports the new key and grants it the bucket.
  3. `docker compose up -d api`.
  4. Delete the old key: `docker compose exec garage /garage key delete --yes <old GK id>`.
- `GARAGE_RPC_SECRET` / `GARAGE_ADMIN_TOKEN`: edit `.env`, then `docker compose up -d garage`.
- Provider credentials (Eskiz, Uzum, Payme, Click, Gemini, Telegram, IOKA): edit `.env`, then `docker compose up -d api`.
- Deploy SSH key:
  1. Add the new public key to `~deploy/.ssh/authorized_keys`.
  2. Update the `VPS_SSH_KEY` secret.
  3. Remove the old key.

**Disk (40 GB):**

- Container logs are capped at 3 × 10 MB per service, and journald at 200 MB.
- `docker system df` shows usage; `docker image prune -a` frees old images.
- Backups run weekly and keep the last 4 dumps (in `db/daily`; the same Sunday copies also land in `db/weekly`) plus one storage mirror, so storage is held twice on the disk. When the bucket passes ~10 GB, mirror straight to the off-server target instead of keeping it locally.

**Scaling up to VPS 3:**

1. Take a backup.
2. Resize the plan at Eskiz; this setup keeps working unchanged.
3. Optionally raise these, then run `docker compose up -d`:
   - `mem_limit` for api and postgres;
   - `shared_buffers` (25% of RAM) and `effective_cache_size` (50–60%);
   - `--max-old-space-size`;
   - `DATABASE_POOL_MAX`.
4. A move to another server is a restore ([restore.md](restore.md), "new server").

**Upgrading components:**

- Bump the image tag in `docker-compose.yml`, commit, and deploy. Postgres minor versions and the redis, caddy and garage tags are drop-in.
- A Postgres major upgrade (16 → 17) is a dump, then a new volume, then a restore with `scripts/db-import.sh`.

## Monitoring

1. **External uptime check**, from outside the server, every 1–5 minutes:
   - target `https://api.tripme.uz/api/v1/health`, expecting `"status":"ok"`;
   - any service works: UptimeRobot, Better Stack, Uptime Kuma on another box;
   - add a second check on a public storage URL.
2. **Backup dead-man's switch:**
   - Set `BACKUP_PING_URL` in `backup.env` to a healthchecks.io-style check with a 1-day period and 2 h grace.
   - `backup.sh` pings it on success and `<url>/fail` on error. If no success ping arrives, the service alerts.
3. **Disk alert:** a cron line on the server, pointed at a second check:
   ```bash
   # /etc/cron.d/tripme-disk: alert when / is over 80% full
   */15 * * * * root [ "$(df --output=pcent / | tail -1 | tr -dc 0-9)" -lt 80 ] && curl -fsS -m 10 https://hc-ping.com/<uuid> >/dev/null
   ```
   The check should expect a ping every 15 minutes, so silence means the disk is full or the box is down.
4. **Certificates:** Caddy renews certificates by itself, 30 days before expiry. An uptime check with SSL-expiry alerts covers the rare failure.
5. **Later, if needed:**
   - Garage exposes Prometheus metrics on :3903 (set `GARAGE_METRICS_TOKEN`).
   - node_exporter and postgres_exporter fit in about 40 MB together.

## Local rehearsal

```bash
deploy/local/run-local.sh up      # build the image, fake /opt/tripme in $TMPDIR, start, storage-init, deploy
curl -k https://localhost:8443/api/v1/health
deploy/local/run-local.sh down    # remove containers, volumes and the folder
```

The rehearsal uses project name `tripme-vps-test` and throwaway secrets, and publishes only 127.0.0.1:8080/8443. Suppliers run on fixtures and eSIM is off. It never talks to Supabase, Railway or api.tripme.uz.

### What was verified locally (2026-11-28)

**Image and stack:**

- The image builds. It holds no `.env`, no npm and no spec files; sharp (libvips 8.17) and pdfkit load on musl.
- `run-local.sh up` brings up every service healthy in about 8 s.
- 60 migrations ran from the one-off container. `/api/v1/health` answers through Caddy, and HTTP redirects to HTTPS.
- Security headers are present. JSON is compressed (1566 B → 582 B gzip).
- SSE search streams pass through Caddy unbuffered.

**Storage through the real API:**

- `POST /cms/uploads`, then a public GET returned identical bytes, with `Content-Type`, `Cache-Control: immutable` and ACAO.
- Range requests return 206. A missing key returns 404, and there is no bucket listing.
- CMS list, duplicate (CopyObject) and delete all work.

**Deploys:**

- `deploy.sh` redeploy under a request loop: 0 errors, worst stall 1.3 s.
- A broken image was rolled back automatically to the previous tag.

**Backups:**

- `backup.sh` with S3 off-server target, run on macOS and from an Ubuntu 24.04 userland container.
- The dump is verified each run. Retention kept exactly 7 daily and 4 weekly. A deleted object landed in `storage-trash/<stamp>`.
- The rsync-over-SSH target was tested against an sshd with an `rrsync`-restricted key; shell access was refused.

**Cutover path, against a fake Supabase:**

- The fake was Postgres 17 with Supabase's `extensions` schema, `anon`/`authenticated` roles, RLS, a policy and a publication.
- `db-dump-supabase.sh --info` and a dump worked.
- `db-import.sh` loaded it into Postgres 16:
  - the 17-only `transaction_timeout` was dropped, and the RLS, policy and schema entries were skipped;
  - migrations then reported "schema already up to date";
  - the migrated user could sign in;
  - sequences were kept.
- `rewrite-storage-urls.sql` rewrote text, jsonb and nested-jsonb values, with dry run and apply, leaving 0 behind.
- `storage-copy.sh` kept Content-Type and Cache-Control, and a second run copied only the delta.
- Restoring a weekly dump also works.

**Server setup:**

- `bootstrap.sh` ran on Ubuntu 24.04 (systemd container) three times, idempotently.
- After it: deploy key login works; root and password logins are refused; ufw is up; the fail2ban jail is active; unattended-upgrades reboots at 04:30; Docker 29 and Compose 5 are installed; the backup timer is scheduled. `systemd-analyze verify` accepts the units.

**Not verified locally:**

- Let's Encrypt issuance (needs real DNS).
- The swapfile (containers cannot `swapon`).
- The GitHub workflow (YAML parsed and scripts rendered, not run).
- Anything against the real Supabase.

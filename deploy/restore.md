# Restoring from backups

`backup.sh` runs every Sunday at 03:30 Tashkent time and keeps this in
`/opt/tripme/backups/`:

```
backups/
  db/daily/db-YYYYmmdd-HHMM.dump.age      4 newest (pg_dump custom format, compressed, age-encrypted)
  db/weekly/db-…dump.age                  4 newest (copy of Sunday's dump)
  storage/<bucket>/<key>                  mirror of each bucket as of the last run
                                          (tripme-content: images, tripme-documents: order documents)
  storage-trash/<stamp>/<bucket>/<key>    objects deleted or overwritten since, 28 days
  documents/documents-YYYYmmdd-HHMM.tar.age  4 newest: the whole tripme-documents bucket, age-encrypted
  LAST_SUCCESS                            time of the last good run
```

The off-server target in `backup.env` gets `db/`, `documents/`, the public
bucket and its trash. The plain `tripme-documents` mirror and its trash stay on
this server only: off-server, order documents exist only inside the encrypted
`documents/*.tar.age` archives. Commands below run as `deploy` in `/opt/tripme`
unless noted.

## Database: restore a dump

The restore replaces the whole public schema and stops api; plan for a few minutes of downtime.

1. Choose the dump:
   ```bash
   ls -l backups/db/daily backups/db/weekly
   ```
2. Take a safety dump of the current state first:
   ```bash
   docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > backups/before-restore-$(date +%Y%m%d-%H%M).dump
   ```
3. Restore. The script asks you to type the database name to confirm.
   ```bash
   scripts/db-import.sh backups/db/daily/db-<stamp>.dump
   ```
   For an encrypted dump, copy the age identity from the password manager to a temporary file first:
   ```bash
   AGE_IDENTITY=/tmp/tripme-backup.agekey scripts/db-import.sh backups/db/daily/db-<stamp>.dump.age
   shred -u /tmp/tripme-backup.agekey
   ```
4. Bring the API back:
   ```bash
   docker compose run --rm --no-deps api node dist/shared/database/migrate.js
   docker compose up -d api
   curl -fsS https://api.tripme.uz/api/v1/health
   ```
   `migrate.js` applies anything newer than the dump.

To restore only one table:

1. Restore the dump into a scratch database:
   ```bash
   docker compose exec postgres createdb -U tripme scratch
   docker compose cp backups/db/daily/db-<stamp>.dump postgres:/tmp/x.dump
   docker compose exec postgres pg_restore -U tripme -d scratch --no-owner /tmp/x.dump
   ```
2. Copy the rows you need with `psql`, then drop the scratch database:
   ```bash
   docker compose exec postgres dropdb -U tripme scratch
   ```

## Files: restore from the mirror

- **One file**, e.g. a deleted image. Find it, then copy it back:
  ```bash
  find backups/storage backups/storage-trash -path '*<uuid>*'
  docker compose --profile tools run --rm rclone copyto \
    /backups/storage-trash/<stamp>/tripme-content/content/<uuid>.jpg garage:tripme-content/content/<uuid>.jpg \
    --header-upload "Cache-Control: public, max-age=31536000, immutable"
  ```
  An order document goes back to `garage:tripme-documents/documents/<uuid>.pdf` with
  `--header-upload "Cache-Control: private, no-store"`.
- **Both buckets**, e.g. after losing the Garage volumes:
  ```bash
  scripts/storage-init.sh
  docker compose --profile tools run --rm rclone copy /backups/storage/tripme-content garage:tripme-content \
    --header-upload "Cache-Control: public, max-age=31536000, immutable"
  docker compose --profile tools run --rm rclone copy /backups/storage/tripme-documents garage:tripme-documents \
    --header-upload "Cache-Control: private, no-store"
  ```
  `storage-init.sh` recreates the layout, the key and both buckets (website reads only on the public one).

Use `copy`, not `sync`: `sync` would delete objects uploaded after the backup.

- **Order documents from the off-server copy** (this server is gone): decrypt the
  newest archive on a machine that holds the age identity, then copy the
  folder back into the bucket.
  ```bash
  age -d -i tripme-backup.agekey documents-YYYYmmdd-HHMM.tar.age | tar -xf - -C /tmp/restore
  docker compose --profile tools run --rm -v /tmp/restore:/restore rclone copy /restore/tripme-documents garage:tripme-documents \
    --header-upload "Cache-Control: private, no-store"
  ```
  Shred `/tmp/restore` afterwards: it holds passports in plain form.

Content-Type is restored from the file extension. Keys always carry one (`.jpg`, `.png`, `.webp`, `.avif`, `.pdf`, `.docx`, …), though rare Office types may come back as `application/octet-stream`. Those files still download correctly.

## Getting backups back from the off-server copy

Use this when the local `backups/` folder is gone, e.g. on a new server.

**ssh target**, with the restricted key from `backup.env`. Run as root:

```bash
sudo rsync -a -e "ssh -i /root/.ssh/tripme_backup -o UserKnownHostsFile=/opt/tripme/backup_known_hosts" \
  "<user>@<backup-host>:/" /opt/tripme/backups/
```

With rrsync, `/` is the backup folder. If the key was made write-only (`rrsync -wo`), pull from the backup host's side instead.

**s3 target.** As root, load `backup.env` and pass its values to rclone:

```bash
sudo bash -c 'cd /opt/tripme && set -a && . ./backup.env && set +a &&
  docker compose --profile tools run --rm \
    -e RCLONE_CONFIG_OFFSITE_TYPE=s3 -e RCLONE_CONFIG_OFFSITE_PROVIDER="${BACKUP_S3_PROVIDER:-Other}" \
    -e RCLONE_CONFIG_OFFSITE_ENDPOINT="$BACKUP_S3_ENDPOINT" -e RCLONE_CONFIG_OFFSITE_REGION="$BACKUP_S3_REGION" \
    -e RCLONE_CONFIG_OFFSITE_FORCE_PATH_STYLE=true \
    -e RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID" \
    -e RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY" \
    rclone copy "offsite:$BACKUP_S3_BUCKET/${BACKUP_S3_PREFIX:-tripme}" /backups'
```

## Disaster recovery: a new server

Use this when the VPS is lost or you are moving to another one. It takes about an hour.

1. Order a server and run `bootstrap.sh` (MIGRATION.md, steps 1–3).
2. Put back `/opt/tripme/.env` and `/opt/tripme/backup.env` from the password manager. The same `STORAGE_*` keys and `JWT_SECRET` keep stored data and sessions valid.
3. Start the infrastructure and storage:
   ```bash
   docker compose up -d postgres redis garage caddy
   scripts/storage-init.sh
   ```
4. Fetch the backups from the off-server copy (section above).
5. Restore the newest dump with `scripts/db-import.sh` (section "Database: restore a dump" above).
6. Restore both buckets with the two `rclone copy` commands in the section "Files" above.
7. Deploy the last good image: `scripts/deploy.sh sha-<commit>`, or run the GitHub workflow.
8. Point the `api` A record in Vercel DNS at the new IP. Update `VPS_HOST` and `VPS_KNOWN_HOSTS` in GitHub, and the provider allowlists (MIGRATION.md, step 10).

Test a restore at least once a quarter, on the server, so personal data
never leaves it. Restore last night's dump into a scratch database, as in
"To restore only one table" above. Then compare row counts with the live
database, e.g. `select count(*) from users`, and drop the scratch database.
A backup that has never been restored is a hope, not a backup.

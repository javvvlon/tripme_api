-- Rewrite stored file URLs from Supabase Storage to the new storage origin.
-- Scans every text, varchar, json, jsonb, text[] and varchar[] column in
-- schema public and replaces the old prefix with the new one, in one
-- transaction. Dry run (counts only) unless apply=1.
--
--   docker compose exec -T postgres psql -U tripme -d tripme \
--     -v old='https://<ref>.supabase.co/storage/v1/object/public/tripme_content/' \
--     -v new='https://api.tripme.uz/storage/v1/object/public/tripme-content/' \
--     -v apply=0 < scripts/rewrite-storage-urls.sql
--
-- Both prefixes must end with "/". Object keys stay the same, so only the
-- origin and the bucket name change.

\set ON_ERROR_STOP on
\if :{?old}
\else
  \echo 'missing -v old=...'
  \quit
\endif
\if :{?new}
\else
  \echo 'missing -v new=...'
  \quit
\endif
\if :{?apply}
\else
  \set apply 0
\endif

select set_config('tripme.old', :'old', false),
       set_config('tripme.new', :'new', false),
       set_config('tripme.apply', :'apply', false) \g /dev/null

begin;

do $$
declare
  old_prefix text := current_setting('tripme.old');
  new_prefix text := current_setting('tripme.new');
  apply boolean := current_setting('tripme.apply') = '1';
  col record;
  hits bigint;
  total bigint := 0;
  left_over bigint := 0;
begin
  if old_prefix = '' or new_prefix = '' or right(old_prefix, 1) <> '/' or right(new_prefix, 1) <> '/' then
    raise exception 'old and new must be non-empty and end with /';
  end if;

  for col in
    select c.relname as tbl, a.attname as col, format_type(a.atttypid, a.atttypmod) as typ
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and a.attnum > 0
      and not a.attisdropped
      and a.attgenerated = ''
      and a.atttypid in ('text'::regtype, 'varchar'::regtype, 'json'::regtype, 'jsonb'::regtype,
                         'text[]'::regtype, 'varchar[]'::regtype)
      and c.relname <> 'migrations'
    order by 1, 2
  loop
    execute format('select count(*) from public.%I where strpos(%I::text, $1) > 0', col.tbl, col.col)
      into hits using old_prefix;

    if hits > 0 then
      raise notice '%.%: % row(s)', col.tbl, col.col, hits;
      total := total + hits;

      if apply then
        execute format('update public.%I set %I = replace(%I::text, $1, $2)::%s where strpos(%I::text, $1) > 0',
                       col.tbl, col.col, col.col, col.typ, col.col)
          using old_prefix, new_prefix;
      end if;
    end if;

    execute format('select count(*) from public.%I where strpos(%I::text, %L) > 0',
                   col.tbl, col.col, '.supabase.co/storage/')
      into hits;
    left_over := left_over + hits;
  end loop;

  raise notice '% matching value(s) %', total, case when apply then 'rewritten' else 'found (dry run, apply=1 to rewrite)' end;
  raise notice '% value(s) still mention .supabase.co/storage/ after this step', left_over;
end
$$;

commit;

create schema if not exists extensions;
create schema if not exists vault;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

create or replace function public.end_stale_beacons()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  ended_count integer;
begin
  update public.beacons
  set status = 'ended',
      ended_at = pg_catalog.now(),
      expires_at = pg_catalog.now() + interval '7 days'
  where status in ('live', 'paused')
    and coalesce(last_point_at, started_at) <= pg_catalog.now() - interval '24 hours';

  get diagnostics ended_count = row_count;
  return ended_count;
end;
$$;

revoke all on function public.end_stale_beacons() from public, anon, authenticated;
grant execute on function public.end_stale_beacons() to service_role;

do $$
begin
  if not exists (select 1 from cron.job where jobname = 'beacon-purge-nightly') then
    perform cron.schedule(
      'beacon-purge-nightly',
      '17 2 * * *',
      $job$
        with secrets as (
          select
            max(decrypted_secret) filter (where name = 'beacon_purge_url') as project_url,
            max(decrypted_secret) filter (where name = 'beacon_purge_secret') as purge_secret
          from vault.decrypted_secrets
        )
        select net.http_post(
          url := secrets.project_url || '/functions/v1/beacon-purge',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-beacon-purge-secret', secrets.purge_secret
          ),
          body := '{}'::jsonb
        )
        from secrets
        where secrets.project_url is not null and secrets.purge_secret is not null;
      $job$
    );
  end if;
end;
$$;

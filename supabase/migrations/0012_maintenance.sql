-- 0011_maintenance.sql
-- Helpers used by the scheduled beacon-purge function and by account deletion.
-- All are service-role only.

-- Live/paused beacons nobody has sent a point to for 24h are ended, so they stop being "live".
create or replace function public.end_stale_beacons()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  update public.beacons
     set status = 'ended',
         ended_at = now()
   where status in ('live', 'paused')
     and coalesce(last_point_at, started_at) < now() - interval '24 hours';
  get diagnostics n = row_count;
  return n;
end
$$;

-- Beacons whose viewing window has passed. The Edge Function deletes their Storage folder
-- (SQL deletes do not remove stored files) and then deletes the row.
create or replace function public.expired_beacon_ids(p_limit int default 50)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.beacons
  where expires_at < now()
  order by expires_at
  limit greatest(1, least(coalesce(p_limit, 50), 200))
$$;

-- Before deleting an account: blank out that user's chat messages everywhere.
create or replace function public.anonymize_user_messages(p_user uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  update public.beacon_messages
     set sender_name = 'Deleted user',
         body        = '[deleted]',
         deleted_at  = coalesce(deleted_at, now()),
         sender_id   = null
   where sender_id = p_user;
  get diagnostics n = row_count;
  return n;
end
$$;

revoke all on function public.end_stale_beacons()              from public, anon, authenticated;
revoke all on function public.expired_beacon_ids(int)          from public, anon, authenticated;
revoke all on function public.anonymize_user_messages(uuid)    from public, anon, authenticated;
grant execute on function public.end_stale_beacons()           to service_role;
grant execute on function public.expired_beacon_ids(int)       to service_role;
grant execute on function public.anonymize_user_messages(uuid) to service_role;

-- 0016_default_stale_retention.sql
-- Keep stale or expired beacons replayable under the default retention, capped by plan.

-- Stale live beacons start their capped seven-day replay window when cleanup ends them.
create or replace function public.end_stale_beacons()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  with stale_beacons as (
    select beacon.id,
           least(168, greatest(0, owner_plan.max_retain_hours)) as retain_hours
    from public.beacons as beacon
    cross join lateral public.current_plan(beacon.owner_id) as owner_plan
    where beacon.status in ('live', 'paused')
      and coalesce(beacon.last_point_at, beacon.started_at) < now() - interval '24 hours'
  )
  update public.beacons as beacon
     set status = 'ended',
         ended_at = now(),
         expires_at = now() + make_interval(hours => stale_beacons.retain_hours)
    from stale_beacons
   where beacon.id = stale_beacons.id;

  get diagnostics n = row_count;
  return n;
end
$$;

revoke all on function public.end_stale_beacons() from public, anon, authenticated;
grant execute on function public.end_stale_beacons() to service_role;

create or replace function public.apply_default_ended_beacon_retention()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  plan_retention_hours int;
begin
  if old.status <> 'ended' and new.status = 'ended' and new.expires_at <= now() then
    select owner_plan.max_retain_hours into plan_retention_hours
    from public.current_plan(new.owner_id) as owner_plan;

    new.expires_at := now() + make_interval(
      hours => least(168, greatest(0, coalesce(plan_retention_hours, 168)))
    );
  end if;
  return new;
end
$$;

revoke all on function public.apply_default_ended_beacon_retention()
  from public, anon, authenticated;

create trigger beacons_default_ended_retention
before update of status, expires_at on public.beacons
for each row
when (old.status <> 'ended' and new.status = 'ended')
execute function public.apply_default_ended_beacon_retention();

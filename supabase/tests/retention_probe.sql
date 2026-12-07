-- Run on a disposable local or staging project as the database owner.
-- The transaction is rolled back, so no beacon row is retained.

begin;

do $$
declare
  sample_owner uuid;
  stale_beacon uuid;
  expired_beacon uuid;
  expected_hours int;
  actual_expiry timestamptz;
begin
  select id into sample_owner from public.profiles order by created_at limit 1;
  if sample_owner is null then
    raise exception 'Create a staging account (sign in once through the app) before running this probe.';
  end if;

  select least(168, greatest(0, owner_plan.max_retain_hours)) into expected_hours
  from public.current_plan(sample_owner) as owner_plan;

  insert into public.beacons (owner_id, slug, alias, started_at, expires_at)
  values (sample_owner, public.new_slug(), 'Stale retention probe',
          now() - interval '25 hours', now() + interval '1 hour')
  returning id into stale_beacon;

  perform public.end_stale_beacons();
  select expires_at into actual_expiry from public.beacons where id = stale_beacon;
  if actual_expiry is distinct from now() + make_interval(hours => expected_hours) then
    raise exception 'Stale beacon retention was not applied or did not match the owner plan.';
  end if;

  insert into public.beacons (owner_id, slug, alias, expires_at)
  values (sample_owner, public.new_slug(), 'Expired retention probe', now() - interval '1 minute')
  returning id into expired_beacon;

  update public.beacons
  set status = 'ended', ended_at = now()
  where id = expired_beacon;

  select expires_at into actual_expiry from public.beacons where id = expired_beacon;
  if actual_expiry is distinct from now() + make_interval(hours => expected_hours) then
    raise exception 'Expired beacon retention was not applied or did not match the owner plan.';
  end if;
end
$$;

rollback;

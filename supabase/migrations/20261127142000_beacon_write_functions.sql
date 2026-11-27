create or replace function public.consume_beacon_create_slot(
  p_address_hash text,
  p_max_requests integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_attempts integer;
begin
  insert into public.beacon_create_limits as limits (address_hash, window_started_at, attempts)
  values (p_address_hash, pg_catalog.now(), 1)
  on conflict (address_hash) do update
  set window_started_at = case
        when limits.window_started_at <= pg_catalog.now() - pg_catalog.make_interval(secs => p_window_seconds)
          then pg_catalog.now()
        else limits.window_started_at
      end,
      attempts = case
        when limits.window_started_at <= pg_catalog.now() - pg_catalog.make_interval(secs => p_window_seconds)
          then 1
        else limits.attempts + 1
      end
  returning attempts into current_attempts;

  return current_attempts <= p_max_requests;
end;
$$;

revoke all on function public.consume_beacon_create_slot(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_beacon_create_slot(text, integer, integer) to service_role;

create or replace function public.ingest_points(p_beacon uuid, p_points jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
  latest_seq bigint;
begin
  insert into public.beacon_points (
    beacon_id, seq, recorded_at, lat, lng, accuracy, speed, bearing, altitude, battery
  )
  select p_beacon, point.seq, pg_catalog.to_timestamp(point.t / 1000.0), point.lat,
         point.lng, point.acc, point.spd, point.brg, point.alt, point.bat
  from pg_catalog.jsonb_to_recordset(p_points) as point(
    seq bigint, t bigint, lat double precision, lng double precision,
    acc real, spd real, brg real, alt double precision, bat smallint
  )
  on conflict (beacon_id, seq) do nothing;

  get diagnostics inserted_count = row_count;

  select pg_catalog.max((point.value ->> 'seq')::bigint)
  into latest_seq
  from pg_catalog.jsonb_array_elements(p_points) as point(value);

  update public.beacons
  set last_point_at = pg_catalog.now(),
      last_seq = case when last_seq > coalesce(latest_seq, 0) then last_seq else coalesce(latest_seq, 0) end
  where id = p_beacon;

  return inserted_count;
end;
$$;

revoke all on function public.ingest_points(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_points(uuid, jsonb) to service_role;

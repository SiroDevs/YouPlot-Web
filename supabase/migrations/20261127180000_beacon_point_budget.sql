create table public.beacon_point_budgets (
  beacon_id uuid primary key references public.beacons(id) on delete cascade,
  tokens double precision not null default 120 check (tokens between 0 and 120),
  updated_at timestamptz not null
);

alter table public.beacon_point_budgets enable row level security;
revoke all on table public.beacon_point_budgets from anon, authenticated;
grant all on table public.beacon_point_budgets to service_role;

-- Applies a per-beacon token bucket with a 120-point burst and 2-point-per-second refill.
create or replace function public.consume_beacon_point_budget(
  p_beacon_id uuid,
  p_requested_points integer
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  checked_at timestamptz := pg_catalog.clock_timestamp();
  available_tokens double precision;
begin
  if p_requested_points < 1 or p_requested_points > 100 then
    return -1;
  end if;

  insert into public.beacon_point_budgets as budget (beacon_id, tokens, updated_at)
  values (p_beacon_id, 120, checked_at)
  on conflict (beacon_id) do update
  set tokens = least(
        120.0,
        budget.tokens + greatest(
          0.0,
          pg_catalog.date_part('epoch', excluded.updated_at - budget.updated_at) * 2.0
        )
      ),
      updated_at = excluded.updated_at
  returning tokens into available_tokens;

  if available_tokens >= p_requested_points then
    update public.beacon_point_budgets
    set tokens = available_tokens - p_requested_points
    where beacon_id = p_beacon_id;
    return 0;
  end if;

  return greatest(
    1,
    pg_catalog.ceil((p_requested_points - available_tokens) / 2.0)::integer
  );
end;
$$;

revoke all on function public.consume_beacon_point_budget(uuid, integer) from public, anon, authenticated;
grant execute on function public.consume_beacon_point_budget(uuid, integer) to service_role;

-- Consumes point budget and inserts points in one transaction for safe retries.
create or replace function public.ingest_points(p_beacon uuid, p_points jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
  latest_seq bigint;
  point_count integer;
  retry_after integer;
begin
  select pg_catalog.count(*) into point_count
  from pg_catalog.jsonb_array_elements(p_points);
  if point_count = 0 then return 0; end if;

  retry_after := public.consume_beacon_point_budget(p_beacon, point_count);
  if retry_after <> 0 then return -retry_after; end if;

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

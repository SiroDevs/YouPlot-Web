-- 0006_points.sql
-- GPS points for a beacon. Inserts come only from ingest_points() (service role).

create table public.beacon_points (
  beacon_id   uuid   not null references public.beacons(id) on delete cascade,
  seq         bigint not null check (seq >= 0),
  recorded_at timestamptz not null,
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  accuracy    real,
  speed       real,
  bearing     real,
  altitude    real,
  battery     smallint check (battery between 0 and 100),
  primary key (beacon_id, seq)
);

alter table public.beacon_points enable row level security;

create policy "points: owner can read" on public.beacon_points
  for select to authenticated
  using (exists (select 1 from public.beacons b
                 where b.id = beacon_points.beacon_id and b.owner_id = (select auth.uid())));

revoke all on public.beacon_points from anon;
revoke insert, update, delete on public.beacon_points from authenticated;

-- Batch insert, idempotent on (beacon_id, seq). Validation happens in the Edge Function first,
-- because one bad row would otherwise abort the whole batch.
create or replace function public.ingest_points(p_beacon uuid, p_points jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n        int;
  max_seq  bigint;
  new_last bigint;
begin
  insert into public.beacon_points
    (beacon_id, seq, recorded_at, lat, lng, accuracy, speed, bearing, altitude, battery)
  select p_beacon,
         (e ->> 'seq')::bigint,
         to_timestamp(((e ->> 't')::bigint) / 1000.0),
         (e ->> 'lat')::float8,
         (e ->> 'lng')::float8,
         (e ->> 'acc')::real,
         (e ->> 'spd')::real,
         (e ->> 'brg')::real,
         (e ->> 'alt')::real,
         (e ->> 'bat')::smallint
  from jsonb_array_elements(p_points) e
  on conflict do nothing;
  get diagnostics n = row_count;

  select max((e ->> 'seq')::bigint) into max_seq from jsonb_array_elements(p_points) e;

  update public.beacons
     set last_point_at = now(),
         last_seq      = greatest(last_seq, coalesce(max_seq, 0))
   where id = p_beacon
   returning last_seq into new_last;

  return jsonb_build_object('accepted', n, 'last_seq', new_last);
end
$$;

revoke all on function public.ingest_points(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_points(uuid, jsonb) to service_role;

-- Push every new point to the beacon's private Realtime channel.
create or replace function public.broadcast_beacon_point()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s  text;
  sp boolean;
begin
  select slug, show_speed into s, sp from public.beacons where id = new.beacon_id;
  if s is null then
    return null;
  end if;

  perform realtime.send(
    jsonb_build_object(
      'seq', new.seq,
      't',   (extract(epoch from new.recorded_at) * 1000)::bigint,
      'lat', new.lat,
      'lng', new.lng,
      'acc', new.accuracy,
      'brg', new.bearing,
      'alt', new.altitude,
      'bat', new.battery,
      'spd', case when sp then new.speed end
    ),
    'point', 'beacon:' || s, true);
  return null;
end
$$;

create trigger beacon_points_broadcast
  after insert on public.beacon_points
  for each row execute function public.broadcast_beacon_point();

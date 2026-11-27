create or replace function public.broadcast_beacon_point()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  beacon_slug text;
  include_speed boolean;
begin
  select beacon.slug, beacon.show_speed
  into beacon_slug, include_speed
  from public.beacons as beacon
  where beacon.id = new.beacon_id;

  perform realtime.send(
    payload => pg_catalog.jsonb_build_object(
      'seq', new.seq,
      't', new.recorded_at,
      'lat', new.lat,
      'lng', new.lng,
      'acc', new.accuracy,
      'spd', case when include_speed then new.speed else null end,
      'brg', new.bearing,
      'alt', new.altitude
    ),
    event => 'point',
    topic => 'beacon:' || beacon_slug,
    private => true
  );

  return null;
end;
$$;

revoke all on function public.broadcast_beacon_point() from public, anon, authenticated;

create trigger beacon_point_broadcast
after insert on public.beacon_points
for each row execute function public.broadcast_beacon_point();

create policy "beacon link viewers can receive broadcasts"
on realtime.messages
for select
to authenticated
using (
  realtime.messages.extension = 'broadcast'
  and pg_catalog.split_part((select realtime.topic()), ':', 1) = 'beacon'
  and public.can_view_beacon(pg_catalog.split_part((select realtime.topic()), ':', 2))
);

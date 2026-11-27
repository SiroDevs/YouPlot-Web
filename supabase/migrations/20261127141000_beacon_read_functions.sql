create or replace function public.can_view_beacon(p_slug text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.beacons as beacon
    where beacon.slug = p_slug
      and beacon.visibility = 'link'
      and beacon.expires_at > pg_catalog.now()
  );
$$;

revoke all on function public.can_view_beacon(text) from public;
grant execute on function public.can_view_beacon(text) to anon, authenticated;

create or replace function public.get_points_since(
  p_slug text,
  p_seq bigint,
  p_limit integer default 1000
)
returns table (
  seq bigint,
  recorded_at timestamptz,
  lat double precision,
  lng double precision,
  accuracy real,
  speed real,
  bearing real,
  altitude double precision
)
language sql
stable
security definer
set search_path = ''
as $$
  select point.seq, point.recorded_at, point.lat, point.lng, point.accuracy,
         case when beacon.show_speed then point.speed else null end,
         point.bearing, point.altitude
  from public.beacons as beacon
  join public.beacon_points as point on point.beacon_id = beacon.id
  where beacon.slug = p_slug
    and public.can_view_beacon(p_slug)
    and point.seq > p_seq
  order by point.seq
  limit least(greatest(p_limit, 1), 1000);
$$;

create or replace function public.get_beacon_snapshot(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'beacon', pg_catalog.jsonb_build_object(
      'slug', beacon.slug,
      'alias', beacon.alias,
      'title', beacon.title,
      'sport', beacon.sport,
      'status', beacon.status,
      'route', beacon.route,
      'stats', beacon.stats,
      'show_speed', beacon.show_speed,
      'last_seq', beacon.last_seq,
      'last_point_at', beacon.last_point_at,
      'started_at', beacon.started_at,
      'ended_at', beacon.ended_at
    ),
    'points', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'seq', recent.seq,
        'recorded_at', recent.recorded_at,
        'lat', recent.lat,
        'lng', recent.lng,
        'accuracy', recent.accuracy,
        'speed', case when beacon.show_speed then recent.speed else null end,
        'bearing', recent.bearing,
        'altitude', recent.altitude
      ) order by recent.seq)
      from (
        select point.*
        from public.beacon_points as point
        where point.beacon_id = beacon.id
        order by point.seq desc
        limit 500
      ) as recent
    ), '[]'::jsonb)
  )
  from public.beacons as beacon
  where beacon.slug = p_slug
    and public.can_view_beacon(p_slug);
$$;

revoke all on function public.get_points_since(text, bigint, integer) from public;
revoke all on function public.get_beacon_snapshot(text) from public;
grant execute on function public.get_points_since(text, bigint, integer) to anon, authenticated;
grant execute on function public.get_beacon_snapshot(text) to anon, authenticated;

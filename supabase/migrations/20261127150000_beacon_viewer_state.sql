alter table public.beacons add column paused_at timestamptz;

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
      'paused_at', beacon.paused_at,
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

create or replace function public.get_beacon_live_state(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'status', beacon.status,
    'last_point_at', beacon.last_point_at,
    'paused_at', beacon.paused_at,
    'ended_at', beacon.ended_at,
    'server_now', pg_catalog.now()
  )
  from public.beacons as beacon
  where beacon.slug = p_slug
    and public.can_view_beacon(p_slug);
$$;

revoke all on function public.get_beacon_live_state(text) from public;
grant execute on function public.get_beacon_live_state(text) to anon, authenticated;

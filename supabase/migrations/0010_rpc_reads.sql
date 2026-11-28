-- 0010_rpc_reads.sql
-- Read and chat RPCs. Called through PostgREST (supabase.rpc) by the web viewer and the Android app.
-- Errors use PostgREST custom status codes (PT4xx) so clients see 401/403/404/429 etc.
-- The message text is a stable machine-readable code (e.g. 'rate_limited').

-- ───────────────────────── reads ─────────────────────────

-- Everything the viewer needs for first paint (server-rendered) and after a reconnect.
create or replace function public.get_beacon_snapshot(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  b    public.beacons;
  pts  jsonb;
  msgs jsonb;
  med  jsonb;
begin
  b := public.viewable_beacon(p_slug);
  if b.id is null then
    return null;
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.seq), '[]'::jsonb) into pts
  from (
    select seq,
           (extract(epoch from recorded_at) * 1000)::bigint as t,
           lat, lng,
           accuracy as acc,
           bearing  as brg,
           altitude as alt,
           battery  as bat,
           case when b.show_speed then speed end as spd
    from public.beacon_points
    where beacon_id = b.id
    order by seq desc
    limit 500
  ) x;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at), '[]'::jsonb) into msgs
  from (
    select id, sender_kind, sender_name, body, created_at,
           (sender_id is not null and sender_id = uid) as is_mine
    from public.beacon_messages
    where beacon_id = b.id and deleted_at is null
    order by created_at desc
    limit 50
  ) m;

  select coalesce(jsonb_agg(to_jsonb(g) order by g.created_at desc), '[]'::jsonb) into med
  from (
    select id, width, height, caption, lat, lng, taken_at, created_at
    from public.beacon_media
    where beacon_id = b.id and deleted_at is null
    order by created_at desc
    limit 100
  ) g;

  return jsonb_build_object(
    'server_now', (extract(epoch from now()) * 1000)::bigint,
    'beacon', jsonb_build_object(
      'slug',          b.slug,
      'alias',         b.alias,
      'title',         b.title,
      'sport',         b.sport,
      'status',        b.status,
      'chat_mode',     b.chat_mode,
      'show_speed',    b.show_speed,
      'delay_seconds', b.delay_seconds,
      'route',         b.route,
      'stats',         b.stats,
      'started_at',    b.started_at,
      'ended_at',      b.ended_at,
      'expires_at',    b.expires_at,
      'last_point_at', b.last_point_at,
      'last_seq',      b.last_seq,
      'is_owner',      (b.owner_id = uid)
    ),
    'points',   pts,
    'messages', msgs,
    'media',    med
  );
end
$$;

-- Backfill after a gap or reconnect (Realtime does not replay history).
create or replace function public.get_points_since(p_slug text, p_seq bigint, p_limit int default 1000)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b   public.beacons;
  res jsonb;
begin
  b := public.viewable_beacon(p_slug);
  if b.id is null then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.seq), '[]'::jsonb) into res
  from (
    select seq,
           (extract(epoch from recorded_at) * 1000)::bigint as t,
           lat, lng,
           accuracy as acc,
           bearing  as brg,
           altitude as alt,
           battery  as bat,
           case when b.show_speed then speed end as spd
    from public.beacon_points
    where beacon_id = b.id and seq > coalesce(p_seq, -1)
    order by seq
    limit greatest(1, least(coalesce(p_limit, 1000), 2000))
  ) x;

  return res;
end
$$;

-- Older chat history (scroll back) or a refresh after reconnect.
create or replace function public.get_chat(p_slug text, p_before timestamptz default null, p_limit int default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  b   public.beacons;
  res jsonb;
begin
  b := public.viewable_beacon(p_slug);
  if b.id is null then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at), '[]'::jsonb) into res
  from (
    select id, sender_kind, sender_name, body, created_at,
           (sender_id is not null and sender_id = uid) as is_mine
    from public.beacon_messages
    where beacon_id = b.id
      and deleted_at is null
      and (p_before is null or created_at < p_before)
    order by created_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 100))
  ) m;

  return res;
end
$$;

-- Storage paths for the gallery. Paths are useless without a signed URL (the bucket is private),
-- and the beacon-media-urls Edge Function turns them into signed URLs.
create or replace function public.get_media_paths(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b   public.beacons;
  res jsonb;
begin
  b := public.viewable_beacon(p_slug);
  if b.id is null then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(to_jsonb(g) order by g.created_at desc), '[]'::jsonb) into res
  from (
    select id, storage_path, thumb_path, width, height, caption, lat, lng, taken_at, created_at
    from public.beacon_media
    where beacon_id = b.id and deleted_at is null
    order by created_at desc
    limit 200
  ) g;

  return res;
end
$$;

-- Keep viewer reads public and expose only the approved RPCs.
revoke all on function public.get_beacon_snapshot(text) from public, anon, authenticated;
revoke all on function public.get_points_since(text, bigint, int) from public, anon, authenticated;
revoke all on function public.get_chat(text, timestamptz, int) from public, anon, authenticated;
revoke all on function public.get_media_paths(text) from public, anon, authenticated;
grant execute on function public.get_beacon_snapshot(text) to anon, authenticated;
grant execute on function public.get_points_since(text, bigint, int) to anon, authenticated;
grant execute on function public.get_chat(text, timestamptz, int) to anon, authenticated;
grant execute on function public.get_media_paths(text) to anon, authenticated;

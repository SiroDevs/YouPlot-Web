-- 0015_gallery_visibility.sql
-- Keeps viewer gallery visibility consistent across snapshots, media URLs, and Realtime.

alter table public.beacons
  add column if not exists gallery_enabled boolean not null default true;

drop trigger if exists beacons_broadcast_state on public.beacons;
create or replace function public.broadcast_beacon_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.slug is distinct from new.slug then
    -- Link was reset or made private: kick everyone still on the old topic.
    perform realtime.send(jsonb_build_object('status', 'revoked'), 'state', 'beacon:' || old.slug, true);
  end if;

  perform realtime.send(
    jsonb_build_object(
      'status',        new.status,
      'title',         new.title,
      'alias',         new.alias,
      'chat_mode',     new.chat_mode,
      'show_speed',    new.show_speed,
      'delay_seconds', new.delay_seconds,
      'gallery_enabled', new.gallery_enabled,
      'stats',         new.stats,
      'expires_at',    new.expires_at,
      'ended_at',      new.ended_at
    ),
    'state', 'beacon:' || new.slug, true);
  return null;
end
$$;

create trigger beacons_broadcast_state
  after update of status, title, alias, chat_mode, show_speed, delay_seconds, stats,
                  expires_at, ended_at, slug, visibility, gallery_enabled
  on public.beacons
  for each row
  when (old.* is distinct from new.*)
  execute function public.broadcast_beacon_state();


create or replace function public.broadcast_media_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s text;
  gallery_is_enabled boolean;
begin
  select slug, gallery_enabled into s, gallery_is_enabled
  from public.beacons where id = new.beacon_id;
  if s is null or not gallery_is_enabled then
    return null;
  end if;

  if tg_op = 'INSERT' then
    perform realtime.send(
      jsonb_build_object('id', new.id, 'width', new.width, 'height', new.height,
                         'caption', new.caption, 'lat', new.lat, 'lng', new.lng,
                         'taken_at', new.taken_at, 'created_at', new.created_at),
      'media', 'beacon:' || s, true);
  elsif tg_op = 'UPDATE' and old.deleted_at is null and new.deleted_at is not null then
    perform realtime.send(jsonb_build_object('id', new.id), 'media_deleted', 'beacon:' || s, true);
  end if;
  return null;
end
$$;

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

  if b.gallery_enabled or b.owner_id = uid then
    select coalesce(jsonb_agg(to_jsonb(g) order by g.created_at desc), '[]'::jsonb) into med
    from (
      select id, width, height, caption, lat, lng, taken_at, created_at
      from public.beacon_media
      where beacon_id = b.id and deleted_at is null
      order by created_at desc
      limit 100
    ) g;
  else
    med := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'server_now', (extract(epoch from now()) * 1000)::bigint,
    'beacon', jsonb_build_object(
      'slug',          b.slug,
      'alias',         b.alias,
      'title',         b.title,
      'sport',         b.sport,
      'status',        b.status,
      'chat_mode',     b.chat_mode,
      'gallery_enabled', b.gallery_enabled,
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


create or replace function public.get_media_paths(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b   public.beacons;
  uid uuid := (select auth.uid());
  res jsonb;
begin
  b := public.viewable_beacon(p_slug);
  if b.id is null or (not b.gallery_enabled and b.owner_id is distinct from uid) then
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


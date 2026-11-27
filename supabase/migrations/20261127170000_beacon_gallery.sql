insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('beacon-media', 'beacon-media', false, 8000000, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

alter table public.beacons
  add column gallery_enabled boolean not null default true;

create table public.beacon_media_reservations (
  media_id uuid primary key,
  beacon_id uuid not null references public.beacons(id) on delete cascade,
  storage_path text not null unique,
  expires_at timestamptz not null default (now() + interval '2 hours')
);

alter table public.beacon_media_reservations enable row level security;
revoke all on table public.beacon_media_reservations from anon, authenticated;
grant all on table public.beacon_media_reservations to service_role;

-- Reserves one of fifty media slots while a signed upload is pending.
create or replace function public.reserve_beacon_media_slot(
  p_beacon_id uuid,
  p_media_id uuid,
  p_storage_path text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare active_count integer;
begin
  perform 1 from public.beacons where id = p_beacon_id for update;
  if not found then return false; end if;
  select
    (select count(*) from public.beacon_media where beacon_id = p_beacon_id and deleted_at is null) +
    (select count(*) from public.beacon_media_reservations
      where beacon_id = p_beacon_id and expires_at > pg_catalog.now())
  into active_count;
  if active_count >= 50 then return false; end if;
  insert into public.beacon_media_reservations(media_id, beacon_id, storage_path)
    values (p_media_id, p_beacon_id, p_storage_path);
  return true;
end;
$$;

revoke all on function public.reserve_beacon_media_slot(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_beacon_media_slot(uuid, uuid, text) to service_role;

-- Returns only bounded, undeleted media for a currently valid capability link.
create or replace function public.get_media(p_slug text)
returns table (
  id uuid,
  storage_path text,
  mime text,
  bytes integer,
  width integer,
  height integer,
  lat double precision,
  lng double precision,
  caption text,
  taken_at timestamptz,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select media.id, media.storage_path, media.mime, media.bytes,
         media.width, media.height, media.lat, media.lng, media.caption,
         media.taken_at, media.created_at
  from public.beacons as beacon
  join public.beacon_media as media on media.beacon_id = beacon.id
  where beacon.slug = p_slug
    and beacon.gallery_enabled
    and public.can_view_beacon(p_slug)
    and media.deleted_at is null
  order by media.created_at desc
  limit 50;
$$;

revoke all on function public.get_media(text) from public;
grant execute on function public.get_media(text) to anon, authenticated;

-- Broadcasts only a media id; viewers fetch signed metadata through the server route.
create or replace function public.broadcast_beacon_media()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare media_slug text;
begin
  select beacon.slug into media_slug
  from public.beacons as beacon where beacon.id = new.beacon_id;
  if tg_op = 'UPDATE' then
    if new.deleted_at is null then return null; end if;
    perform realtime.send(
      payload => pg_catalog.jsonb_build_object('id', new.id, 'deleted', true),
      event => 'media', topic => 'beacon:' || media_slug, private => true
    );
  else
    perform realtime.send(
      payload => pg_catalog.jsonb_build_object('id', new.id),
      event => 'media', topic => 'beacon:' || media_slug, private => true
    );
  end if;
  return null;
end;
$$;

revoke all on function public.broadcast_beacon_media() from public, anon, authenticated;
create trigger beacon_media_broadcast
after insert or update of deleted_at on public.beacon_media
for each row execute function public.broadcast_beacon_media();

-- Exposes only the gallery flag and safe beacon fields to the capability viewer.
create or replace function public.get_beacon_snapshot(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'beacon', pg_catalog.jsonb_build_object(
      'slug', beacon.slug, 'alias', beacon.alias, 'title', beacon.title,
      'sport', beacon.sport, 'status', beacon.status, 'chat_mode', beacon.chat_mode,
      'gallery_enabled', beacon.gallery_enabled, 'route', beacon.route,
      'stats', beacon.stats, 'show_speed', beacon.show_speed,
      'last_seq', beacon.last_seq, 'last_point_at', beacon.last_point_at,
      'paused_at', beacon.paused_at, 'started_at', beacon.started_at, 'ended_at', beacon.ended_at
    ),
    'points', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'seq', recent.seq, 'recorded_at', recent.recorded_at,
        'lat', recent.lat, 'lng', recent.lng, 'accuracy', recent.accuracy,
        'speed', case when beacon.show_speed then recent.speed else null end,
        'bearing', recent.bearing, 'altitude', recent.altitude
      ) order by recent.seq)
      from (
        select point.* from public.beacon_points as point
        where point.beacon_id = beacon.id order by point.seq desc limit 500
      ) as recent
    ), '[]'::jsonb)
  )
  from public.beacons as beacon
  where beacon.slug = p_slug and public.can_view_beacon(p_slug);
$$;

-- Adds gallery visibility to the viewer's bounded lifecycle refresh.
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
    'chat_mode', beacon.chat_mode,
    'gallery_enabled', beacon.gallery_enabled,
    'server_now', pg_catalog.now()
  )
  from public.beacons as beacon
  where beacon.slug = p_slug and public.can_view_beacon(p_slug);
$$;

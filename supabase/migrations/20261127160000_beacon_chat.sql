alter table public.beacon_messages
  add column client_message_id uuid not null default gen_random_uuid();

create unique index beacon_messages_client_id_idx
  on public.beacon_messages (beacon_id, client_message_id);

create table public.beacon_chat_reports (
  id uuid primary key default gen_random_uuid(),
  beacon_id uuid not null references public.beacons(id) on delete cascade,
  message_id uuid not null references public.beacon_messages(id) on delete cascade,
  reporter_id uuid not null,
  reason text not null check (reason in ('abuse', 'spam', 'unsafe')),
  created_at timestamptz not null default now(),
  unique (message_id, reporter_id)
);

create table public.beacon_chat_rate_limits (
  beacon_id uuid not null references public.beacons(id) on delete cascade,
  actor_hash text not null check (char_length(actor_hash) = 64),
  window_seconds integer not null check (window_seconds in (2, 60)),
  window_started_at timestamptz not null,
  attempts integer not null check (attempts > 0),
  primary key (beacon_id, actor_hash, window_seconds)
);

alter table public.beacon_chat_reports enable row level security;
alter table public.beacon_chat_rate_limits enable row level security;
revoke all on table public.beacon_chat_reports, public.beacon_chat_rate_limits from anon, authenticated;
grant all on table public.beacon_chat_reports, public.beacon_chat_rate_limits to service_role;

-- Atomically enforces per-viewer chat windows using database time.
create or replace function public.consume_beacon_chat_limit(
  p_beacon_id uuid,
  p_actor_hash text,
  p_window_seconds integer,
  p_max_attempts integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare current_attempts integer;
begin
  if p_window_seconds not in (2, 60) or p_max_attempts < 1 or char_length(p_actor_hash) <> 64 then
    return false;
  end if;
  insert into public.beacon_chat_rate_limits as limits (
    beacon_id, actor_hash, window_seconds, window_started_at, attempts
  ) values (p_beacon_id, p_actor_hash, p_window_seconds, pg_catalog.now(), 1)
  on conflict (beacon_id, actor_hash, window_seconds) do update
  set window_started_at = case
        when limits.window_started_at <= pg_catalog.now() - pg_catalog.make_interval(secs => p_window_seconds)
          then pg_catalog.now() else limits.window_started_at end,
      attempts = case
        when limits.window_started_at <= pg_catalog.now() - pg_catalog.make_interval(secs => p_window_seconds)
          then 1 else limits.attempts + 1 end
  returning attempts into current_attempts;
  return current_attempts <= p_max_attempts;
end;
$$;

revoke all on function public.consume_beacon_chat_limit(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_beacon_chat_limit(uuid, text, integer, integer) to service_role;

-- Reads only visible messages for a valid capability link.
create or replace function public.get_chat(
  p_slug text,
  p_before timestamptz default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  client_message_id uuid,
  sender_kind text,
  sender_name text,
  body text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select message.id, message.client_message_id, message.sender_kind,
         message.sender_name, message.body, message.created_at
  from public.beacons as beacon
  join public.beacon_messages as message on message.beacon_id = beacon.id
  where beacon.slug = p_slug
    and public.can_view_beacon(p_slug)
    and beacon.chat_mode <> 'off'
    and message.deleted_at is null
    and (p_before is null or message.created_at < p_before)
  order by message.created_at desc
  limit least(greatest(p_limit, 1), 50);
$$;

revoke all on function public.get_chat(text, timestamptz, integer) from public;
grant execute on function public.get_chat(text, timestamptz, integer) to anon, authenticated;

-- Adds the chat mode needed to decide whether the viewer may send.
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
      'chat_mode', beacon.chat_mode,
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
        'seq', recent.seq, 'recorded_at', recent.recorded_at, 'lat', recent.lat, 'lng', recent.lng,
        'accuracy', recent.accuracy,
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

-- Broadcasts inserted messages and soft deletions to private viewers.
create or replace function public.broadcast_beacon_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare message_slug text;
begin
  select beacon.slug into message_slug
  from public.beacons as beacon where beacon.id = new.beacon_id;
  if tg_op = 'UPDATE' then
    if new.deleted_at is null then return null; end if;
    perform realtime.send(
      payload => pg_catalog.jsonb_build_object('id', new.id, 'deleted', true),
      event => 'chat', topic => 'beacon:' || message_slug, private => true
    );
  else
    perform realtime.send(
      payload => pg_catalog.jsonb_build_object(
        'id', new.id, 'client_message_id', new.client_message_id,
        'sender_kind', new.sender_kind, 'sender_name', new.sender_name,
        'body', new.body, 'created_at', new.created_at
      ),
      event => 'chat', topic => 'beacon:' || message_slug, private => true
    );
  end if;
  return null;
end;
$$;

revoke all on function public.broadcast_beacon_message() from public, anon, authenticated;
create trigger beacon_message_broadcast
after insert or update of deleted_at on public.beacon_messages
for each row execute function public.broadcast_beacon_message();

-- Exposes the active chat mode for the lightweight viewer-state refresh.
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
    'server_now', pg_catalog.now()
  )
  from public.beacons as beacon
  where beacon.slug = p_slug and public.can_view_beacon(p_slug);
$$;

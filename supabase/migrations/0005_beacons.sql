-- 0005_beacons.sql
-- A beacon is one shared live session. Broadcasters are signed-in users (owner_id).
-- All writes happen through service-role Edge Functions / SECURITY DEFINER functions.

create table public.beacons (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  client_ref    text check (char_length(client_ref) <= 64),   -- idempotency key from the app, e.g. "plan:12"
  slug          text not null unique,                         -- public, unguessable (see new_slug())
  alias         text not null default 'Anonymous' check (char_length(alias) between 1 and 32),
  title         text check (char_length(title) <= 80),
  sport         text check (sport in ('RUNNING','CYCLING','HIKING','WALKING')),
  status        text not null default 'live' check (status in ('live','paused','ended')),
  visibility    text not null default 'link' check (visibility in ('link','private')),
  chat_mode     text not null default 'members' check (chat_mode in ('off','owner_only','members')),
  show_speed    boolean not null default true,
  delay_seconds int not null default 0 check (delay_seconds between 0 and 3600),  -- informational: the device applies the delay
  route         jsonb check (route is null or pg_column_size(route) <= 400000),   -- {polyline:[[lat,lng]..], waypoints:[..]}
  stats         jsonb,                                                            -- {dist_km, elapsed_s, eta_ms, next_wp, plan_day, plan_days}
  started_at    timestamptz not null default now(),
  ended_at      timestamptz,
  expires_at    timestamptz not null,
  last_point_at timestamptz,
  last_seq      bigint not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- One resumable (not ended) beacon per owner + client_ref, e.g. one link for a whole multi-day plan.
create unique index beacons_owner_client_ref_key
  on public.beacons (owner_id, client_ref)
  where client_ref is not null and status <> 'ended';

create index beacons_owner_idx   on public.beacons (owner_id, created_at desc);
create index beacons_expires_idx on public.beacons (expires_at);

create trigger beacons_set_updated_at
  before update on public.beacons
  for each row execute function public.set_updated_at();

alter table public.beacons enable row level security;

create policy "beacons: owner can read" on public.beacons
  for select to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.beacons from anon;
revoke insert, update, delete on public.beacons from authenticated;

-- Making a beacon private rotates its slug automatically, which also disconnects viewers
-- (see the state trigger below). The owner can still open it.
create or replace function public.beacons_rotate_on_private()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.visibility = 'private' and old.visibility <> 'private' and new.slug = old.slug then
    new.slug := public.new_slug();
  end if;
  return new;
end
$$;

create trigger beacons_rotate_on_private
  before update of visibility on public.beacons
  for each row execute function public.beacons_rotate_on_private();

-- Tell connected viewers about state changes. Point uploads touch only last_point_at/last_seq,
-- which are deliberately NOT in the column list, so they do not trigger this.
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
                  expires_at, ended_at, slug, visibility
  on public.beacons
  for each row
  when (old.* is distinct from new.*)
  execute function public.broadcast_beacon_state();

-- Atomic, idempotent create with plan limits. Service role only (called by beacon-create).
create or replace function public.create_beacon(
  p_owner            uuid,
  p_client_ref       text,
  p_alias            text,
  p_title            text,
  p_sport            text,
  p_chat_mode        text,
  p_show_speed       boolean,
  p_delay_seconds    int,
  p_expires_in_hours int,
  p_route            jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pl     public.plans;
  b      public.beacons;
  active int;
  hrs    int;
  new_id uuid;
  s      text;
  tries  int := 0;
begin
  select * into pl from public.current_plan(p_owner);
  hrs := greatest(1, least(coalesce(p_expires_in_hours, 12), pl.max_expiry_hours));

  if p_route is not null
     and jsonb_array_length(coalesce(p_route -> 'polyline', '[]'::jsonb)) > pl.max_route_points then
    raise exception 'route_too_large' using errcode = 'PT413';
  end if;

  -- Resume an existing beacon for the same client_ref (e.g. day 2 of the same plan).
  if p_client_ref is not null then
    select * into b from public.beacons
      where owner_id = p_owner and client_ref = p_client_ref and status <> 'ended'
      limit 1;
    if found then
      if b.expires_at > now() then
        -- A deliberate create call resumes the same link and renews it within the plan cap.
        update public.beacons
           set status = 'live',
               alias = p_alias,
               title = p_title,
               sport = p_sport,
               chat_mode = p_chat_mode,
               show_speed = p_show_speed,
               delay_seconds = p_delay_seconds,
               route = p_route,
               expires_at = now() + make_interval(hours => hrs)
         where id = b.id
         returning * into b;
        return jsonb_build_object('id', b.id, 'slug', b.slug, 'status', b.status,
                                  'expires_at', b.expires_at, 'existing', true);
      end if;
      update public.beacons set status = 'ended', ended_at = now() where id = b.id;
    end if;
  end if;

  select count(*) into active from public.beacons
    where owner_id = p_owner and status in ('live','paused') and expires_at > now();
  if active >= pl.max_active_beacons then
    raise exception 'active_beacon_limit' using errcode = 'PT403';
  end if;

  loop
    tries := tries + 1;
    s := public.new_slug();
    begin
      insert into public.beacons
        (owner_id, client_ref, slug, alias, title, sport, chat_mode, show_speed,
         delay_seconds, route, expires_at)
      values
        (p_owner, p_client_ref, s, p_alias, p_title, p_sport, p_chat_mode, p_show_speed,
         p_delay_seconds, p_route, now() + make_interval(hours => hrs))
      returning id into new_id;
      exit;
    exception when unique_violation then
      if tries >= 3 then raise; end if;
    end;
  end loop;

  select * into b from public.beacons where id = new_id;
  return jsonb_build_object('id', b.id, 'slug', b.slug, 'status', b.status,
                            'expires_at', b.expires_at, 'existing', false);
end
$$;

revoke all on function public.create_beacon(uuid, text, text, text, text, text, boolean, int, int, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_beacon(uuid, text, text, text, text, text, boolean, int, int, jsonb)
  to service_role;

-- Owner resets the share link (old link stops working, current viewers are disconnected).
create or replace function public.rotate_beacon_slug(p_beacon uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  s   text := public.new_slug();
begin
  if uid is null then
    raise exception 'unauthorized' using errcode = 'PT401';
  end if;
  update public.beacons set slug = s
    where id = p_beacon and owner_id = uid and status <> 'ended';
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  return jsonb_build_object('slug', s);
end
$$;

revoke all on function public.rotate_beacon_slug(uuid) from public, anon, authenticated;
grant execute on function public.rotate_beacon_slug(uuid) to authenticated;

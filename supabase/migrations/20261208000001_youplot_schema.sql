-- YouPlot backend: complete schema (replaces every earlier migration).
-- Run after 20261208000000_wipe_schema.sql on a database that holds no data.
--
-- Accounts are email-code accounts owned by YouPlot (see /api/auth/* in the web app).
-- Supabase Auth only issues anonymous viewer sessions, so no table references auth.users.

-- ═══════════════ Extensions and helpers ═══════════════

-- Extensions and small helpers used by later migrations.

-- pgcrypto lives in the "extensions" schema on Supabase (used for random slugs).
create extension if not exists pgcrypto with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end
$$;

-- True when the caller signed in with signInAnonymously() (a viewer without an account).
create or replace function public.is_anonymous_user()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
$$;

-- Unguessable, URL-safe, 22-character slug (128 bits of randomness).
-- base64 of 16 bytes is 24 chars ending in "=="; translate() drops "=" and makes it URL-safe.
create or replace function public.new_slug()
returns text
language sql
volatile
set search_path = ''
as $$
  select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_')
$$;

revoke all on function public.new_slug() from public, anon, authenticated;
grant execute on function public.new_slug() to service_role;

-- ═══════════════ Rate limiter ═══════════════

-- Tiny fixed-window rate limiter used by RPCs and Edge Functions.

create table public.rate_limits (
  key          text        not null,
  window_start timestamptz not null,
  hits         int         not null default 0,
  primary key (key, window_start)
);

alter table public.rate_limits enable row level security;   -- no policies: service/definer only
revoke all on public.rate_limits from anon, authenticated;

-- Returns true while the caller is within the limit, false once it is exceeded.
-- Note: when called inside a function that then RAISEs, the increment is rolled back,
-- so a blocked caller stays blocked until the window rolls over (which is what we want).
create or replace function public.check_rate_limit(p_key text, p_max int, p_window_seconds int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  w timestamptz;
  h int;
begin
  w := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into public.rate_limits as r (key, window_start, hits)
  values (p_key, w, 1)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits into h;

  return h <= p_max;
end
$$;

revoke all on function public.check_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, int, int) to service_role;

create or replace function public.purge_rate_limits()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.rate_limits where window_start < now() - interval '1 day';
$$;

revoke all on function public.purge_rate_limits() from public, anon, authenticated;
grant execute on function public.purge_rate_limits() to service_role;

-- ═══════════════ Profiles and email-code accounts ═══════════════

-- One profile per person: broadcasters and chat users with email-code accounts, and
-- anonymous Supabase viewers (they need a row so reports can reference them).
-- The display name is what other people see in chat.

create table public.profiles (
  id                     uuid primary key,
  display_name           text not null default 'Guest'
                           check (char_length(display_name) between 1 and 32
                                  and display_name = btrim(display_name)
                                  and display_name !~ '[[:cntrl:]]'),
  name_set               boolean not null default false,   -- chat requires the user to have chosen a name
  deletion_requested_at  timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;

-- Users can read only their own profile. Writes go through the account API (service role).
create policy "profiles: read own" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;

-- Anonymous Supabase viewers get a profile row when they are created and lose it when they are deleted.
-- Email-code accounts are created by consume_account_auth_code() and are never touched here.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.handle_deleted_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.profiles p
  where p.id = old.id
    and not exists (select 1 from public.account_users a where a.id = old.id);
  return old;
end
$$;

create trigger on_auth_user_deleted
  after delete on auth.users
  for each row execute function public.handle_deleted_user();

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_deleted_user() from public, anon, authenticated;

-- Profiles for anonymous users that already exist.
insert into public.profiles (id)
select id from auth.users
on conflict (id) do nothing;

-- Source: custom email-code accounts
-- YouPlot owns accounts. The web app (/api/auth/*) emails a code, stores only hashes here,
-- and issues Supabase-compatible access tokens plus rotating refresh tokens.

create table public.account_users (
  id uuid primary key references public.profiles(id) on delete cascade,
  email text not null unique check (email = lower(btrim(email))),
  created_at timestamptz not null default now()
);

create table public.account_auth_codes (
  email text primary key check (email = lower(btrim(email))),
  code_hash text not null,
  code_expires_at timestamptz not null,
  attempts int not null default 0 check (attempts >= 0),
  sends_in_window int not null default 1 check (sends_in_window > 0),
  window_started_at timestamptz not null default now(),
  last_sent_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.account_refresh_tokens (
  token_hash text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  family_id uuid not null,
  rotated_at timestamptz,
  revoked_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index account_refresh_tokens_family_idx on public.account_refresh_tokens(family_id);
create index account_refresh_tokens_user_idx on public.account_refresh_tokens(user_id);

alter table public.account_users enable row level security;
alter table public.account_auth_codes enable row level security;
alter table public.account_refresh_tokens enable row level security;
revoke all on public.account_users, public.account_auth_codes, public.account_refresh_tokens from anon, authenticated;

-- Creates or replaces a code after applying per-email resend and hourly limits.
create or replace function public.issue_account_auth_code(p_email text, p_code_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  code_row public.account_auth_codes;
  now_at timestamptz := now();
  window_started timestamptz;
  sends int;
begin
  if p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or coalesce(p_code_hash, '') = '' then
    raise exception 'invalid_request' using errcode = 'PT400';
  end if;

  select * into code_row from public.account_auth_codes where email = p_email for update;
  if found and now_at - code_row.last_sent_at < interval '60 seconds' then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;

  window_started := case when not found or now_at - code_row.window_started_at >= interval '1 hour'
    then now_at else code_row.window_started_at end;
  sends := case when not found or window_started = now_at then 1 else code_row.sends_in_window + 1 end;
  if sends > 5 then raise exception 'rate_limited' using errcode = 'PT429'; end if;

  insert into public.account_auth_codes as code (
    email, code_hash, code_expires_at, attempts, sends_in_window, window_started_at, last_sent_at, updated_at
  ) values (
    p_email, p_code_hash, now_at + interval '10 minutes', 0, sends, window_started, now_at, now_at
  ) on conflict (email) do update set
    code_hash = excluded.code_hash,
    code_expires_at = excluded.code_expires_at,
    attempts = excluded.attempts,
    sends_in_window = excluded.sends_in_window,
    window_started_at = excluded.window_started_at,
    last_sent_at = excluded.last_sent_at,
    updated_at = excluded.updated_at;
end
$$;

-- Consumes one code atomically and creates the corresponding custom profile if needed.
create or replace function public.consume_account_auth_code(p_email text, p_code_hash text)
returns table(user_id uuid, user_email text, display_name text, name_set boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  code_row public.account_auth_codes;
  account_row public.account_users;
  profile_row public.profiles;
  new_user_id uuid;
begin
  select * into code_row from public.account_auth_codes where email = p_email for update;
  if not found or code_row.code_hash <> p_code_hash or code_row.code_expires_at <= now() or code_row.attempts >= 5 then
    if found and code_row.code_expires_at > now() then
      update public.account_auth_codes
      set attempts = attempts + 1,
          code_expires_at = case when attempts + 1 >= 5 then to_timestamp(0) else code_expires_at end,
          updated_at = now()
      where email = p_email;
    end if;
    return;
  end if;

  update public.account_auth_codes
  set code_expires_at = to_timestamp(0), updated_at = now()
  where email = p_email;

  select * into account_row from public.account_users where email = p_email;
  if not found then
    new_user_id := pg_catalog.gen_random_uuid();
    insert into public.profiles(id, display_name, name_set) values (new_user_id, 'Guest', false);
    insert into public.account_users(id, email) values (new_user_id, p_email);
    select * into account_row from public.account_users where id = new_user_id;
  end if;

  select * into profile_row from public.profiles where id = account_row.id;
  return query select account_row.id, account_row.email, profile_row.display_name, profile_row.name_set;
end
$$;

-- Marks one refresh token used and returns its family only once.
create or replace function public.consume_account_refresh_token(p_token_hash text)
returns table(user_id uuid, family_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  token_row public.account_refresh_tokens;
begin
  select * into token_row from public.account_refresh_tokens where token_hash = p_token_hash for update;
  if not found or token_row.revoked_at is not null or token_row.expires_at <= now() then return; end if;
  if token_row.rotated_at is not null then
    update public.account_refresh_tokens as token
    set revoked_at = now()
    where token.family_id = token_row.family_id and token.revoked_at is null;
    return;
  end if;

  update public.account_refresh_tokens set rotated_at = now() where token_hash = p_token_hash;
  return query select token_row.user_id, token_row.family_id;
end
$$;

-- Revokes a complete session family during sign-out.
create or replace function public.revoke_account_refresh_family(p_token_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  token_row public.account_refresh_tokens;
begin
  select * into token_row from public.account_refresh_tokens where token_hash = p_token_hash;
  if found then
    update public.account_refresh_tokens set revoked_at = now()
    where family_id = token_row.family_id and revoked_at is null;
  end if;
end
$$;

revoke all on function public.issue_account_auth_code(text, text) from public, anon, authenticated;
revoke all on function public.consume_account_auth_code(text, text) from public, anon, authenticated;
revoke all on function public.consume_account_refresh_token(text) from public, anon, authenticated;
revoke all on function public.revoke_account_refresh_family(text) from public, anon, authenticated;
grant execute on function public.issue_account_auth_code(text, text) to service_role;
grant execute on function public.consume_account_auth_code(text, text) to service_role;
grant execute on function public.consume_account_refresh_token(text) to service_role;
grant execute on function public.revoke_account_refresh_family(text) to service_role;

-- ═══════════════ Plans and entitlements ═══════════════

-- Plan limits live in data, not code, so you can tune them without a deploy.
-- The numbers below are PLACEHOLDERS. Adjust them to your pricing.
-- Payments are out of scope here: a Paystack webhook (Edge Function using the service role)
-- should upsert into public.entitlements; the app must never write to it.

create table public.plans (
  id                   text primary key,
  max_active_beacons   int not null check (max_active_beacons > 0),
  max_expiry_hours     int not null check (max_expiry_hours > 0),   -- how far ahead expires_at may be
  max_retain_hours     int not null check (max_retain_hours >= 0),  -- replay time after a beacon ends
  max_media_per_beacon int not null check (max_media_per_beacon >= 0),
  max_route_points     int not null default 5000
);

insert into public.plans (id, max_active_beacons, max_expiry_hours, max_retain_hours, max_media_per_beacon)
values ('free', 1, 24, 168, 30),
       ('pro',  3, 168, 720, 200)
on conflict (id) do nothing;

alter table public.plans enable row level security;
create policy "plans: readable by everyone" on public.plans
  for select to anon, authenticated using (true);
revoke insert, update, delete on public.plans from anon, authenticated;

create table public.entitlements (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  plan_id      text not null references public.plans(id),
  valid_until  timestamptz,                    -- null = no expiry
  source       text not null default 'manual', -- 'manual' | 'paystack' | ...
  external_ref text,
  updated_at   timestamptz not null default now()
);

create trigger entitlements_set_updated_at
  before update on public.entitlements
  for each row execute function public.set_updated_at();

alter table public.entitlements enable row level security;
create policy "entitlements: read own" on public.entitlements
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.entitlements from anon;
revoke insert, update, delete on public.entitlements from authenticated;

-- Effective plan for a user (falls back to 'free' when there is no active entitlement).
create or replace function public.current_plan(p_user uuid)
returns public.plans
language sql
stable
security definer
set search_path = ''
as $$
  select p.*
  from public.plans p
  where p.id = coalesce(
    (select e.plan_id from public.entitlements e
      where e.user_id = p_user and (e.valid_until is null or e.valid_until > now())),
    'free')
$$;

revoke all on function public.current_plan(uuid) from public, anon, authenticated;
grant execute on function public.current_plan(uuid) to service_role;

-- The signed-in user's own plan and limits (for the app to display).
create or replace function public.my_plan()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(p) from public.current_plan((select auth.uid())) p
$$;

revoke all on function public.my_plan() from public, anon, authenticated;
grant execute on function public.my_plan() to authenticated;

-- ═══════════════ Beacons ═══════════════

-- A beacon is one shared live session. Broadcasters are signed-in users (owner_id).
-- All writes happen through service-role Edge Functions / SECURITY DEFINER functions.

create table public.beacons (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles(id) on delete cascade,
  client_ref    text check (char_length(client_ref) <= 64),   -- idempotency key from the app, e.g. "plan:12"
  slug          text not null unique,                         -- public, unguessable (see new_slug())
  alias         text not null default 'Anonymous' check (char_length(alias) between 1 and 32),
  title         text check (char_length(title) <= 80),
  sport         text check (sport in ('RUNNING','CYCLING','HIKING','WALKING')),
  status        text not null default 'live' check (status in ('live','paused','ended')),
  visibility    text not null default 'link' check (visibility in ('link','private')),
  chat_mode     text not null default 'members' check (chat_mode in ('off','owner_only','members')),
  show_speed    boolean not null default true,
  gallery_enabled boolean not null default true,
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

-- Atomic, idempotent create with plan limits, serialized per owner. Service role only (called by beacon-create).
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
  if p_owner is null then
    raise exception 'owner_required' using errcode = 'PT400';
  end if;

  -- Keep same-owner create, resume, and plan-cap checks in one serialized transaction.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_owner::text), 741302);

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

-- Tell viewers when a beacon changes (and disconnect them when its link is reset).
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

-- Ended beacons stay replayable for the plan's retention, capped at seven days.
create or replace function public.apply_default_ended_beacon_retention()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  plan_retention_hours int;
begin
  if old.status <> 'ended' and new.status = 'ended' and new.expires_at <= now() then
    select owner_plan.max_retain_hours into plan_retention_hours
    from public.current_plan(new.owner_id) as owner_plan;

    new.expires_at := now() + make_interval(
      hours => least(168, greatest(0, coalesce(plan_retention_hours, 168)))
    );
  end if;
  return new;
end
$$;

revoke all on function public.apply_default_ended_beacon_retention()
  from public, anon, authenticated;

create trigger beacons_default_ended_retention
before update of status, expires_at on public.beacons
for each row
when (old.status <> 'ended' and new.status = 'ended')
execute function public.apply_default_ended_beacon_retention();

-- ═══════════════ GPS points ═══════════════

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

-- ═══════════════ Chat ═══════════════

-- Live chat. Reading is open to anyone who can view the beacon (including anonymous viewers).
-- Posting requires a real account: Android users, or a web "quick account" (email code / Google).

create table public.beacon_messages (
  id          uuid primary key default gen_random_uuid(),
  beacon_id   uuid not null references public.beacons(id) on delete cascade,
  sender_id   uuid references public.profiles(id) on delete set null,
  sender_kind text not null check (sender_kind in ('owner','member')),
  sender_name text not null check (char_length(sender_name) between 1 and 32),
  body        text not null check (char_length(body) between 1 and 500),
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  client_message_id uuid           -- makes browser retries idempotent
);
create unique index beacon_messages_client_message_key
  on public.beacon_messages (beacon_id, sender_id, client_message_id);
create index beacon_messages_beacon_idx on public.beacon_messages (beacon_id, created_at desc);
create index beacon_messages_sender_idx on public.beacon_messages (sender_id);

create table public.beacon_muted_users (
  beacon_id uuid not null references public.beacons(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  muted_at  timestamptz not null default now(),
  primary key (beacon_id, user_id)
);

create table public.beacon_message_reports (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references public.beacon_messages(id) on delete cascade,
  reporter_id uuid references public.profiles(id) on delete set null,
  reason      text check (char_length(reason) <= 200),
  created_at  timestamptz not null default now(),
  unique (message_id, reporter_id)
);

alter table public.beacon_messages        enable row level security;
alter table public.beacon_muted_users     enable row level security;
alter table public.beacon_message_reports enable row level security;

create policy "messages: beacon owner can read" on public.beacon_messages
  for select to authenticated
  using (exists (select 1 from public.beacons b
                 where b.id = beacon_messages.beacon_id and b.owner_id = (select auth.uid())));

create policy "muted: beacon owner can read" on public.beacon_muted_users
  for select to authenticated
  using (exists (select 1 from public.beacons b
                 where b.id = beacon_muted_users.beacon_id and b.owner_id = (select auth.uid())));

create policy "reports: beacon owner can read" on public.beacon_message_reports
  for select to authenticated
  using (exists (select 1
                 from public.beacon_messages m
                 join public.beacons b on b.id = m.beacon_id
                 where m.id = beacon_message_reports.message_id and b.owner_id = (select auth.uid())));

revoke all on public.beacon_messages, public.beacon_muted_users, public.beacon_message_reports from anon;
revoke insert, update, delete on public.beacon_messages, public.beacon_muted_users, public.beacon_message_reports
  from authenticated;

-- Broadcast new and deleted messages.
create or replace function public.broadcast_chat_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s text;
begin
  select slug into s from public.beacons where id = new.beacon_id;
  if s is null then
    return null;
  end if;

  if tg_op = 'INSERT' then
    perform realtime.send(
      jsonb_build_object('id', new.id, 'sender_kind', new.sender_kind, 'sender_name', new.sender_name,
                         'body', new.body, 'created_at', new.created_at),
      'chat', 'beacon:' || s, true);
  elsif tg_op = 'UPDATE' and old.deleted_at is null and new.deleted_at is not null then
    perform realtime.send(jsonb_build_object('id', new.id), 'chat_deleted', 'beacon:' || s, true);
  end if;
  return null;
end
$$;

create trigger beacon_messages_broadcast_insert
  after insert on public.beacon_messages
  for each row execute function public.broadcast_chat_event();

create trigger beacon_messages_broadcast_delete
  after update of deleted_at on public.beacon_messages
  for each row execute function public.broadcast_chat_event();

-- ═══════════════ Gallery and Storage ═══════════════

-- Gallery. Photo bytes live in a PRIVATE Storage bucket; metadata lives in beacon_media.
-- Upload path:  owner uploads directly to  <beacon_id>/<media_id>.<ext>  (+ optional <media_id>_t.jpg)
--               with their own JWT, then calls the beacon-media-commit Edge Function, which
--               verifies size/type, enforces plan limits and inserts the row.
-- View path:    viewers get short-lived signed URLs from the beacon-media-urls Edge Function.

create table public.beacon_media (
  id           uuid primary key,                      -- generated by the client, used in the storage path
  beacon_id    uuid not null references public.beacons(id) on delete cascade,
  storage_path text not null,
  thumb_path   text,
  mime         text not null check (mime in ('image/jpeg','image/png','image/webp')),
  bytes        int  not null check (bytes > 0 and bytes <= 8000000),
  width        int  check (width  between 1 and 20000),
  height       int  check (height between 1 and 20000),
  lat          double precision check (lat between -90 and 90),
  lng          double precision check (lng between -180 and 180),
  caption      text check (char_length(caption) <= 200),
  taken_at     timestamptz,
  created_at   timestamptz not null default now(),
  deleted_at   timestamptz
);
create index beacon_media_beacon_idx on public.beacon_media (beacon_id, created_at desc);

alter table public.beacon_media enable row level security;

create policy "media: beacon owner can read" on public.beacon_media
  for select to authenticated
  using (exists (select 1 from public.beacons b
                 where b.id = beacon_media.beacon_id and b.owner_id = (select auth.uid())));

revoke all on public.beacon_media from anon;
revoke insert, update, delete on public.beacon_media from authenticated;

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

create trigger beacon_media_broadcast_insert
  after insert on public.beacon_media
  for each row execute function public.broadcast_media_event();

create trigger beacon_media_broadcast_delete
  after update of deleted_at on public.beacon_media
  for each row execute function public.broadcast_media_event();

-- ─────────────── Storage bucket + policies ───────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('beacon-media', 'beacon-media', false, 8000000,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public             = false,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "beacon-media: owner can read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'beacon-media'
    and exists (select 1 from public.beacons b
                where b.id::text = (storage.foldername(name))[1]
                  and b.owner_id = (select auth.uid()))
  );

create policy "beacon-media: owner can delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'beacon-media'
    and exists (select 1 from public.beacons b
                where b.id::text = (storage.foldername(name))[1]
                  and b.owner_id = (select auth.uid()))
  );

-- ═══════════════ Realtime access rules ═══════════════

-- Viewer access rules. The Realtime topic is  beacon:<slug>.
--
--  * Viewers (anonymous sign-in or full accounts) may RECEIVE on a topic only if they can view the beacon.
--  * There is deliberately NO insert policy: clients can never send on these channels, so nobody can
--    spoof positions or chat. Everything is produced by database triggers (realtime.send).
--
-- Also turn on "Allow public access" = OFF (private-only channels) in Dashboard > Realtime Settings.

-- Internal helper: the beacon a given slug resolves to for the current caller, or NULL.
create or replace function public.viewable_beacon(p_slug text)
returns public.beacons
language sql
stable
security definer
set search_path = ''
as $$
  select b.*
  from public.beacons b
  where b.slug = p_slug
    and b.expires_at > now()
    and (b.visibility = 'link' or b.owner_id = (select auth.uid()))
  limit 1
$$;

revoke all on function public.viewable_beacon(text) from public, anon, authenticated;
grant execute on function public.viewable_beacon(text) to service_role;

create or replace function public.can_view_beacon(p_slug text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (public.viewable_beacon(p_slug)).id is not null
$$;

revoke all on function public.can_view_beacon(text) from public, anon, authenticated;
grant execute on function public.can_view_beacon(text) to anon, authenticated;

create policy "beacon viewers can receive" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and split_part((select realtime.topic()), ':', 1) = 'beacon'
    and public.can_view_beacon(split_part((select realtime.topic()), ':', 2))
  );

-- ═══════════════ Viewer read RPCs ═══════════════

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

-- Keep viewer reads public and expose only the approved RPCs.
revoke all on function public.get_beacon_snapshot(text) from public, anon, authenticated;
revoke all on function public.get_points_since(text, bigint, int) from public, anon, authenticated;
revoke all on function public.get_chat(text, timestamptz, int) from public, anon, authenticated;
revoke all on function public.get_media_paths(text) from public, anon, authenticated;
grant execute on function public.get_beacon_snapshot(text) to anon, authenticated;
grant execute on function public.get_points_since(text, bigint, int) to anon, authenticated;
grant execute on function public.get_chat(text, timestamptz, int) to anon, authenticated;
grant execute on function public.get_media_paths(text) to anon, authenticated;

-- ═══════════════ Chat moderation RPCs ═══════════════

-- Account-authorized chat write and moderation RPCs.

-- Beacon owner deletes any message; a member can delete their own.
create or replace function public.delete_chat_message(p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  m   public.beacon_messages;
  b   public.beacons;
begin
  if uid is null then
    raise exception 'unauthorized' using errcode = 'PT401';
  end if;
  select * into m from public.beacon_messages where id = p_message_id and deleted_at is null;
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  select * into b from public.beacons where id = m.beacon_id;
  if b.owner_id <> uid and m.sender_id is distinct from uid then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;
  update public.beacon_messages set deleted_at = now() where id = m.id;
end
$$;

-- Beacon owner mutes (or unmutes) the sender of a message. Muted users can still read.
create or replace function public.mute_chat_user(p_message_id uuid, p_muted boolean default true)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  m   public.beacon_messages;
  b   public.beacons;
begin
  if uid is null then
    raise exception 'unauthorized' using errcode = 'PT401';
  end if;
  select * into m from public.beacon_messages where id = p_message_id;
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  select * into b from public.beacons where id = m.beacon_id;
  if b.owner_id <> uid then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;
  if m.sender_id is null or m.sender_id = uid then
    raise exception 'invalid_target' using errcode = 'PT400';
  end if;

  if coalesce(p_muted, true) then
    insert into public.beacon_muted_users (beacon_id, user_id)
    values (b.id, m.sender_id)
    on conflict do nothing;
  else
    delete from public.beacon_muted_users where beacon_id = b.id and user_id = m.sender_id;
  end if;
end
$$;

-- Anyone who can see the beacon (including anonymous viewers) can report a message.
create or replace function public.report_chat_message(p_message_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  m   public.beacon_messages;
  b   public.beacons;
begin
  if uid is null then
    raise exception 'unauthorized' using errcode = 'PT401';
  end if;
  select * into m from public.beacon_messages where id = p_message_id;
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  b := public.viewable_beacon((select x.slug from public.beacons x where x.id = m.beacon_id));
  if b.id is null then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if not public.check_rate_limit('report:' || uid::text, 10, 3600) then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
  insert into public.beacon_message_reports (message_id, reporter_id, reason)
  values (m.id, uid, left(btrim(coalesce(p_reason, '')), 200))
  on conflict do nothing;
end
$$;


-- Only authenticated account sessions can post, moderate, or report chat.
revoke all on function public.delete_chat_message(uuid) from public, anon, authenticated;
revoke all on function public.mute_chat_user(uuid, boolean) from public, anon, authenticated;
revoke all on function public.report_chat_message(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_chat_message(uuid) to authenticated;
grant execute on function public.mute_chat_user(uuid, boolean) to authenticated;
grant execute on function public.report_chat_message(uuid, text) to authenticated;

-- ═══════════════ Maintenance helpers ═══════════════

-- Helpers used by the scheduled beacon-purge function and by account deletion.
-- All are service-role only.

-- Live/paused beacons nobody has sent a point to for 24h are ended, so they stop being "live".
create or replace function public.end_stale_beacons()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  with stale_beacons as (
    select beacon.id,
           least(168, greatest(0, owner_plan.max_retain_hours)) as retain_hours
    from public.beacons as beacon
    cross join lateral public.current_plan(beacon.owner_id) as owner_plan
    where beacon.status in ('live', 'paused')
      and coalesce(beacon.last_point_at, beacon.started_at) < now() - interval '24 hours'
  )
  update public.beacons as beacon
     set status = 'ended',
         ended_at = now(),
         expires_at = now() + make_interval(hours => stale_beacons.retain_hours)
    from stale_beacons
   where beacon.id = stale_beacons.id;

  get diagnostics n = row_count;
  return n;
end
$$;

-- Beacons whose viewing window has passed. The Edge Function deletes their Storage folder
-- (SQL deletes do not remove stored files) and then deletes the row.
create or replace function public.expired_beacon_ids(p_limit int default 50)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.beacons
  where expires_at < now()
  order by expires_at
  limit greatest(1, least(coalesce(p_limit, 50), 200))
$$;

-- Before deleting an account: blank out that user's chat messages everywhere.
create or replace function public.anonymize_user_messages(p_user uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  update public.beacon_messages
     set sender_name = 'Deleted user',
         body        = '[deleted]',
         deleted_at  = coalesce(deleted_at, now()),
         sender_id   = null
   where sender_id = p_user;
  get diagnostics n = row_count;
  return n;
end
$$;

revoke all on function public.end_stale_beacons()              from public, anon, authenticated;
revoke all on function public.expired_beacon_ids(int)          from public, anon, authenticated;
revoke all on function public.anonymize_user_messages(uuid)    from public, anon, authenticated;
grant execute on function public.end_stale_beacons()           to service_role;
grant execute on function public.expired_beacon_ids(int)       to service_role;
grant execute on function public.anonymize_user_messages(uuid) to service_role;

-- ═══════════════ Posting chat ═══════════════

create function public.post_chat_message(
  p_slug text,
  p_body text,
  p_client_message_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  b public.beacons;
  prof public.profiles;
  kind text;
  clean text;
  m public.beacon_messages;
begin
  if uid is null then
    raise exception 'unauthorized' using errcode = 'PT401';
  end if;
  if public.is_anonymous_user() then
    raise exception 'account_required' using errcode = 'PT403';
  end if;

  b := public.viewable_beacon(p_slug);
  if b.id is null then
    raise exception 'not_found' using errcode = 'PT404';
  end if;

  clean := btrim(regexp_replace(coalesce(p_body, ''), '[[:cntrl:]]', ' ', 'g'));
  clean := regexp_replace(clean, '\s{2,}', ' ', 'g');
  if char_length(clean) < 1 or char_length(clean) > 500 then
    raise exception 'invalid_body' using errcode = 'PT400';
  end if;

  if p_client_message_id is not null then
    select * into m from public.beacon_messages
    where beacon_id = b.id and sender_id = uid and client_message_id = p_client_message_id;
    if found then
      if m.body is distinct from clean then
        raise exception 'idempotency_conflict' using errcode = 'PT409';
      end if;
      return jsonb_build_object('id', m.id, 'created_at', m.created_at,
                                'sender_kind', m.sender_kind, 'sender_name', m.sender_name,
                                'body', m.body, 'is_mine', true);
    end if;
  end if;

  if b.status = 'ended' or b.chat_mode = 'off' then
    raise exception 'chat_closed' using errcode = 'PT403';
  end if;

  kind := case when b.owner_id = uid then 'owner' else 'member' end;
  if b.chat_mode = 'owner_only' and kind <> 'owner' then
    raise exception 'chat_closed' using errcode = 'PT403';
  end if;
  if exists (select 1 from public.beacon_muted_users where beacon_id = b.id and user_id = uid) then
    raise exception 'muted' using errcode = 'PT403';
  end if;

  select * into prof from public.profiles where id = uid;
  if not found or not prof.name_set then
    raise exception 'name_required' using errcode = 'PT403';
  end if;

  if not public.check_rate_limit('chat10:' || uid::text || ':' || b.id::text, 5, 10)
     or not public.check_rate_limit('chat60:' || uid::text || ':' || b.id::text, 20, 60) then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;

  insert into public.beacon_messages (
    beacon_id, sender_id, sender_kind, sender_name, body, client_message_id
  ) values (b.id, uid, kind, prof.display_name, clean, p_client_message_id)
  on conflict (beacon_id, sender_id, client_message_id) do nothing
  returning * into m;

  if not found then
    select * into m from public.beacon_messages
    where beacon_id = b.id and sender_id = uid and client_message_id = p_client_message_id;
    if m.body is distinct from clean then
      raise exception 'idempotency_conflict' using errcode = 'PT409';
    end if;
  end if;

  return jsonb_build_object('id', m.id, 'created_at', m.created_at,
                            'sender_kind', m.sender_kind, 'sender_name', m.sender_name,
                            'body', m.body, 'is_mine', true);
end
$$;

revoke all on function public.post_chat_message(text, text, uuid) from public, anon, authenticated;
grant execute on function public.post_chat_message(text, text, uuid) to authenticated;

-- ═══════════════ Media commit ═══════════════

-- Keep media idempotency, plan-cap checks, and metadata insertion in one transaction.

create or replace function public.commit_beacon_media(
  p_owner_id uuid,
  p_beacon_id uuid,
  p_media_id uuid,
  p_storage_path text,
  p_thumb_path text,
  p_mime text,
  p_bytes int,
  p_width int,
  p_height int,
  p_lat double precision,
  p_lng double precision,
  p_caption text,
  p_taken_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.beacons;
  pl public.plans;
  existing_beacon uuid;
  media_count bigint;
  file_extension text;
begin
  if p_owner_id is null or p_beacon_id is null or p_media_id is null then
    raise exception 'media_commit_required' using errcode = 'PT400';
  end if;

  -- Serialize retries with the same media id, even if they target different beacons.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_media_id::text), 741303);

  select * into b
  from public.beacons
  where id = p_beacon_id and owner_id = p_owner_id
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if b.expires_at <= now() then
    raise exception 'gone' using errcode = 'PT410';
  end if;

  select beacon_id into existing_beacon
  from public.beacon_media
  where id = p_media_id;
  if found then
    if existing_beacon <> p_beacon_id then
      raise exception 'media_id_conflict' using errcode = 'PT409';
    end if;
    return jsonb_build_object('id', p_media_id, 'existing', true);
  end if;

  file_extension := case p_mime
    when 'image/jpeg' then 'jpg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if file_extension is null
     or p_storage_path is distinct from (p_beacon_id::text || '/' || p_media_id::text || '.' || file_extension)
     or (p_thumb_path is not null and
         p_thumb_path is distinct from (p_beacon_id::text || '/' || p_media_id::text || '_t.jpg')) then
    raise exception 'invalid_media_path' using errcode = 'PT400';
  end if;

  select * into pl from public.current_plan(p_owner_id);
  select count(*) into media_count
  from public.beacon_media
  where beacon_id = p_beacon_id and deleted_at is null;
  if media_count >= pl.max_media_per_beacon then
    raise exception 'media_limit' using errcode = 'PT403';
  end if;

  insert into public.beacon_media (
    id, beacon_id, storage_path, thumb_path, mime, bytes, width, height,
    lat, lng, caption, taken_at
  ) values (
    p_media_id, p_beacon_id, p_storage_path, p_thumb_path, p_mime, p_bytes,
    p_width, p_height, p_lat, p_lng, p_caption, p_taken_at
  );

  return jsonb_build_object('id', p_media_id, 'existing', false);
end
$$;

revoke all on function public.commit_beacon_media(
  uuid, uuid, uuid, text, text, text, int, int, int, double precision, double precision, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.commit_beacon_media(
  uuid, uuid, uuid, text, text, text, int, int, int, double precision, double precision, text, timestamptz
) to service_role;

-- ═══════════════ Media upload limits and account cleanup ═══════════════

-- Cap and serialize Storage uploads before beacon or account media cleanup.

create function public.can_upload_beacon_media(p_beacon_folder text, p_object_path text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  actor_id uuid;
  beacon_expiration timestamptz;
  account_deletion timestamptz;
  media_cap int;
  stored_media_count bigint;
  object_name text;
  media_stem text;
begin
  actor_id := auth.uid();
  if actor_id is null
     or p_beacon_folder is null
     or p_object_path is null
     or p_object_path !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(_t[.]jpg|[.](jpg|png|webp))$'
     or pg_catalog.split_part(p_object_path, '/', 1) is distinct from p_beacon_folder then
    return false;
  end if;

  select b.expires_at into beacon_expiration
  from public.beacons as b
  where b.id::text = p_beacon_folder
    and b.owner_id = actor_id
  for update;
  if not found then
    return false;
  end if;

  select p.deletion_requested_at into account_deletion
  from public.profiles as p
  where p.id = actor_id;
  if account_deletion is not null then
    return false;
  end if;

  if beacon_expiration <= pg_catalog.clock_timestamp() then
    return false;
  end if;

  select plan.max_media_per_beacon into media_cap
  from public.current_plan(actor_id) as plan;
  if media_cap is null then
    return false;
  end if;

  select count(*) into stored_media_count
  from storage.objects as object
  where object.bucket_id = 'beacon-media'
    and object.name like p_beacon_folder || '/%'
    and pg_catalog.split_part(object.name, '/', 1) = p_beacon_folder
    and pg_catalog.split_part(object.name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$';

  object_name := pg_catalog.split_part(p_object_path, '/', 2);
  if pg_catalog.right(pg_catalog.lower(object_name), 6) = '_t.jpg' then
    media_stem := pg_catalog.left(object_name, pg_catalog.length(object_name) - 6);
    return stored_media_count <= media_cap and exists (
      select 1 from storage.objects as original
      where original.bucket_id = 'beacon-media'
        and original.name like p_beacon_folder || '/%'
        and pg_catalog.split_part(original.name, '/', 1) = p_beacon_folder
        and pg_catalog.lower(pg_catalog.split_part(original.name, '/', 2))
          in (pg_catalog.lower(media_stem) || '.jpg', pg_catalog.lower(media_stem) || '.png', pg_catalog.lower(media_stem) || '.webp')
    );
  end if;

  return stored_media_count < media_cap;
end
$$;

revoke all on function public.can_upload_beacon_media(text, text) from public, anon, authenticated;
grant execute on function public.can_upload_beacon_media(text, text) to authenticated;

create policy "beacon-media: owner can upload" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'beacon-media'
    and public.can_upload_beacon_media(pg_catalog.split_part(name, '/', 1), name)
  );

create or replace function public.close_beacon_media_uploads(
  p_owner_id uuid,
  p_beacon_id uuid default null
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  closed_count int;
begin
  if p_owner_id is null then
    raise exception 'owner_required' using errcode = 'PT400';
  end if;

  -- Serialize account cleanup with beacon creation and wait for current Storage inserts.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_owner_id::text), 741302);

  if p_beacon_id is null then
    perform b.id from public.beacons as b where b.owner_id = p_owner_id for update;
    update public.beacons
       set expires_at = pg_catalog.clock_timestamp()
     where owner_id = p_owner_id
       and expires_at > pg_catalog.clock_timestamp();
  else
    perform b.id from public.beacons as b
      where b.owner_id = p_owner_id and b.id = p_beacon_id
      for update;
    update public.beacons
       set expires_at = pg_catalog.clock_timestamp()
     where owner_id = p_owner_id and id = p_beacon_id
       and expires_at > pg_catalog.clock_timestamp();
  end if;

  get diagnostics closed_count = row_count;
  return closed_count;
end
$$;

revoke all on function public.close_beacon_media_uploads(uuid, uuid) from public, anon, authenticated;
grant execute on function public.close_beacon_media_uploads(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
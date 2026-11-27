create extension if not exists pgcrypto;

create table public.beacons (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete set null,
  slug text not null unique check (slug ~ '^[A-Za-z0-9_-]{22}$'),
  publish_token_hash text not null unique,
  alias text not null default 'Anonymous' check (char_length(alias) between 1 and 32),
  title text check (char_length(title) <= 80),
  sport text,
  status text not null default 'live' check (status in ('live', 'paused', 'ended')),
  visibility text not null default 'link' check (visibility in ('link', 'private')),
  chat_mode text not null default 'viewers' check (chat_mode in ('off', 'owner_only', 'viewers')),
  show_speed boolean not null default true,
  delay_seconds integer not null default 0 check (delay_seconds between 0 and 3600),
  route jsonb,
  stats jsonb,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  expires_at timestamptz not null,
  last_point_at timestamptz,
  last_seq bigint not null default 0,
  created_at timestamptz not null default now()
);

create index beacons_expires_at_idx on public.beacons (expires_at);

create table public.beacon_points (
  beacon_id uuid not null references public.beacons(id) on delete cascade,
  seq bigint not null check (seq > 0),
  recorded_at timestamptz not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy real,
  speed real,
  bearing real,
  altitude double precision,
  battery smallint check (battery between 0 and 100),
  primary key (beacon_id, seq)
);

create table public.beacon_messages (
  id uuid primary key default gen_random_uuid(),
  beacon_id uuid not null references public.beacons(id) on delete cascade,
  sender_kind text not null check (sender_kind in ('owner', 'viewer')),
  sender_id uuid,
  sender_name text not null check (char_length(sender_name) between 1 and 32),
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index beacon_messages_history_idx on public.beacon_messages (beacon_id, created_at desc);

create table public.beacon_blocked_viewers (
  beacon_id uuid not null references public.beacons(id) on delete cascade,
  viewer_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (beacon_id, viewer_id)
);

create table public.beacon_media (
  id uuid primary key default gen_random_uuid(),
  beacon_id uuid not null references public.beacons(id) on delete cascade,
  storage_path text not null,
  thumb_path text,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  bytes integer not null check (bytes between 1 and 8000000),
  width integer,
  height integer,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  caption text check (char_length(caption) <= 200),
  taken_at timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index beacon_media_history_idx on public.beacon_media (beacon_id, created_at desc);

create table public.beacon_create_limits (
  address_hash text primary key,
  window_started_at timestamptz not null,
  attempts integer not null check (attempts > 0)
);

alter table public.beacons enable row level security;
alter table public.beacon_points enable row level security;
alter table public.beacon_messages enable row level security;
alter table public.beacon_blocked_viewers enable row level security;
alter table public.beacon_media enable row level security;
alter table public.beacon_create_limits enable row level security;

revoke all on table public.beacons, public.beacon_points, public.beacon_messages,
  public.beacon_blocked_viewers, public.beacon_media, public.beacon_create_limits
  from anon, authenticated;

grant all on table public.beacons, public.beacon_points, public.beacon_messages,
  public.beacon_blocked_viewers, public.beacon_media, public.beacon_create_limits
  to service_role;

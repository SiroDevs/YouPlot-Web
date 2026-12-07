-- Replaces signed-in Supabase Auth users with Gmail-code YouPlot accounts.
-- Anonymous Supabase users remain available for public viewer sessions and Realtime.

alter table public.profiles drop constraint if exists profiles_id_fkey;

alter table public.entitlements drop constraint if exists entitlements_user_id_fkey;
alter table public.entitlements add constraint entitlements_profile_id_fkey
  foreign key (user_id) references public.profiles(id) on delete cascade;

alter table public.beacons drop constraint if exists beacons_owner_id_fkey;
alter table public.beacons add constraint beacons_owner_profile_id_fkey
  foreign key (owner_id) references public.profiles(id) on delete cascade;

alter table public.beacon_messages drop constraint if exists beacon_messages_sender_id_fkey;
alter table public.beacon_messages add constraint beacon_messages_sender_profile_id_fkey
  foreign key (sender_id) references public.profiles(id) on delete set null;

alter table public.beacon_muted_users drop constraint if exists beacon_muted_users_user_id_fkey;
alter table public.beacon_muted_users add constraint beacon_muted_users_profile_id_fkey
  foreign key (user_id) references public.profiles(id) on delete cascade;

alter table public.beacon_message_reports drop constraint if exists beacon_message_reports_reporter_id_fkey;
alter table public.beacon_message_reports add constraint beacon_message_reports_reporter_profile_id_fkey
  foreign key (reporter_id) references public.profiles(id) on delete set null;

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
    new_user_id := extensions.gen_random_uuid();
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
    update public.account_refresh_tokens set revoked_at = now()
    where family_id = token_row.family_id and revoked_at is null;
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

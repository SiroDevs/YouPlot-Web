-- 0001_helpers.sql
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

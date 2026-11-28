-- 0003_profiles.sql
-- One profile per auth user: broadcasters with full accounts (Android sign-up),
-- web "quick accounts" (email code or Google), and anonymous viewers.
-- The display name is what other people see in chat.

create table public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Guest'
                 check (char_length(display_name) between 1 and 32
                        and display_name = btrim(display_name)
                        and display_name !~ '[[:cntrl:]]'),
  name_set     boolean not null default false,   -- chat requires the user to have chosen a name
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;

-- Users can read only their own profile. Writes go through set_display_name().
create policy "profiles: read own" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;

-- Create the profile automatically when an auth user is created.
-- Sign-up may pass { display_name } in user metadata. We never derive a name from the
-- email address, so an email local-part cannot leak into chat.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  nm text;
begin
  nm := left(btrim(regexp_replace(coalesce(new.raw_user_meta_data ->> 'display_name', ''),
                                  '[[:cntrl:]]', '', 'g')), 32);
  nm := btrim(nm);
  insert into public.profiles (id, display_name, name_set)
  values (new.id, coalesce(nullif(nm, ''), 'Guest'), nullif(nm, '') is not null)
  on conflict (id) do nothing;
  return new;
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill for users that already exist.
insert into public.profiles (id)
select id from auth.users
on conflict (id) do nothing;

-- Change the display name (also marks it as chosen).
create or replace function public.set_display_name(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  nm  text;
begin
  if uid is null then
    raise exception 'unauthorized' using errcode = 'PT401';
  end if;

  nm := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g'));
  nm := regexp_replace(nm, '\s{2,}', ' ', 'g');
  if char_length(nm) < 2 or char_length(nm) > 32 then
    raise exception 'invalid_name' using errcode = 'PT400';
  end if;

  if not public.check_rate_limit('setname:' || uid::text, 10, 3600) then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;

  update public.profiles set display_name = nm, name_set = true where id = uid;
  return jsonb_build_object('display_name', nm);
end
$$;

revoke all on function public.set_display_name(text) from public, anon, authenticated;
grant execute on function public.set_display_name(text) to authenticated;

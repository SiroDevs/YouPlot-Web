-- 0004_plans_entitlements.sql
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
  user_id      uuid primary key references auth.users(id) on delete cascade,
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

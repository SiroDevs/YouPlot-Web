-- 0002_rate_limits.sql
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

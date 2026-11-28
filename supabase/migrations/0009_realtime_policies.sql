-- 0009_realtime_policies.sql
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

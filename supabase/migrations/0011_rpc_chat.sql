-- 0011_rpc_chat.sql
-- Account-authorized chat write and moderation RPCs.

-- Post a message. Requires a real (non-anonymous) account with a chosen display name.
create or replace function public.post_chat_message(p_slug text, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  b    public.beacons;
  prof public.profiles;
  kind text;
  clean text;
  m    public.beacon_messages;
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

  clean := btrim(regexp_replace(coalesce(p_body, ''), '[[:cntrl:]]', ' ', 'g'));
  clean := regexp_replace(clean, '\s{2,}', ' ', 'g');
  if char_length(clean) < 1 or char_length(clean) > 500 then
    raise exception 'invalid_body' using errcode = 'PT400';
  end if;

  if not public.check_rate_limit('chat10:' || uid::text || ':' || b.id::text, 5, 10)
     or not public.check_rate_limit('chat60:' || uid::text || ':' || b.id::text, 20, 60) then
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;

  insert into public.beacon_messages (beacon_id, sender_id, sender_kind, sender_name, body)
  values (b.id, uid, kind, prof.display_name, clean)
  returning * into m;

  return jsonb_build_object('id', m.id, 'created_at', m.created_at,
                            'sender_kind', m.sender_kind, 'sender_name', m.sender_name,
                            'body', m.body, 'is_mine', true);
end
$$;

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
revoke all on function public.post_chat_message(text, text) from public, anon, authenticated;
revoke all on function public.delete_chat_message(uuid) from public, anon, authenticated;
revoke all on function public.mute_chat_user(uuid, boolean) from public, anon, authenticated;
revoke all on function public.report_chat_message(uuid, text) from public, anon, authenticated;
grant execute on function public.post_chat_message(text, text) to authenticated;
grant execute on function public.delete_chat_message(uuid) to authenticated;
grant execute on function public.mute_chat_user(uuid, boolean) to authenticated;
grant execute on function public.report_chat_message(uuid, text) to authenticated;

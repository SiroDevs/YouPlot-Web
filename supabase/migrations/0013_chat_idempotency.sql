-- 0013_chat_idempotency.sql
-- Makes browser chat retries safe when a response is lost after the insert.

alter table public.beacon_messages add column client_message_id uuid;
create unique index beacon_messages_client_message_key
  on public.beacon_messages (beacon_id, sender_id, client_message_id);

drop function public.post_chat_message(text, text);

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

notify pgrst, 'reload schema';

-- 0007_chat.sql
-- Live chat. Reading is open to anyone who can view the beacon (including anonymous viewers).
-- Posting requires a real account: Android users, or a web "quick account" (email code / Google).

create table public.beacon_messages (
  id          uuid primary key default gen_random_uuid(),
  beacon_id   uuid not null references public.beacons(id) on delete cascade,
  sender_id   uuid references auth.users(id) on delete set null,
  sender_kind text not null check (sender_kind in ('owner','member')),
  sender_name text not null check (char_length(sender_name) between 1 and 32),
  body        text not null check (char_length(body) between 1 and 500),
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index beacon_messages_beacon_idx on public.beacon_messages (beacon_id, created_at desc);
create index beacon_messages_sender_idx on public.beacon_messages (sender_id);

create table public.beacon_muted_users (
  beacon_id uuid not null references public.beacons(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  muted_at  timestamptz not null default now(),
  primary key (beacon_id, user_id)
);

create table public.beacon_message_reports (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references public.beacon_messages(id) on delete cascade,
  reporter_id uuid references auth.users(id) on delete set null,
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

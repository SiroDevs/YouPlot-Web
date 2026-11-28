-- 0018_serialize_media_cleanup.sql
-- Cap and serialize Storage uploads before beacon or account media cleanup.

alter table public.profiles
  add column deletion_requested_at timestamptz;

drop policy if exists "beacon-media: owner can upload" on storage.objects;
drop function if exists public.can_upload_beacon_media(text);

create function public.can_upload_beacon_media(p_beacon_folder text, p_object_path text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  actor_id uuid;
  beacon_expiration timestamptz;
  account_deletion timestamptz;
  media_cap int;
  stored_media_count bigint;
  object_name text;
  media_stem text;
begin
  actor_id := auth.uid();
  if actor_id is null
     or p_beacon_folder is null
     or p_object_path is null
     or p_object_path !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(_t[.]jpg|[.](jpg|png|webp))$'
     or pg_catalog.split_part(p_object_path, '/', 1) is distinct from p_beacon_folder then
    return false;
  end if;

  select b.expires_at into beacon_expiration
  from public.beacons as b
  where b.id::text = p_beacon_folder
    and b.owner_id = actor_id
  for update;
  if not found then
    return false;
  end if;

  select p.deletion_requested_at into account_deletion
  from public.profiles as p
  where p.id = actor_id;
  if account_deletion is not null then
    return false;
  end if;

  if beacon_expiration <= pg_catalog.clock_timestamp() then
    return false;
  end if;

  select plan.max_media_per_beacon into media_cap
  from public.current_plan(actor_id) as plan;
  if media_cap is null then
    return false;
  end if;

  select count(*) into stored_media_count
  from storage.objects as object
  where object.bucket_id = 'beacon-media'
    and object.name like p_beacon_folder || '/%'
    and pg_catalog.split_part(object.name, '/', 1) = p_beacon_folder
    and pg_catalog.split_part(object.name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$';

  object_name := pg_catalog.split_part(p_object_path, '/', 2);
  if pg_catalog.right(pg_catalog.lower(object_name), 6) = '_t.jpg' then
    media_stem := pg_catalog.left(object_name, pg_catalog.length(object_name) - 6);
    return stored_media_count <= media_cap and exists (
      select 1 from storage.objects as original
      where original.bucket_id = 'beacon-media'
        and original.name like p_beacon_folder || '/%'
        and pg_catalog.split_part(original.name, '/', 1) = p_beacon_folder
        and pg_catalog.lower(pg_catalog.split_part(original.name, '/', 2))
          in (pg_catalog.lower(media_stem) || '.jpg', pg_catalog.lower(media_stem) || '.png', pg_catalog.lower(media_stem) || '.webp')
    );
  end if;

  return stored_media_count < media_cap;
end
$$;

revoke all on function public.can_upload_beacon_media(text, text) from public, anon, authenticated;
grant execute on function public.can_upload_beacon_media(text, text) to authenticated;

create policy "beacon-media: owner can upload" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'beacon-media'
    and public.can_upload_beacon_media(pg_catalog.split_part(name, '/', 1), name)
  );

create or replace function public.close_beacon_media_uploads(
  p_owner_id uuid,
  p_beacon_id uuid default null
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  closed_count int;
begin
  if p_owner_id is null then
    raise exception 'owner_required' using errcode = 'PT400';
  end if;

  -- Serialize account cleanup with beacon creation and wait for current Storage inserts.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_owner_id::text), 741302);

  if p_beacon_id is null then
    perform b.id from public.beacons as b where b.owner_id = p_owner_id for update;
    update public.beacons
       set expires_at = pg_catalog.clock_timestamp()
     where owner_id = p_owner_id
       and expires_at > pg_catalog.clock_timestamp();
  else
    perform b.id from public.beacons as b
      where b.owner_id = p_owner_id and b.id = p_beacon_id
      for update;
    update public.beacons
       set expires_at = pg_catalog.clock_timestamp()
     where owner_id = p_owner_id and id = p_beacon_id
       and expires_at > pg_catalog.clock_timestamp();
  end if;

  get diagnostics closed_count = row_count;
  return closed_count;
end
$$;

revoke all on function public.close_beacon_media_uploads(uuid, uuid) from public, anon, authenticated;
grant execute on function public.close_beacon_media_uploads(uuid, uuid) to service_role;

notify pgrst, 'reload schema';

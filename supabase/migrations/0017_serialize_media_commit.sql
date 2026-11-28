-- 0017_serialize_media_commit.sql
-- Keep media idempotency, plan-cap checks, and metadata insertion in one transaction.

create or replace function public.commit_beacon_media(
  p_owner_id uuid,
  p_beacon_id uuid,
  p_media_id uuid,
  p_storage_path text,
  p_thumb_path text,
  p_mime text,
  p_bytes int,
  p_width int,
  p_height int,
  p_lat double precision,
  p_lng double precision,
  p_caption text,
  p_taken_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.beacons;
  pl public.plans;
  existing_beacon uuid;
  media_count bigint;
  file_extension text;
begin
  if p_owner_id is null or p_beacon_id is null or p_media_id is null then
    raise exception 'media_commit_required' using errcode = 'PT400';
  end if;

  -- Serialize retries with the same media id, even if they target different beacons.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_media_id::text), 741303);

  select * into b
  from public.beacons
  where id = p_beacon_id and owner_id = p_owner_id
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if b.expires_at <= now() then
    raise exception 'gone' using errcode = 'PT410';
  end if;

  select beacon_id into existing_beacon
  from public.beacon_media
  where id = p_media_id;
  if found then
    if existing_beacon <> p_beacon_id then
      raise exception 'media_id_conflict' using errcode = 'PT409';
    end if;
    return jsonb_build_object('id', p_media_id, 'existing', true);
  end if;

  file_extension := case p_mime
    when 'image/jpeg' then 'jpg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if file_extension is null
     or p_storage_path is distinct from (p_beacon_id::text || '/' || p_media_id::text || '.' || file_extension)
     or (p_thumb_path is not null and
         p_thumb_path is distinct from (p_beacon_id::text || '/' || p_media_id::text || '_t.jpg')) then
    raise exception 'invalid_media_path' using errcode = 'PT400';
  end if;

  select * into pl from public.current_plan(p_owner_id);
  select count(*) into media_count
  from public.beacon_media
  where beacon_id = p_beacon_id and deleted_at is null;
  if media_count >= pl.max_media_per_beacon then
    raise exception 'media_limit' using errcode = 'PT403';
  end if;

  insert into public.beacon_media (
    id, beacon_id, storage_path, thumb_path, mime, bytes, width, height,
    lat, lng, caption, taken_at
  ) values (
    p_media_id, p_beacon_id, p_storage_path, p_thumb_path, p_mime, p_bytes,
    p_width, p_height, p_lat, p_lng, p_caption, p_taken_at
  );

  return jsonb_build_object('id', p_media_id, 'existing', false);
end
$$;

revoke all on function public.commit_beacon_media(
  uuid, uuid, uuid, text, text, text, int, int, int, double precision, double precision, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.commit_beacon_media(
  uuid, uuid, uuid, text, text, text, int, int, int, double precision, double precision, text, timestamptz
) to service_role;

notify pgrst, 'reload schema';

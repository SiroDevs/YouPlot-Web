-- Run on a disposable local or staging project as the database owner.
-- The transaction, including the temporary plan limit and media rows, is rolled back.

begin;

do $$
declare
  sample_owner uuid;
  sample_plan text;
  sample_beacon uuid;
  first_media uuid := gen_random_uuid();
  second_media uuid := gen_random_uuid();
  first_result jsonb;
  retry_result jsonb;
  media_total bigint;
  limit_rejected boolean := false;
begin
  select id into sample_owner from public.profiles order by created_at limit 1;
  if sample_owner is null then
    raise exception 'Create a staging account (sign in once through the app) before running this probe.';
  end if;

  select id into sample_plan from public.current_plan(sample_owner);
  update public.plans set max_media_per_beacon = 1 where id = sample_plan;

  insert into public.beacons (owner_id, slug, alias, expires_at)
  values (sample_owner, public.new_slug(), 'Media commit probe', now() + interval '1 hour')
  returning id into sample_beacon;

  first_result := public.commit_beacon_media(
    sample_owner, sample_beacon, first_media,
    sample_beacon::text || '/' || first_media::text || '.jpg', null,
    'image/jpeg', 1, null, null, null, null, null, null
  );
  if first_result ->> 'existing' <> 'false' then
    raise exception 'First media commit did not create a new row.';
  end if;

  retry_result := public.commit_beacon_media(
    sample_owner, sample_beacon, first_media,
    sample_beacon::text || '/' || first_media::text || '.jpg', null,
    'image/jpeg', 1, null, null, null, null, null, null
  );
  if retry_result ->> 'existing' <> 'true' then
    raise exception 'Retry did not return the existing media row.';
  end if;

  begin
    perform public.commit_beacon_media(
      sample_owner, sample_beacon, second_media,
      sample_beacon::text || '/' || second_media::text || '.jpg', null,
      'image/jpeg', 1, null, null, null, null, null, null
    );
  exception when sqlstate 'PT403' then
    if sqlerrm <> 'media_limit' then raise; end if;
    limit_rejected := true;
  end;
  if not limit_rejected then
    raise exception 'A second media row exceeded the temporary plan cap.';
  end if;

  select count(*) into media_total
  from public.beacon_media where beacon_id = sample_beacon and deleted_at is null;
  if media_total <> 1 then
    raise exception 'Expected one active media row, found %.', media_total;
  end if;
end
$$;

rollback;

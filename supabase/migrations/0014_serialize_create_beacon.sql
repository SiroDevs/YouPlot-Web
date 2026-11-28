-- 0014_serialize_create_beacon.sql
-- Serialize beacon creation by owner to protect idempotent resumption and plan caps.

create or replace function public.create_beacon(
  p_owner            uuid,
  p_client_ref       text,
  p_alias            text,
  p_title            text,
  p_sport            text,
  p_chat_mode        text,
  p_show_speed       boolean,
  p_delay_seconds    int,
  p_expires_in_hours int,
  p_route            jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pl     public.plans;
  b      public.beacons;
  active int;
  hrs    int;
  new_id uuid;
  s      text;
  tries  int := 0;
begin
  if p_owner is null then
    raise exception 'owner_required' using errcode = 'PT400';
  end if;

  -- Keep same-owner create, resume, and plan-cap checks in one serialized transaction.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_owner::text), 741302);

  select * into pl from public.current_plan(p_owner);
  hrs := greatest(1, least(coalesce(p_expires_in_hours, 12), pl.max_expiry_hours));

  if p_route is not null
     and jsonb_array_length(coalesce(p_route -> 'polyline', '[]'::jsonb)) > pl.max_route_points then
    raise exception 'route_too_large' using errcode = 'PT413';
  end if;

  -- Resume an existing beacon for the same client_ref (e.g. day 2 of the same plan).
  if p_client_ref is not null then
    select * into b from public.beacons
      where owner_id = p_owner and client_ref = p_client_ref and status <> 'ended'
      limit 1;
    if found then
      if b.expires_at > now() then
        -- A deliberate create call resumes the same link and renews it within the plan cap.
        update public.beacons
           set status = 'live',
               alias = p_alias,
               title = p_title,
               sport = p_sport,
               chat_mode = p_chat_mode,
               show_speed = p_show_speed,
               delay_seconds = p_delay_seconds,
               route = p_route,
               expires_at = now() + make_interval(hours => hrs)
         where id = b.id
         returning * into b;
        return jsonb_build_object('id', b.id, 'slug', b.slug, 'status', b.status,
                                  'expires_at', b.expires_at, 'existing', true);
      end if;
      update public.beacons set status = 'ended', ended_at = now() where id = b.id;
    end if;
  end if;

  select count(*) into active from public.beacons
    where owner_id = p_owner and status in ('live','paused') and expires_at > now();
  if active >= pl.max_active_beacons then
    raise exception 'active_beacon_limit' using errcode = 'PT403';
  end if;

  loop
    tries := tries + 1;
    s := public.new_slug();
    begin
      insert into public.beacons
        (owner_id, client_ref, slug, alias, title, sport, chat_mode, show_speed,
         delay_seconds, route, expires_at)
      values
        (p_owner, p_client_ref, s, p_alias, p_title, p_sport, p_chat_mode, p_show_speed,
         p_delay_seconds, p_route, now() + make_interval(hours => hrs))
      returning id into new_id;
      exit;
    exception when unique_violation then
      if tries >= 3 then raise; end if;
    end;
  end loop;

  select * into b from public.beacons where id = new_id;
  return jsonb_build_object('id', b.id, 'slug', b.slug, 'status', b.status,
                            'expires_at', b.expires_at, 'existing', false);
end
$$;

revoke all on function public.create_beacon(uuid, text, text, text, text, text, boolean, int, int, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_beacon(uuid, text, text, text, text, text, boolean, int, int, jsonb)
  to service_role;


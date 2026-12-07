-- RLS / privilege probe. Run in a STAGING project (SQL editor or psql). Everything is rolled back.
-- It simulates the three kinds of caller and tries to do things they must NOT be able to do.
-- Any failed expectation raises an exception; if the script finishes, the probes passed.
--
-- NOTE: written without being able to run it against a live database. If a probe errors for a reason
-- unrelated to the rule it tests (for example a role name differs), fix the probe, not the rule.

begin;

-- Fixtures (inserted as the migration owner, bypassing RLS).
-- Two users and one beacon owned by the first.
insert into public.profiles (id)
values ('11111111-1111-1111-1111-111111111111'),
       ('22222222-2222-2222-2222-222222222222');

update public.profiles set display_name = 'Member', name_set = true
 where id = '22222222-2222-2222-2222-222222222222';

insert into public.beacons (id, owner_id, slug, expires_at, gallery_enabled)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
        'probe-slug-0000000000', now() + interval '1 hour', false);
insert into public.beacon_points (beacon_id, seq, recorded_at, lat, lng)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 1, now(), -1.2864, 36.8172);
insert into public.beacon_media (id, beacon_id, storage_path, mime, bytes, caption)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/probe.jpg', 'image/jpeg', 100, 'hidden gallery fixture');
insert into public.beacon_messages (id, beacon_id, sender_id, sender_kind, sender_name, body)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        '11111111-1111-1111-1111-111111111111', 'owner', 'Owner', 'probe fixture');

create or replace function pg_temp.expect_denied(p_label text, p_sql text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception
    when insufficient_privilege or sqlstate 'PT401' or sqlstate 'PT403' or sqlstate 'PT404' then
      return;
  end;
  raise exception 'PROBE FAILED (should have been denied): %', p_label;
end $$;

create or replace function pg_temp.expect_rows(p_label text, p_sql text, p_expected bigint) returns void
language plpgsql as $$
declare n bigint;
begin
  execute 'select count(*) from (' || p_sql || ') q' into n;
  if n <> p_expected then
    raise exception 'PROBE FAILED (%): expected % rows, got %', p_label, p_expected, n;
  end if;
end $$;

-- ───────── 1. anon key only (no sign-in) ─────────
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select pg_temp.expect_denied('anon select beacons',  'select * from public.beacons');
select pg_temp.expect_denied('anon select points',   'select * from public.beacon_points');
select pg_temp.expect_denied('anon insert beacons',  $q$insert into public.beacons (owner_id, slug, expires_at) values ('11111111-1111-1111-1111-111111111111','x',now())$q$);
select pg_temp.expect_denied('anon ingest_points',   $q$select public.ingest_points('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','[]')$q$);
select pg_temp.expect_denied('anon upload policy helper', $q$select public.can_upload_beacon_media('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg')$q$);
select pg_temp.expect_denied('anon create_beacon',   $q$select public.create_beacon('11111111-1111-1111-1111-111111111111',null,'a',null,null,'members',true,0,1,null)$q$);
select pg_temp.expect_denied('anon post chat',       $q$select public.post_chat_message('probe-slug-0000000000','hi')$q$);
select pg_temp.expect_rows  ('anon snapshot with wrong slug is empty', $q$select 1 where public.get_beacon_snapshot('nope') is not null$q$, 0);
select pg_temp.expect_rows  ('anon snapshot with right slug works',    $q$select 1 where public.get_beacon_snapshot('probe-slug-0000000000') is not null$q$, 1);
select pg_temp.expect_rows('anon snapshot hides gallery metadata when disabled',
  $q$select 1 where public.get_beacon_snapshot('probe-slug-0000000000')->'beacon'->>'gallery_enabled' = 'false'
     and jsonb_array_length(public.get_beacon_snapshot('probe-slug-0000000000')->'media') = 0$q$, 1);
select pg_temp.expect_rows('anon cannot obtain signed paths for a hidden gallery',
  $q$select 1 where jsonb_array_length(public.get_media_paths('probe-slug-0000000000')) > 0$q$, 0);

reset role;

-- ───────── 2. anonymous sign-in (a viewer without an account) ─────────
set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"33333333-3333-3333-3333-333333333333","is_anonymous":true}', true);

select pg_temp.expect_denied('anonymous-user post chat (needs a real account)',
  $q$select public.post_chat_message('probe-slug-0000000000','hi')$q$);
select pg_temp.expect_denied('anonymous-user insert message directly',
  $q$insert into public.beacon_messages (beacon_id, sender_kind, sender_name, body) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','member','x','y')$q$);
select pg_temp.expect_denied('anonymous-user update beacon',
  $q$update public.beacons set title = 'hacked'$q$);
select pg_temp.expect_rows('anonymous-user sees no beacon rows directly', 'select * from public.beacons', 0);
select pg_temp.expect_rows('anonymous-user can still read points via RPC',
  $q$select 1 where jsonb_array_length(public.get_points_since('probe-slug-0000000000', 0)) = 1$q$, 1);

reset role;

-- ───────── 3. a different signed-in user ─────────
set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"22222222-2222-2222-2222-222222222222","is_anonymous":false}', true);

select pg_temp.expect_rows  ('member cannot read others'' beacons', 'select * from public.beacons', 0);
select pg_temp.expect_rows  ('member cannot read others'' points',  'select * from public.beacon_points', 0);
select pg_temp.expect_denied('member cannot rotate someone else''s slug',
  $q$select public.rotate_beacon_slug('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$q$);
select pg_temp.expect_denied('member cannot mute (not the owner)',
  $q$select public.mute_chat_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$q$);
select pg_temp.expect_rows('member cannot upload into another owner beacon',
  $q$select 1 where public.can_upload_beacon_media('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg')$q$, 0);
select pg_temp.expect_denied('member cannot write entitlements',
  $q$insert into public.entitlements (user_id, plan_id) values ('22222222-2222-2222-2222-222222222222','pro')$q$);
select pg_temp.expect_denied('member cannot rename via table',
  $q$update public.profiles set display_name = 'Admin'$q$);
select pg_temp.expect_denied('member cannot read sign-in codes', 'select * from public.account_auth_codes');
select pg_temp.expect_denied('member cannot read account emails', 'select * from public.account_users');
select pg_temp.expect_denied('member cannot read refresh tokens', 'select * from public.account_refresh_tokens');
select pg_temp.expect_denied('member cannot issue sign-in codes',
  $q$select public.issue_account_auth_code('probe@example.test', 'hash')$q$);

-- A retry with the same client ID returns the original row instead of inserting again.
do $$
declare
  first_message jsonb;
  retried_message jsonb;
begin
  first_message := public.post_chat_message(
    'probe-slug-0000000000', 'hello from a member', '33333333-3333-4333-8333-333333333333'
  );
  retried_message := public.post_chat_message(
    'probe-slug-0000000000', 'hello from a member', '33333333-3333-4333-8333-333333333333'
  );
  if (first_message ->> 'id') is distinct from (retried_message ->> 'id') then
    raise exception 'PROBE FAILED (chat retry created a second message)';
  end if;
end
$$;

reset role;

-- ───────── 4. the owner ─────────
set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-1111-1111-111111111111","is_anonymous":false}', true);

select pg_temp.expect_rows('owner sees own beacon', 'select * from public.beacons', 1);
select pg_temp.expect_rows('owner sees own points', 'select * from public.beacon_points', 1);
select pg_temp.expect_rows('owner sees chat on own beacon', 'select * from public.beacon_messages', 2);
select pg_temp.expect_rows('owner can still manage photos while gallery is hidden',
  $q$select 1 where jsonb_array_length(public.get_media_paths('probe-slug-0000000000')) = 1$q$, 1);
select pg_temp.expect_rows('owner can still see gallery metadata while hidden',
  $q$select 1 where jsonb_array_length(public.get_beacon_snapshot('probe-slug-0000000000')->'media') = 1$q$, 1);
select pg_temp.expect_rows('owner can upload to their active beacon',
  $q$select 1 where public.can_upload_beacon_media('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg')$q$, 1);
select pg_temp.expect_rows('owner cannot upload outside the flat UUID path',
  $q$select 1 where public.can_upload_beacon_media('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/nested/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg')$q$, 0);
select pg_temp.expect_rows('owner cannot upload a thumbnail without its original',
  $q$select 1 where public.can_upload_beacon_media('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/dddddddd-dddd-4ddd-8ddd-dddddddddddd_t.jpg')$q$, 0);
select pg_temp.expect_denied('owner cannot close upload gates directly',
  $q$select public.close_beacon_media_uploads('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$q$);
select pg_temp.expect_denied('owner still cannot write beacons directly (must use the functions)',
  $q$update public.beacons set title = 'x'$q$);

reset role;

update public.plans set max_media_per_beacon = 0 where id = 'free';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-1111-1111-111111111111","is_anonymous":false}', true);
select pg_temp.expect_rows('owner cannot upload after reaching the media cap',
  $q$select 1 where public.can_upload_beacon_media('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg')$q$, 0);
reset role;
update public.plans set max_media_per_beacon = 30 where id = 'free';

-- Service-only cleanup closes uploads before Storage folders are removed.
select public.close_beacon_media_uploads('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
update public.profiles set deletion_requested_at = now()
 where id = '11111111-1111-1111-1111-111111111111';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-1111-1111-111111111111","is_anonymous":false}', true);
select pg_temp.expect_rows('owner uploads close before media cleanup',
  $q$select 1 where public.can_upload_beacon_media('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg')$q$, 0);
reset role;

rollback;
select 'rls_probe: all expectations met' as result;

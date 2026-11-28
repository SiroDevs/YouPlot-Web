-- RLS / privilege probe. Run in a STAGING project (SQL editor or psql). Everything is rolled back.
-- It simulates the three kinds of caller and tries to do things they must NOT be able to do.
-- Any failed expectation raises an exception; if the script finishes, the probes passed.
--
-- NOTE: written without being able to run it against a live database. If a probe errors for a reason
-- unrelated to the rule it tests (for example a role name differs), fix the probe, not the rule.

begin;

-- Fixtures (inserted as the migration owner, bypassing RLS).
-- Two users and one beacon owned by the first.
insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@example.test', now(), now()),
       ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'member@example.test', now(), now());

update public.profiles set display_name = 'Member', name_set = true
 where id = '22222222-2222-2222-2222-222222222222';

insert into public.beacons (id, owner_id, slug, expires_at)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
        'probe-slug-0000000000', now() + interval '1 hour');
insert into public.beacon_points (beacon_id, seq, recorded_at, lat, lng)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 1, now(), -1.2864, 36.8172);

create or replace function pg_temp.expect_denied(p_label text, p_sql text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    return;                                  -- any error (permission denied, RLS violation) counts as denied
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
select pg_temp.expect_denied('anon create_beacon',   $q$select public.create_beacon('11111111-1111-1111-1111-111111111111',null,'a',null,null,'members',true,0,1,null)$q$);
select pg_temp.expect_denied('anon post chat',       $q$select public.post_chat_message('probe-slug-0000000000','hi')$q$);
select pg_temp.expect_rows  ('anon snapshot with wrong slug is empty', $q$select 1 where public.get_beacon_snapshot('nope') is not null$q$, 0);
select pg_temp.expect_rows  ('anon snapshot with right slug works',    $q$select 1 where public.get_beacon_snapshot('probe-slug-0000000000') is not null$q$, 1);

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
select pg_temp.expect_denied('member cannot mute (not the owner)', $q$select public.mute_chat_user(gen_random_uuid())$q$);
select pg_temp.expect_denied('member cannot write entitlements',
  $q$insert into public.entitlements (user_id, plan_id) values ('22222222-2222-2222-2222-222222222222','pro')$q$);
select pg_temp.expect_denied('member cannot rename via table',
  $q$update public.profiles set display_name = 'Admin'$q$);

-- A real account with a chosen name CAN chat on a viewable beacon.
select public.post_chat_message('probe-slug-0000000000', 'hello from a member');

reset role;

-- ───────── 4. the owner ─────────
set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-1111-1111-111111111111","is_anonymous":false}', true);

select pg_temp.expect_rows('owner sees own beacon', 'select * from public.beacons', 1);
select pg_temp.expect_rows('owner sees own points', 'select * from public.beacon_points', 1);
select pg_temp.expect_rows('owner sees chat on own beacon', 'select * from public.beacon_messages', 1);
select pg_temp.expect_denied('owner still cannot write beacons directly (must use the functions)',
  $q$update public.beacons set title = 'x'$q$);

reset role;

rollback;
select 'rls_probe: all expectations met' as result;

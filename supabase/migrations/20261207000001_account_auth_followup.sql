-- Follow-up to custom account auth.
-- 1. Existing confirmed Supabase Auth users keep their uuid, so beacons and chat history stay attached
--    when they sign in with an email code.
-- 2. consume_account_auth_code generates ids with pg_catalog.gen_random_uuid(), which exists on every
--    supported Postgres version.

insert into public.account_users (id, email)
select users.id, lower(btrim(users.email))
from auth.users as users
join public.profiles on profiles.id = users.id
where users.email is not null
  and coalesce(users.is_anonymous, false) = false
  and users.email_confirmed_at is not null
on conflict do nothing;

-- Consumes one code atomically and creates the corresponding custom profile if needed.
create or replace function public.consume_account_auth_code(p_email text, p_code_hash text)
returns table(user_id uuid, user_email text, display_name text, name_set boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  code_row public.account_auth_codes;
  account_row public.account_users;
  profile_row public.profiles;
  new_user_id uuid;
begin
  select * into code_row from public.account_auth_codes where email = p_email for update;
  if not found or code_row.code_hash <> p_code_hash or code_row.code_expires_at <= now() or code_row.attempts >= 5 then
    if found and code_row.code_expires_at > now() then
      update public.account_auth_codes
      set attempts = attempts + 1,
          code_expires_at = case when attempts + 1 >= 5 then to_timestamp(0) else code_expires_at end,
          updated_at = now()
      where email = p_email;
    end if;
    return;
  end if;

  update public.account_auth_codes
  set code_expires_at = to_timestamp(0), updated_at = now()
  where email = p_email;

  select * into account_row from public.account_users where email = p_email;
  if not found then
    new_user_id := pg_catalog.gen_random_uuid();
    insert into public.profiles(id, display_name, name_set) values (new_user_id, 'Guest', false);
    insert into public.account_users(id, email) values (new_user_id, p_email);
    select * into account_row from public.account_users where id = new_user_id;
  end if;

  select * into profile_row from public.profiles where id = account_row.id;
  return query select account_row.id, account_row.email, profile_row.display_name, profile_row.name_set;
end
$$;

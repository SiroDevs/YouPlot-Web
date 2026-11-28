-- Run ONCE per environment, by hand (SQL editor), after deploying the functions.
-- It is not a migration because it contains project-specific values and a secret.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Store the same value you set as CRON_SECRET for the Edge Functions.
select vault.create_secret('PASTE-THE-CRON_SECRET-VALUE-HERE', 'cron_secret');

-- 2. Purge expired beacons and their photos every 15 minutes.
--    Replace <PROJECT_REF> with your project reference.
select cron.schedule(
  'youplot-beacon-purge',
  '*/15 * * * *',
  $$
  select net.http_post(
    url     := 'https://<PROJECT_REF>.supabase.co/functions/v1/beacon-purge',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
               ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 50000
  );
  $$
);

-- 3. Housekeeping for the rate limiter, daily at 03:10 UTC.
select cron.schedule('youplot-rate-limit-purge', '10 3 * * *', $$ select public.purge_rate_limits(); $$);

-- To inspect or remove:
--   select * from cron.job;
--   select cron.unschedule('youplot-beacon-purge');

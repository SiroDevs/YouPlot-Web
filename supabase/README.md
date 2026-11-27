# Supabase operations

The CLI configuration, migrations, and Edge Functions in this directory are the source of truth for the beacon backend.

## Beacon lifecycle

The beacon-state endpoint accepts a publish token in the bearer header and updates live/paused plus a bounded stats object. The beacon-end endpoint accepts retain_hours of 0, 1, 24, or 168. Retention 0 deletes the beacon and Storage objects immediately; other values retain a read-only replay until the selected expiry.

Point ingestion enforces a per-beacon token bucket in the database transaction: 120 points of burst capacity, refilling at 2 points per second. Over-budget batches receive HTTP 429 with Retry-After; Android and browser queues retain their points and retry.

The owner-only beacon-reset-link function rotates the slug while leaving the publish token unchanged. Previously shared URLs stop resolving; clients must save and share the returned URL. A global viewer blocklist is service-role-only. Review chat reports in a trusted Supabase dashboard, then add or remove viewer UUIDs in `beacon_global_blocked_viewers`; never expose service-role access to a client.

The nightly beacon-purge job ends beacons with no points for 24 hours, then purges expired rows and their beacon-media objects. Storage deletion runs before the database cascade so a Storage error leaves the beacon available for a later retry.

The gallery migration provisions a private `beacon-media` bucket with an 8 MB object limit and JPEG, PNG, and WebP MIME allowlist. Owners upload through signed URLs; expired uncommitted uploads are removed by the upload-sign function and nightly purge job. The Next.js gallery route also needs `SUPABASE_SERVICE_ROLE_KEY` in its server runtime environment to create one-hour read URLs. Never expose that key to browser code.

## Configure the purge schedule

The lifecycle migration creates the nightly pg_cron job. It does nothing until its two Vault values exist:

- beacon_purge_url: the project URL, such as https://project-ref.supabase.co
- beacon_purge_secret: a random secret used only by the purge function

Set the same secret as the Edge Function secret named BEACON_PURGE_SECRET. Keep both values out of Git and deployment logs. Local work can set BEACON_PURGE_SECRET in the ignored supabase/.env file.

The job runs at 02:17 UTC. Check its run history in Supabase Cron after setting the Vault values and deploying the function.

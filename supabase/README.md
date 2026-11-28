# YouPlot backend (Supabase): migrations + Edge Functions

Accounts model (revision 2 of the Live Beacon plan):

| Who | How they sign in | What they can do |
|---|---|---|
| **Broadcaster (Android)** | Signs up in the app: email + password (with email confirmation) or Google | Create/stop beacons, upload points, photos, moderate chat |
| **Viewer (web)** | Nothing. Opening a link silently does an *anonymous* sign-in | Watch live, read chat, browse the gallery, report messages |
| **Chat participant (web "quick account")** | Types an email, gets a 6-digit code, enters it on the same page (or Google). Picks a display name | Everything a viewer can, plus **post in chat** |

Broadcasters no longer need a per-beacon "publish token": every write is authorised by the user's Supabase session.

```
YouPlot-Web/
└─ supabase/
   ├─ migrations/        0001 … 0018 (apply in order)
   ├─ functions/         9 Edge Functions + _shared helpers
   ├─ snippets/          schedule_purge.sql (run once, by hand)
   ├─ tests/             RLS, backend contract, Realtime load, retention, and media commit probes
   ├─ typecheck/         tsc config + Deno stubs used to type-check functions
   └─ .env.example
```

## What was and was not verified

- **Type-checked here:** all 14 TypeScript files compile under `tsc --strict` against loose stubs (`tsc --noEmit --strict -p supabase/typecheck/tsconfig.json`). The stubs make the Supabase client `any`, so this catches mistakes in our code, **not** mismatches with the real `supabase-js` types. Run `deno check supabase/functions/*/index.ts` on a machine with Deno.
- **Not run here:** the SQL migrations, the RLS probe, Edge Functions against a live project, or Deno's type checker. No Supabase CLI, Deno, or PostgreSQL client is installed in this environment. Review on a throwaway project, apply migrations one at a time, and run `supabase/tests/rls_probe.sql` before linking production.
- **Re-check against current docs:** `realtime.send(...)` / `realtime.topic()` signatures, the `auth.jwt() ->> 'is_anonymous'` claim, `config.toml` key names for your CLI version, and `vault` / `pg_cron` / `pg_net` usage.

## 1. Set up

```bash
# Run commands from the YouPlot-Web repository root.
supabase link --project-ref <PROJECT_REF>
supabase db push                                   # applies 0001 … 0018
cp supabase/.env.example supabase/.env && edit supabase/.env
supabase secrets set --env-file supabase/.env
supabase functions deploy                          # deploys all functions
```

Local development from the repository root: `supabase start`, then `supabase db reset` (applies migrations), `supabase functions serve --env-file supabase/.env`.

### Dashboard settings you must change by hand

1. **Authentication → Providers → Email:** enabled; confirm email ON; OTP length 6.
2. **Authentication → Email templates:** edit **both** *Confirm signup* and *Magic Link* to show the code, e.g. `Your YouPlot code: {{ .Token }}`. Without `{{ .Token }}` the user only gets a link, and links opened from WhatsApp's in-app browser often lose the session. The web flow below is built around the typed code.
3. **Authentication → Sign In / Providers:** **Allow anonymous sign-ins = ON** (web viewers).
4. **Authentication → SMTP:** configure your own SMTP provider before launch. The built-in sender is for testing and is heavily rate-limited.
5. **Authentication → URL configuration:** site URL and redirect URLs (including your Android deep link `youplot://auth/callback`).
6. **Authentication → Providers → Google:** add the Web client ID and secret; the Android app uses the same project with an ID token.
7. **Authentication → Rate limits:** raise the *anonymous sign-ins per IP* limit. Mobile carriers share IP addresses, so a popular link opened from one network can hit the default.
8. **Realtime → Settings:** turn **off** "Allow public access" so only private channels work (our RLS policy on `realtime.messages` then governs everything).
9. **Run once:** `supabase/snippets/schedule_purge.sql` (after setting `CRON_SECRET`).

## 2. Migrations

| File | Contents |
|---|---|
| `0001_helpers.sql` | pgcrypto, `set_updated_at`, `is_anonymous_user`, `new_slug` (128-bit URL-safe) |
| `0002_rate_limits.sql` | Fixed-window limiter `check_rate_limit`, daily purge function |
| `0003_profiles.sql` | `profiles` + auto-create trigger on `auth.users`, `set_display_name()` |
| `0004_plans_entitlements.sql` | `plans` (free/pro placeholders), `entitlements`, `current_plan`, `my_plan()` |
| `0005_beacons.sql` | `beacons`, owner RLS, state-broadcast trigger, slug auto-rotation when made private, `create_beacon` (idempotent, plan-limited), `rotate_beacon_slug` |
| `0006_points.sql` | `beacon_points`, `ingest_points`, point-broadcast trigger |
| `0007_chat.sql` | `beacon_messages`, `beacon_muted_users`, `beacon_message_reports`, chat/delete broadcast triggers |
| `0008_media.sql` | `beacon_media`, private bucket `beacon-media`, owner-only storage policies, media broadcast triggers |
| `0009_realtime_policies.sql` | `viewable_beacon`, `can_view_beacon`, receive-only policy on `realtime.messages` |
| `0010_rpc_reads.sql` | Public snapshot, point backfill, chat history, and media path reads |
| `0011_rpc_chat.sql` | Account-authorized chat posting, deletion, mute, and report RPCs |
| `0012_maintenance.sql` | `end_stale_beacons`, `expired_beacon_ids`, `anonymize_user_messages` |
| `0013_chat_idempotency.sql` | Stable client message IDs so queued browser chat retries cannot create duplicate rows |
| `0014_serialize_create_beacon.sql` | Serializes same-owner beacon creation so retries resume consistently and active-beacon plan caps cannot race |
| `0015_gallery_visibility.sql` | Adds owner-controlled gallery visibility to snapshots and state broadcasts; hides viewer media metadata, signed paths, and media events when disabled |
| `0016_default_stale_retention.sql` | Applies the seven-day replay default, capped by plan, when stale or expired active beacons transition to ended |
| `0017_serialize_media_commit.sql` | Serializes media commits per beacon so idempotency, plan-cap checks, and metadata inserts are atomic |
| `0018_serialize_media_cleanup.sql` | Serializes Storage uploads per beacon, enforces the plan's original-photo cap, restricts object paths, then blocks uploads before beacon and account media cleanup |

Design rules the SQL follows:

- Every table has RLS on. Clients get **no** insert/update/delete rights on any beacon table; they can only read their own rows (owner) and call the RPCs / Edge Functions.
- Every `SECURITY DEFINER` function sets `search_path = ''` and schema-qualifies names; execute rights are revoked from `public, anon, authenticated` and granted back explicitly.
- Realtime channels are private (`beacon:<slug>`), receive-only; all events come from triggers.
- Anonymous users get the `authenticated` role in Postgres, so **anonymous-ness is checked explicitly** (`is_anonymous_user()`) wherever an account is required (chat posting).

### Realtime events (topic `beacon:<slug>`)

| Event | Payload |
|---|---|
| `point` | `{seq, t, lat, lng, acc, brg, alt, bat, spd?}` (`spd` omitted when `show_speed=false`) |
| `state` | `{status, title, alias, chat_mode, show_speed, delay_seconds, gallery_enabled, stats, expires_at, ended_at}`; `status:"revoked"` on the old topic means the link was reset or made private, so leave the page |
| `chat` / `chat_deleted` | `{id, sender_kind, sender_name, body, created_at}` / `{id}` |
| `media` / `media_deleted` | `{id, width, height, caption, lat, lng, taken_at, created_at}` / `{id}` (fetch URLs via `beacon-media-urls`) |

## 3. Edge Functions

All take/return JSON, accept `Authorization: Bearer <user access token>` (plus the usual `apikey` header), and answer errors as `{"error":"<code>"}`.

| Function | Who | Request | Success | Notable errors |
|---|---|---|---|---|
| `beacon-create` | signed-in (not anonymous) | `{client_ref?, alias?, title?, sport?, chat_mode?, show_speed?, delay_seconds?, expires_in_hours?, route?}` | `201 {beacon_id, slug, share_url, status, expires_at, existing}` (`200` + `existing:true` when resuming) | `403 active_beacon_limit`, `413 route_too_large`, `429` |
| `beacon-points` | owner | `{beacon_id, points:[{seq,t,lat,lng,acc?,spd?,brg?,alt?,bat?}]}` ≤100 | `{accepted, dropped, last_seq}` | `410 gone` (stop retrying), `413 batch_too_large`, `429` + `Retry-After` |
| `beacon-state` | owner | `{beacon_id}` reads state/sequence; add `status?`, `stats?`, `extend_hours?`, `title?`, `alias?`, `chat_mode?`, `show_speed?`, `delay_seconds?`, `visibility?`, or `gallery_enabled?` to update | `{slug, status, visibility, chat_mode, gallery_enabled, expires_at, last_seq, share_url}` | `410 gone` on updates to ended beacons |
| `beacon-end` | owner | `{beacon_id, retain_hours?}`; `0` = delete everything now | `{deleted, status?, expires_at?}` | `502 storage_error` (row kept; retry) |
| `beacon-media-commit` | owner | `{beacon_id, media_id, mime, width?, height?, lat?, lng?, caption?, taken_at?, has_thumb?}` after direct upload | `201 {id, existing:false}` or `200 {id, existing:true}` | `404 not_found`, `409 upload_missing` / `media_id_conflict`, `410 gone`, `422 invalid_file`, `403 media_limit` |
| `beacon-media-delete` | owner | `{beacon_id, media_id}` | `{deleted:true}` | `404` |
| `beacon-media-urls` | anyone who can view | `{slug}` | `{items:[{id,url,thumb_url,…}], expires_in}` | `429` |
| `beacon-purge` | cron only | header `x-cron-secret` | `{ended_stale, deleted, failed}` | `401` |
| `account-delete` | the user | `{confirm:"DELETE"}` | `{deleted:true}` | `400 confirmation_required` |

When `beacon-create` receives a valid existing `client_ref`, it resumes that beacon on the same slug, applies the latest sharing options, and resets its expiry to the requested duration capped by the owner's current plan. An expired or ended beacon is not resumed.

Owner sequence recovery uses `beacon-state` with only `beacon_id`; clients must not select `beacons.last_seq` directly because RLS denies direct table reads.

Why some operations are RPCs, not functions: chat posting, moderation, display name, slug reset and all reads need no secrets or Storage API, so they run as SQL RPCs through PostgREST with the caller's own JWT (lower latency, atomic with their checks). Edge Functions are used where the service role or the Storage API is genuinely required (create with plan limits, validated ingest, uploads, signed URLs, purge, account deletion).

### Photo upload sequence (Android and web owner panel)

1. Pick `media_id = UUID`. Resize on device (about 1600 px long edge; thumbnail 400 px). Strip EXIF.
2. Upload with the user's own token: `POST {SUPABASE_URL}/storage/v1/object/beacon-media/<beacon_id>/<media_id>.jpg` (`Content-Type: image/jpeg`, `Authorization: Bearer <token>`). Optional thumbnail to `<media_id>_t.jpg`, after its original exists. Storage RLS validates the flat UUID path, locks the beacon row, and caps original objects at the owner's plan limit. Immediate stop and account deletion wait for in-flight uploads before removing the folder.
3. Call `beacon-media-commit`. It checks the file, then a service-only SQL function locks the beacon row and checks the plan cap against active metadata before inserting in one transaction. Realtime then announces each inserted row. Both the Storage object count and committed metadata are capped so abandoned uploads cannot accumulate without limit.

## 4. Client flows

### Android: sign up and broadcast

- Use the Supabase Kotlin SDK (`auth-kt`, `postgrest-kt`, `storage-kt`) or plain Ktor against `/auth/v1`. The SDK handles session storage and token refresh, which you would otherwise write yourself.
- Sign-up: email + password with `data = { display_name }` (the trigger copies it into `profiles` and marks the name as chosen). Handle the "confirm your email" state and the `youplot://auth/callback` deep link. Google: Credential Manager to get an ID token, then sign in with it.
- Every call to `beacon-*` sends `Authorization: Bearer <access token>`. Refresh before expiry; on `401` refresh once and retry, then send the user to sign-in.
- **Gate broadcasting on being signed in** and show the plan limits from `rpc('my_plan')`.
- **Account deletion** (Google Play requirement): a "Delete account" button that calls `account-delete`, then clears local data. Also provide a web URL for deletion requests in your Play listing.
- Replace the Phase 2 `BeaconTokenStore` / publish-token code in the plan with this session; nothing secret is stored per beacon.

### Web: quick account for chat

Viewing stays account-free. The chat box shows "Sign in to chat" until the user has a real account.

```tsx
// 1) Viewing: anonymous session so the private Realtime channel can be joined
await supabase.auth.signInAnonymously()          // only if there is no session yet

// 2) "Join chat" dialog: name + email  ->  send a code (no leaving the page)
await supabase.auth.signOut()                    // drop the anonymous session
await supabase.auth.signInWithOtp({
  email,
  options: { shouldCreateUser: true, data: { display_name: name } },
})

// 3) User types the 6-digit code
const { error } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' })

// 4) Re-authorise Realtime and re-subscribe with the new identity
await supabase.realtime.setAuth()
// rejoin channel `beacon:${slug}` ...

// 5) Existing user whose profile still says "Guest" (name_set = false)
await supabase.rpc('set_display_name', { p_name: name })

// 6) Post
const { error: e } = await supabase.rpc('post_chat_message', { p_slug: slug, p_body: text })
// map error.message: rate_limited | muted | chat_closed | name_required | account_required | invalid_body
```

Also offer **Continue with Google** (`signInWithOAuth`). Keep the viewer's map running during sign-in: it only needs the channel re-joined.

Chat moderation from the owner's phone or web panel: `delete_chat_message`, `mute_chat_user`, and `beacon-state` with `chat_mode`. Viewers can `report_chat_message`.

## 5. Plans and limits

`plans` ships with placeholder values (free: 1 active beacon, 24 h horizon, 7 days replay, 30 photos; pro: 3 / 7 days / 30 days / 200). Edit the rows to match your pricing. Entitlements are written only by the service role; add a Paystack webhook function later that verifies Paystack's signature and upserts `entitlements`. Never put the Paystack secret key in the app.

## 6. Security checklist (before launch)

- [ ] `tests/rls_probe.sql` passes on staging
- [ ] Anonymous sign-ins enabled **and** the per-IP limit raised; polling fallback built in the web viewer
- [ ] Realtime "allow public access" is OFF
- [ ] Custom SMTP configured; email templates contain `{{ .Token }}`
- [ ] `SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET` appear nowhere in the Android app or the Next.js client bundle
- [ ] Android signing keystore and the previously exposed Paystack key handled (see the plan, Section 3 P0-5/P0-6)
- [ ] Privacy policy covers location sharing, chat, photos, retention, account deletion
- [ ] Abuse contact + a way to act on `beacon_message_reports`

## 7. Staging Realtime load probe

Run the fan-out probe only against a disposable staging project with a dedicated signed-in owner that has no active beacon. Keep the owner's short-lived access token in a private env file outside the repository and set `SUPABASE_STAGING=true`; the script needs only the project URL, anon key, and that token. It creates a one-hour beacon, connects 200 anonymous Realtime clients by default, sends synthetic points through `beacon-points`, reports missing deliveries and p50/p95/p99/max receipt latency, then removes the beacon and temporary anonymous user.

```bash
node --env-file=/secure/path/youplot-staging-load.env supabase/tests/realtime_load_probe.mjs
```

Set `SUPABASE_LOAD_VIEWERS` to 200–1000, `SUPABASE_LOAD_POINTS` to 1–50, and optionally `SUPABASE_LOAD_TIMEOUT_MS` to adjust the probe. All simulated sockets share one temporary anonymous JWT so the test measures Realtime fan-out without creating hundreds of Auth users. The script does not use a service-role key. Record the JSON report with the staging run before closing V7.5b.1.

## 8. Staging backend contract probe

Run this only against a disposable staging project with a dedicated signed-in owner that has no active beacon. Set `SUPABASE_STAGING=true` in the private env file. It checks duplicate point ingestion, malformed point dropping, the 100-point batch limit, and removes its temporary beacon. It uses the same private env file as the load probe and does not need a service-role key.

```sh
node --env-file=/secure/path/youplot-staging-load.env supabase/tests/backend_contract_probe.mjs
```

The probe succeeds only when a repeated sequence is stored once, invalid points are dropped, and a 101-point batch returns HTTP 413. Record its JSON output with the staging run before closing V7.5b.1.


## 9. Stale retention probe

Run supabase/tests/retention_probe.sql in a disposable local or staging database as the database owner. It requires one Auth user, inserts temporary stale and expired beacons, exercises stale cleanup and the expired-end trigger, and checks the seven-day default against that owner's plan cap. The transaction rolls back on success; no migration or purge schedule is run by the probe.


## 10. Media commit probe

Run `supabase/tests/media_commit_probe.sql` on a disposable local or staging database as the database owner after applying migrations through `0017`. It temporarily sets the sample owner's current plan cap to one, creates a beacon, checks first-commit and retry idempotency, and confirms a second media row is rejected. The entire transaction rolls back, including the plan change and beacon/media rows. This checks sequential behavior; the database row lock is what serializes concurrent commits.


## 11. Concurrent media cap probe

Run `supabase/tests/media_commit_race_probe.mjs` only on a disposable staging project with a dedicated signed-in owner who has no active beacon. Temporarily set that owner's effective `max_media_per_beacon` to `1`, then run with a private environment file containing the owner access token and service-role key. It first races two owner Storage uploads; exactly one must pass the RLS cap. It then seeds two objects with the service-role client and races owner `beacon-media-commit` calls; exactly one commit must succeed, one must return `403 media_limit`, and the active row count must be one. The service-role key is used only for test setup and cleanup and is never printed. The script removes its uploaded objects and temporary beacon. Restore the staging plan limit after the run.

```bash
node --env-file=/secure/path/youplot-staging-load.env supabase/tests/media_commit_race_probe.mjs
```

# YouPlot Live Beacon implementation tasks

The implementation is tracked across YouPlot-Android, YouPlot-Web, and the nested `supabase/` project. The Revision 2 source supplied in `files/backend/` is integrated here; the project owner handles Supabase project setup, deployment, and runtime validation. Phase 0 hardening precedes beacon storage; backend contracts are prerequisites for client integration. The source plan is `/home/sirodevs/Downloads/YouPlot_Live_Beacon_Web_Plan.md`.

## Revision 2 — account-based client integration

The owner’s side bundle at `files/` revises broadcaster authentication to Supabase accounts and defines plan-level beacon resumption. Its `files/backend/supabase/` source is now the canonical checked-in backend. Do not copy its sample Room v1→v2 migration directly: the Android app is already at Room v7 and uses an additive v7→v8 migration.

- [x] C2.1 Add reusable web email-code and Google account flows, Google OAuth callback, account-name setup, and account deletion; keep anonymous sessions for viewing.
- [x] C2.2 Move web chat posting, display names, reporting, and Realtime event handling to Revision 2 RPCs.
- [x] C2.8 Add owner chat moderation controls for deleting messages and muting members.
- [x] C2.3 Move `/go` broadcaster calls to signed-in sessions, a stable `client_ref`, resumable beacon creation, and server-backed sequence recovery.
- [x] C2.4 Add Android email/password, Google, secure session refresh, auth callback handling, and account deletion.
- [x] C2.5 Rebase the side Room model onto an additive v7→v8 migration, preserving activity and track-point data while making beacon state plan-scoped.
- [x] C2.6 Move Android beacon, chat, and media APIs from per-beacon tokens to authenticated Revision 2 functions/RPCs and Storage rules.
- [ ] C2.7 Verify Android/Web clients against the owner’s merged/deployed Revision 2 backend; backend migration and RLS checks remain owner work.

## Phase 0 — Android hardening

- [x] A0.1 Remove unnecessary background-location and activity-recognition prompts.
- [x] A0.2 Enable location foreground-service permissions; reduce Sentry location exposure.
- [x] A0.10 Explain precise location and notification use before runtime prompts; request fine+coarse location together and `POST_NOTIFICATIONS` on Android 13+, with retry controls.
- [x] A0.3 Remove the Paystack secret from Android BuildConfig and ignore signing material.
- [ ] A0.9 Revoke the former Paystack secret in its dashboard; no replacement key is planned.
- [x] A0.4 Export Room schemas and preserve user data with migrations.
- [x] A0.5 Make TrackingService the sole location collector; observe persisted state from the ViewModel.
- [x] A0.6 Use timestamped GeoFix data, GPS speed, accuracy and jump filtering.
- [x] A0.7 Keep stop verification and waypoint reminders with the service lifecycle.
- [x] A0.8a Scrub coordinate-bearing Sentry errors and disable sampled performance traces.
- [x] A0.8b Keep route/activity backups while excluding beacon tokens.
- [x] A0.8c Verify signing material is ignored and absent from Git history.
- [x] A0.8d Confirm the release keystore and password stayed private.

The owner confirmed Paystack is not planned and the release keystore remained private. The old Paystack secret was compiled into an older build, so disable/revoke it before closing A0.9.

## Phase 1 — Supabase backend source

- [x] B2.1 Replace the legacy token schema with Revision 2 profiles, plans, entitlements, plan-owned beacons, points, chat, reports, media, and rate-limit tables with RLS.
- [x] B2.2 Add account-authorized beacon creation, point ingestion, state/end, media, and account-deletion Edge Functions.
- [x] B2.3 Add private Realtime receive policies, snapshot/backfill/chat/media RPCs, moderation, battery telemetry, and multi-day `client_ref` resumption.
- [x] B2.4 Add maintenance functions, stale-beacon cleanup, purge scheduling snippet, and an RLS probe.
- [x] B2.5 Type-check the supplied Edge Functions with the included strict TypeScript configuration and stubs.
- [ ] B2.6 Run the migrations and RLS probe on a local/staging Supabase project; check Realtime, Storage, cron, and deployed function behavior. **Owner: user**
- [x] B2.7 Resume a valid plan beacon on its existing link, apply the latest sharing options, and renew expiry within the current plan cap.

The Revision 2 backend source is integrated, but it has not been applied to a database or deployed. The Supabase CLI, Deno, and PostgreSQL client are unavailable here; config keys and database behavior still need the owner’s local/staging validation.

## Phase 2 — Android beacon

- [x] A2.1 Add track-point/beacon Room entities and non-destructive migrations.
- [x] A2.2 Persist full-fidelity service GeoFix records and monotonic beacon sequences.
- [x] A2.3 Store authenticated account sessions with Android Keystore encryption; add account-authorized beacon create/state/end/reset APIs.
- [x] A2.4 Buffer offline points, batch uploads and retry through WorkManager.
- [x] A2.5a Filter device-local privacy zones and migrate saved start-point settings.
- [x] A2.5b Add privacy-zone controls to the start-point form.
- [x] A2.5c Add explicit Go Live, delay, speed, status, share and stop controls.
- [x] A2.5d Sync the foreground notification with live/paused/ended state.
- [x] A2.6 Include planned waypoint ETAs in the route payload.
- [x] A2.7 Add confirmed link rotation and update the plan-scoped local share URL.
- [x] A2.8 Adapt foreground location sampling for movement and battery level.
- [x] A2.9 Flush point batches on the adaptive foreground cadence with delayed WorkManager recovery.
- [x] A2.10 Add localized battery-reliability guidance with system battery and app-settings links.
- [x] A2.11 Add pre-start live opt-in; persist Go Live defaults for alias, expiry, delay, speed visibility, and chat mode in Android Settings. The app and Revision 2 create function validate `expires_in_hours`; the backend applies the signed-in user's plan cap.
- [x] A2.12 Keep one beacon identity, link, and sequence across activities in the same plan using stable `client_ref`; owner deployment must honor the Revision 2 contract.
- [x] A2.13 Default new beacon links to 12 hours and schedule a durable four-hour live reminder that rechecks status and expiry before notifying.
- [x] A2.14 Resume a locally paused plan beacon from a new activity while recovering the server sequence.
- [x] A2.15 Publish live distance, elapsed time, ETA, next waypoint, and plan-day progress through stats-only updates once per minute; skip updates while paused.

## Phase 3 — Web viewer

- [x] W3.1 Add validated beacon DTOs and dynamic snapshot loading.
- [x] W3.2 Add private Realtime subscription, sequence dedupe, reconnect backfill and polling fallback.
- [x] W3.3 Add MapLibre route/trail/waypoints, freshness, status, stats and follow controls.
- [x] W3.4 Add noindex metadata, location-free Open Graph preview and viewer security headers.
- [x] W3.5 Show a localized low-battery warning when the latest viewer point includes battery telemetry.
- [x] W3.6 Keep broadcaster branding, page metadata and Open Graph alt text in the English localization catalog.
- [x] W3.7 Validate and render multi-day plan progress, and refresh viewer stats from snapshot polling.

The web viewer accepts an optional `battery` field from snapshot, backfill and Realtime points. The Revision 2 source projects battery telemetry through those reads; the owner must deploy it before the warning can appear against the real backend.

The Android app includes email/password and Google Credential Manager sign-in, encrypted refreshable sessions, the `youplot://auth/callback` deep link, profile naming, sign-out and account deletion. Beacon state is stored per plan, with a v7→v8 additive Room migration; beacon, chat and media owner calls use the signed-in account session. Configure the Google Web client ID in `local.properties` and allow the Android redirect in Supabase Auth before exercising those flows.

## Phase 4 — Chat

- [x] B4.1 Add chat, reports, rate limits and owner moderation RPCs with account authorization.
- [x] B4.2 Add idempotent client message IDs so browser retries cannot duplicate chat rows.
- [x] W4.1 Add text-only viewer chat, history, reporting and plain-text rendering.
- [x] W4.2 Queue offline viewer messages and retry transient failures up to three times after reconnecting.
- [x] A4.1 Add owner chat-mode controls and viewer mute/delete actions.
- [x] A4.2 Add localized owner quick replies to the Android tracker chat panel.
- [x] A4.3 Add localized notification quick replies while keeping tracking and beacon controls accessible in separate notifications.

## Phase 5 — Gallery

- [x] B5.1 Add the private media bucket, signed upload/read, commit validation and cleanup.
- [x] W5.1 Add gallery, signed URL recovery, lightbox, map pins and live media updates.
- [x] A5.1 Add resized, EXIF-stripped broadcaster uploads and gallery controls.

## Phase 6 — Web broadcaster and launch preparation

- [x] W6.1a Create browser beacons with the signed-in account session and keep owner session state tab-scoped.
- [x] W6.1b Collect foreground location, queue ordered points in IndexedDB and drain after reconnect.
- [x] W6.1c Explain browser background limits; require a deliberate location-sharing action.
- [x] W6.1d Rotate the browser share link without changing the offline queue key.
- [x] A6.1a Add the dashboard entry and origin-restricted in-app beacon viewer.
- [x] A6.1b Warn route planners that the current OSRM driving profile may not suit every activity.
- [x] A6.1c Show a localized viewer skeleton while the embedded beacon page loads.
- [x] A6.2a Observe local beacon history and load share URLs from plan-scoped Room state.
- [x] A6.2b Show current and past beacons on Android Dashboard with copy-link and stop-sharing actions.
- [x] A6.2c Confirm deletion, immediately delete the remote beacon, clear local beacon state/upload associations, and preserve recorded activity points.
- [x] A6.3 Move dashboard branding, empty-state copy, filters, plan summaries, and floating-action labels into Android resources.
- [x] A6.4 Move tracker controls, planned-stop reminders, and map marker labels into Android resources.
- [x] A6.5 Show a localized tracker startup error instead of raw exception text.
- [x] X6.1a Add a localized public safety contact.
- [x] X6.1b Document environment, report handling and launch operations.
- [ ] X6.1c Run local Supabase RLS, Realtime, Storage and cron checks. **Owner: user**
- [ ] X6.1d Select production hosting/domain/project and tile/geocoding providers; complete legal, Play Console, monitoring and abuse-owner decisions. The owner chose to keep the current public OSRM driving endpoint for now, with its sport-suitability limitation documented.

Android beacon history is local to Room; the Supabase session is encrypted in Android Keystore. Clearing app data removes local owner controls for an unexpired beacon, which then relies on server expiry and stale-beacon cleanup.

## Phase 7 — Verification and launch gates

- [x] V7.1 Re-run Android unit coverage against the Revision 2 account and plan-scoped beacon interfaces.
- [x] V7.2 Run Room MigrationTestHelper through v1→v8 and verify preserved user data, plan-level sequences, upload batching, and point preservation on a device. Three instrumentation tests pass on Pixel Fold / Android 17.
- [x] V7.3 Build Next.js, statically type-check Edge Functions and smoke-check `/` and `/go`.
- [ ] V7.4 Run local Supabase migrations and verify RLS, Realtime, Storage and cron. **Owner: user**
- [x] V7.5a Add and run mocked Playwright checks for lifecycle states, polling recovery/dedupe, link rotation, chat XSS/rate-limit feedback and gallery URL refresh.
- [ ] V7.5b Run backend idempotency/bad-data/load probes, real backend reconnect/moderation checks and low-end-device review. `:feature:route:compileDebugKotlin` passes, and Android 17 AVD walkthroughs visually confirmed the driving-profile suitability warning and tracker startup. A 768 MB profile stalled with system-server ANRs; a 1.5 GB profile exercised route comparison and tracker start/stop after one recoverable System UI ANR. This emulator has no host KVM and is not a physical low-end device. A Compose UI assertion still cannot run because Espresso fails before the assertion on Android 17 with `NoSuchMethodException: android.hardware.input.InputManager.getInstance`. Android route candidates still use OSRM `/driving` for every sport. Mobile Lighthouse was run against the local production build with mocked Supabase: home 96/100 performance, 100 accessibility, 100 best practices, 100 SEO; viewer 94 performance, 100 accessibility, 96 best practices, 50 SEO (expected from `noindex`).
- [ ] V7.6 Complete field/battery tests and staging/production privacy, Play Console, provider, monitoring and abuse-response gates.

Current verification: Android `:app:assembleDebug`, all 25 `:app:testDebugUnitTest` tests, and all six `:app:connectedDebugAndroidTest` tests pass, including paused plan-beacon resumption, sequence recovery, and plan-day derivation. The embedded viewer skeleton also compiles in `:feature:extra:compileDebugKotlin`. Android upload retries honor `Retry-After`; permanent client errors no longer strand batches in the retry queue. Web `npm test` passes all seven Node tests, `npm run build` passes, and all 12 mocked Playwright E2E tests pass. The supplied Supabase Edge Functions pass `tsc --noEmit --strict -p supabase/typecheck/tsconfig.json` against the included stubs; this does not validate real Supabase types or SQL behavior. No Supabase migration has been run and no live service has been used; local/staging validation remains with the owner.

- [x] C2.9 Adapt Web snapshot, live-state, and gallery reads to Revision 2 RPC and Edge Function responses.

# YouPlot Live Beacon implementation tasks

The implementation is tracked across YouPlot-Android and YouPlot-Web. The repository also contains `YouPlot-Web/supabase/`, which the project owner is handling; this agent scope covers the Android and web clients plus documentation. Phase 0 hardening precedes beacon storage; backend contracts are prerequisites for client integration. The source plan is `/home/sirodevs/Downloads/YouPlot_Live_Beacon_Web_Plan.md`.

## Revision 2 — account-based client integration

The owner’s side bundle at `files/` revises broadcaster authentication to Supabase accounts and defines plan-level beacon resumption. Use `files/YouPlot_Live_Beacon_Web_Plan.md` and `files/backend/README.md` as the client contract. Do not copy its sample Room v1→v2 migration directly: the Android app is already at Room v7. The tracked `supabase/` directory is still the older publish-token implementation and remains owner-managed.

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

- [x] B1.1 Add Supabase CLI configuration and ordered migrations.
- [x] B1.2 Add beacon, point, chat, moderation, media and create-rate-limit tables with RLS.
- [x] B1.3 Add validated snapshot/backfill RPCs and private Realtime receive authorization.
- [x] B1.4 Add beacon creation and point-ingest Edge Functions with hashed publish tokens and input bounds.
- [x] B1.4a Enforce a per-beacon point token bucket with bounded burst/refill and Retry-After responses.
- [x] B1.5a Add publish-token-authorized state and end functions with bounded retention.
- [x] B1.5b Add stale-beacon ending and nightly pg_cron purge.
- [x] B1.5c Delete Storage objects before cascading expired beacon rows.
- [x] B1.7 Rotate the public slug with the publish token; invalidate the previous link.
- [ ] B1.8 Expose optional battery telemetry in viewer snapshot/backfill/Realtime point payloads. **Owner: user**
- [ ] B1.9 Validate and honor the Android `expires_in_hours` field in `beacon-create` (1–168 hours), including the returned `expires_at`. **Owner: user**
- [ ] B1.10 Decide and implement the backend lifecycle contract for one beacon link across multi-day plans. **Owner: user**
- [x] B4.2 Add a service-role-only global viewer blocklist and enforce it on chat sends.
- [ ] B1.6 Run migrations on a local Supabase stack and verify RLS/security policies. **Owner: user**

The owner will implement and validate the Supabase work, including B1.8–B1.10, and run the local Supabase stack and migrations; this task tracker does not claim those runtime checks have passed.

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
- [x] A2.7 Add confirmed link rotation and update encrypted credentials.
- [x] A2.8 Adapt foreground location sampling for movement and battery level.
- [x] A2.9 Flush point batches on the adaptive foreground cadence with delayed WorkManager recovery.
- [x] A2.10 Add localized battery-reliability guidance with system battery and app-settings links.
- [x] A2.11 Add pre-start live opt-in; persist Go Live defaults for alias, expiry, delay, speed visibility, and chat mode in Android Settings. The app sends a validated `expires_in_hours` value; the current create function still fixes expiry at 24 hours pending B1.9.
- [x] A2.12 Keep one beacon identity, link, and sequence across activities in the same plan using stable `client_ref`; owner deployment must honor the Revision 2 contract.

## Phase 3 — Web viewer

- [x] W3.1 Add validated beacon DTOs and dynamic snapshot loading.
- [x] W3.2 Add private Realtime subscription, sequence dedupe, reconnect backfill and polling fallback.
- [x] W3.3 Add MapLibre route/trail/waypoints, freshness, status, stats and follow controls.
- [x] W3.4 Add noindex metadata, location-free Open Graph preview and viewer security headers.
- [x] W3.5 Show a localized low-battery warning when the latest viewer point includes battery telemetry.
- [x] W3.6 Keep broadcaster branding, page metadata and Open Graph alt text in the English localization catalog.

The web viewer accepts an optional `battery` field from snapshot, backfill and Realtime points. Add it to the public point projections in the Supabase read RPCs and Realtime payload before expecting the warning to appear; those backend changes and their security checks remain owner work.

The Android app includes email/password and Google Credential Manager sign-in, encrypted refreshable sessions, the `youplot://auth/callback` deep link, profile naming, sign-out and account deletion. Beacon state is stored per plan, with a v7→v8 additive Room migration; beacon, chat and media owner calls use the signed-in account session. Configure the Google Web client ID in `local.properties` and allow the Android redirect in Supabase Auth before exercising those flows.

## Phase 4 — Chat

- [x] B4.1 Add chat, reports, rate limits and owner moderation Edge Functions.
- [x] W4.1 Add text-only viewer chat, history, reporting and plain-text rendering.
- [x] A4.1 Add owner chat-mode controls and viewer mute/delete actions.
- [x] A4.2 Add localized owner quick replies to the Android tracker chat panel.
- [x] A4.3 Add localized notification quick replies while keeping tracking and beacon controls accessible in separate notifications.

## Phase 5 — Gallery

- [x] B5.1 Add the private media bucket, signed upload/read, commit validation and cleanup.
- [x] W5.1 Add gallery, signed URL recovery, lightbox, map pins and live media updates.
- [x] A5.1 Add resized, EXIF-stripped broadcaster uploads and gallery controls.

## Phase 6 — Web broadcaster and launch preparation

- [x] W6.1a Create browser beacons through the publish API and keep the owner token in session storage.
- [x] W6.1b Collect foreground location, queue ordered points in IndexedDB and drain after reconnect.
- [x] W6.1c Explain browser background limits; require a deliberate location-sharing action.
- [x] W6.1d Rotate the browser share link without changing the offline queue key.
- [x] A6.1a Add the dashboard entry and origin-restricted in-app beacon viewer.
- [x] A6.1b Warn route planners that the current OSRM driving profile may not suit every activity.
- [x] A6.2a Observe local beacon history and load share URLs from encrypted Android storage.
- [x] A6.2b Show current and past beacons on Android Dashboard with copy-link and stop-sharing actions.
- [x] A6.2c Confirm deletion, revoke the remote link, clear local credentials/upload associations, and preserve recorded activity points.
- [x] A6.3 Move dashboard branding, empty-state copy, filters, plan summaries, and floating-action labels into Android resources.
- [x] A6.4 Move tracker controls, planned-stop reminders, and map marker labels into Android resources.
- [x] A6.5 Show a localized tracker startup error instead of raw exception text.
- [x] X6.1a Add a localized public safety contact.
- [x] X6.1b Document environment, report handling and launch operations.
- [ ] X6.1c Run local Supabase RLS, Realtime, Storage and cron checks. **Owner: user**
- [ ] X6.1d Select production hosting/domain/project and tile/geocoding providers; complete legal, Play Console, monitoring and abuse-owner decisions. The owner chose to keep the current public OSRM driving endpoint for now, with its sport-suitability limitation documented.

Android beacon history is local to encrypted device storage; no account-backed recovery exists. Clearing app data can remove owner control of an unexpired beacon, which then relies on server expiry and stale-beacon cleanup.

## Phase 7 — Verification and launch gates

- [x] V7.1 Run Android unit coverage for privacy zones, GeoFix handling, elapsed time, measured speed, adaptive location/upload cadence, and stable route-local waypoint identities.
- [x] V7.2 Run Room MigrationTestHelper v1→v7; verify preserved data, monotonic sequences across 51 points, upload cutoff, a 50-point batch cap, dashboard projection, revocation retry and activity-point preservation on Pixel Fold / Android 17.
- [x] V7.3 Build Next.js, statically type-check Edge Functions and smoke-check `/` and `/go`.
- [ ] V7.4 Run local Supabase migrations and verify RLS, Realtime, Storage and cron. **Owner: user**
- [x] V7.5a Add and run mocked Playwright checks for lifecycle states, polling recovery/dedupe, link rotation, chat XSS/rate-limit feedback and gallery URL refresh.
- [ ] V7.5b Run backend idempotency/bad-data/load probes, real backend reconnect/moderation checks and low-end-device review. `:feature:route:compileDebugKotlin` passes, and Android 17 AVD walkthroughs visually confirmed the driving-profile suitability warning and tracker startup. A 768 MB profile stalled with system-server ANRs; a 1.5 GB profile exercised route comparison and tracker start/stop after one recoverable System UI ANR. This emulator has no host KVM and is not a physical low-end device. A Compose UI assertion still cannot run because Espresso fails before the assertion on Android 17 with `NoSuchMethodException: android.hardware.input.InputManager.getInstance`. Android route candidates still use OSRM `/driving` for every sport. Mobile Lighthouse was run against the local production build with mocked Supabase: home 96/100 performance, 100 accessibility, 100 best practices, 100 SEO; viewer 94 performance, 100 accessibility, 96 best practices, 50 SEO (expected from `noindex`).
- [ ] V7.6 Complete field/battery tests and staging/production privacy, Play Console, provider, monitoring and abuse-response gates.

Verification: Android unit tests (including adaptive location/upload cadence thresholds, publisher cadence-change rescheduling, 50-point batch limits, privacy-delay waiting, and rate-limit retry preservation) and all three Room instrumentation tests pass (migration preservation, beacon batching/dashboard projection, and remote-revoke retry with local activity-point preservation); Node tests pass; twelve mocked Chromium E2E tests pass. The E2E fixture builds and runs the production Next app against a fake Supabase HTTP API. It does not verify a real Supabase deployment. The Web text audit found no hardcoded words in JSX text or accessible text attributes outside the localization catalog; raw JSX text remains limited to punctuation separators. Android dashboard labels, plan filters, date/quantity summaries, tracker controls, planned-stop reminders, map marker labels and startup errors are resource-backed; `:feature:tracker:compileDebugKotlin` and the full `:app:assembleDebug` build pass. Broadcaster branding and metadata were moved into the catalog and validated with `npm test` and `npm run build`. The Supabase CLI is absent and Docker daemon access is denied in this environment; local backend verification is left to the owner.

- [x] C2.9 Adapt Web snapshot, live-state, and gallery reads to Revision 2 RPC and Edge Function responses.

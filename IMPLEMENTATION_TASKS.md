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
- [ ] C2.7 Verify Android/Web clients against the owner’s merged/deployed Revision 2 backend after the backend gate is green.
- [ ] C2.7a **Owner: user** Verify Android email/Google sign-in, session refresh, beacon create/resume/state/end, chat, and gallery against the deployed backend.
- [ ] C2.7b **Owner: user** Verify Web anonymous viewing, OTP/Google chat account, broadcaster resumption, chat/gallery, and Realtime reconnect against the deployed backend.

## Phase 0 — Android hardening

- [x] A0.1 Remove unnecessary background-location and activity-recognition prompts.
- [x] A0.2 Enable location foreground-service permissions; reduce Sentry location exposure.
- [x] A0.10 Explain precise location and notification use before runtime prompts; request fine+coarse location together and `POST_NOTIFICATIONS` on Android 13+, with retry controls.
- [x] A0.3 Remove the Paystack secret from Android BuildConfig and ignore signing material.
- [ ] A0.9 **Owner: user** Revoke the former Paystack secret in its dashboard; no replacement key is planned.
- [x] A0.4 Export Room schemas and preserve user data with migrations.
- [x] A0.5 Make TrackingService the sole location collector; observe persisted state from the ViewModel.
- [x] A0.6 Use timestamped GeoFix data, GPS speed, accuracy and jump filtering.
- [x] A0.7 Keep stop verification and waypoint reminders with the service lifecycle.
- [x] A0.8a Scrub coordinate-bearing Sentry errors and disable sampled performance traces; test message, exception, breadcrumb, request, user, tag, extra, and context sanitization, including exponent-form coordinates.
- [x] A0.8b Keep route/activity backups while excluding beacon tokens.
- [x] A0.8c Ignore signing material and the supplied `YouPlot.tar.gz` archive; verify those files are not tracked in Git.
- [x] A0.8d Confirm the release keystore and password stayed private.

The owner confirmed Paystack is not planned and the release keystore remained private. The old Paystack secret was compiled into an older build, so disable/revoke it before closing A0.9.

## Phase 1 — Supabase backend source

- [x] B2.1 Replace the legacy token schema with Revision 2 profiles, plans, entitlements, plan-owned beacons, points, chat, reports, media, and rate-limit tables with RLS.
- [x] B2.2 Add account-authorized beacon creation, point ingestion, state/end, media, and account-deletion Edge Functions.
- [x] B2.3 Add private Realtime receive policies, snapshot/backfill/chat/media RPCs, moderation, battery telemetry, and multi-day `client_ref` resumption.
- [x] B2.4 Add maintenance functions, stale-beacon cleanup, purge scheduling snippet, and an RLS probe that only accepts expected authorization-denial SQLSTATEs.
- [x] B2.5 Type-check the supplied Edge Functions with the included strict TypeScript configuration and stubs.
- [ ] B2.6 Close the local/staging Supabase verification gate. **Owner: user**
- [ ] B2.6a **Owner: user** Apply migrations `0001`–`0018` in order to a disposable local or staging database; review each migration result.
- [ ] B2.6b **Owner: user** Run `supabase/tests/rls_probe.sql` and confirm direct table writes, cross-beacon reads, unauthorized RPC calls, Storage path/plan caps, and owner media uploads after cleanup begins are denied.
- [ ] B2.6c **Owner: user** Confirm private-only Realtime: allowed viewers receive events; wrong-slug, invented-topic, and client-send attempts are rejected.
- [ ] B2.6d **Owner: user** Verify owner media upload/commit/delete, `media_commit_probe.sql` and `media_commit_race_probe.mjs` (Storage admission and concurrent commits), viewer signed URLs and expiry, and gallery-disabled privacy behavior.
- [ ] B2.6e **Owner: user** Configure and run the purge schedule plus `retention_probe.sql`; verify stale beacon ending and expired media cleanup in staging.
- [ ] B2.6f **Owner: user** Set required Edge secrets and Auth/SMTP/redirect settings; exercise create, points, state, chat, media, and account deletion on staging.
- [x] B2.7 Resume a valid plan beacon on its existing link, apply the latest sharing options, and renew expiry within the current plan cap.
- [x] B2.8 Serialize same-owner beacon creates in a forward migration so concurrent retries resume one beacon and plan-cap checks cannot race. Migration `0014_serialize_create_beacon.sql` is source-only until owner validation.
- [x] B2.9 Default ended-beacon replay to seven days and cap owner-selected 1-hour, 24-hour, and 7-day retention by plan; retain zero deletes the beacon and its media immediately.
- [x] B2.10 Add a staging-only Realtime fan-out harness that connects 200+ anonymous viewer clients, sends synthetic points, records latency/misses, and cleans up its test beacon.
- [x] B2.11 Add a staging-only owner API probe for point idempotency, malformed-point dropping, and oversized-batch rejection.
- [x] B2.12 Apply the seven-day default, capped by plan, when stale cleanup or expiry-on-resume ends an active beacon; add a rollback-only SQL probe. Migration `0016_default_stale_retention.sql` is source-only until owner validation.
- [x] B2.13 Serialize media idempotency, plan-cap checks, and metadata inserts by beacon; add rollback-only and concurrent HTTP media-cap probes. Migration `0017_serialize_media_commit.sql` is source-only until owner validation.
- [x] B2.14 Serialize Storage uploads per beacon, enforce the owner's original-photo plan cap and valid object paths, block new uploads before beacon/account cleanup, and cover these rules in the RLS and staging probes. Migration `0018_serialize_media_cleanup.sql` is source-only until owner validation.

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
- [x] A2.9a Schedule a network-constrained WorkManager continuation for the remaining privacy delay instead of exponential delay retries; LIVE transitions replace queued waits and drain promptly.
- [x] A2.10 Add localized battery-reliability guidance with system battery and app-settings links.
- [x] A2.11 Add pre-start live opt-in; persist Go Live defaults for alias, expiry, delay, speed visibility, and chat mode in Android Settings. The app and Revision 2 create function validate `expires_in_hours`; the backend applies the signed-in user's plan cap.
- [x] A2.12 Keep one beacon identity, link, and sequence across activities in the same plan using stable `client_ref`; owner deployment must honor the Revision 2 contract.
- [x] A2.13 Default new beacon links to 12 hours and schedule a durable four-hour live reminder that rechecks status and expiry before notifying.
- [x] A2.14 Resume a locally paused plan beacon from a new activity while recovering the server sequence.
- [x] A2.15 Publish live distance, elapsed time, ETA, next waypoint, and plan-day progress through stats-only updates once per minute; skip updates while paused.
- [x] A2.16 Let owners select 1-hour, 24-hour, or 7-day replay when stopping; confirm immediate deletion and clear local beacon state while preserving activity points.

## Phase 3 — Web viewer

- [x] W3.1 Add validated beacon DTOs and dynamic snapshot loading.
- [x] W3.2 Add private Realtime subscription, sequence dedupe, reconnect backfill and polling fallback.
- [x] W3.3 Add MapLibre route/trail/waypoints, freshness, status, stats and follow controls. Freshness follows the Android adaptive upload cadence from point speed/battery (or timestamps when speed is hidden) and adds the configured on-device privacy delay.
- [x] W3.4 Add noindex metadata, location-free Open Graph preview and viewer security headers.
- [x] W3.5 Show a localized low-battery warning when the latest viewer point includes battery telemetry.
- [x] W3.6 Keep broadcaster branding, page metadata and Open Graph alt text in the English localization catalog.
- [x] W3.7 Validate and render multi-day plan progress, and refresh viewer stats from snapshot polling.
- [x] W3.8 Page older point sequences beyond the bounded initial snapshot so ended beacons can replay the complete trail.
- [x] W3.9 Re-simplify trails on zoom changes with zoom-dependent tolerance while preserving the 2,000-point render cap.
- [x] W3.10 Animate the live marker across the observed point interval, capped to the tracker's 30-second cadence.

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
- [x] A4.4 Replace Android owner chat polling with a private Realtime channel, message/delete events, reconnect history reload, heartbeats, and in-band account token refresh.

The Web chat outbox assigns one client message ID and reuses it for up to three attempts. `0013_chat_idempotency.sql` makes those retries idempotent; existing Android RPC calls may omit the defaulted ID. This migration has not been run.

## Phase 5 — Gallery

- [x] B5.1 Add the private media bucket, signed upload/read, commit validation and cleanup.
- [x] B5.2 Add owner-controlled gallery visibility to snapshots and state Realtime; hide viewer metadata, signed paths, and media broadcasts while disabled while preserving owner access. Migration `0015_gallery_visibility.sql` is source-only until owner validation.
- [x] W5.1 Add gallery, signed URL recovery, lightbox, map pins, and live media insertion/deletion updates.
- [x] W5.2 Accept all 200 media rows returned by the Revision 2 Pro gallery limit.
- [x] W5.3 Apply live gallery visibility immediately and stop loading or displaying viewer gallery content while disabled.
- [x] A5.1 Add resized, EXIF-stripped broadcaster uploads and gallery controls.
- [x] A5.2 Add an owner visibility toggle that updates the backend and local beacon state.

## Phase 6 — Web broadcaster and launch preparation

- [x] W6.1a Create browser beacons with the signed-in account session and keep owner session state tab-scoped.
- [x] W6.1b Collect foreground location, queue ordered points in IndexedDB and drain after reconnect.
- [x] W6.1c Explain browser background limits; require a deliberate location-sharing action.
- [x] W6.1d Rotate the browser share link without changing the offline queue key.
- [x] W6.1e Add 1-hour, 24-hour, 7-day, and immediate-delete retention choices to the web broadcaster with a 7-day default.
- [x] A6.1a Add the dashboard entry and origin-restricted in-app beacon viewer; normalize HTTPS origins and reject credential-bearing or off-route navigation. Four URL-policy instrumentation tests pass on Android 17.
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
- [ ] X6.1d Close production launch decisions and operations.
- [ ] X6.1d.1 **Owner: user** Select production hosting, domain, Supabase project, environment secrets, and Auth redirect URLs.
- [ ] X6.1d.2 **Owner: user** Select production map-tile and geocoding providers; the current public OSRM driving endpoint remains the routing choice, with its sport-suitability warning.
- [ ] X6.1d.3 **Owner: user** Approve the privacy policy, location/photo/chat disclosures, retention wording, and required Kenya data-protection review.
- [ ] X6.1d.4 **Owner: user** Complete Play Console location foreground-service, data-safety, account-deletion, and store-listing declarations.
- [ ] X6.1d.5 **Owner: user** Set production monitoring and alerts for Edge errors, Realtime connections, point latency, and upload failures.
- [ ] X6.1d.6 **Owner: user** Assign the abuse/report owner and document report review, takedown, and urgent response steps.
- [ ] X6.1d.7 **Owner: user** Confirm Supabase/Realtime capacity, staging and production separation, and database backup/restore coverage.

Android beacon history is local to Room; the Supabase session is encrypted in Android Keystore. Clearing app data removes local owner controls for an unexpired beacon, which then relies on server expiry and stale-beacon cleanup.

## Phase 7 — Verification and launch gates

- [x] V7.1 Re-run Android unit coverage against the Revision 2 account and plan-scoped beacon interfaces.
- [x] V7.2 Run Room MigrationTestHelper through v1→v8 and verify preserved user data, plan-level sequences, upload batching, and point preservation on a device. All 17 connected instrumentation tests pass on the Medium Phone API 37 AVD / Android 17.
- [x] V7.2a Exercise TrackPointRepoImpl with fixes inside and outside a saved privacy zone; verify the hidden fix remains local without a beacon sequence and is excluded from the upload batch. Focused instrumentation passes on Pixel Fold / Android 17.
- [x] V7.3 Build Next.js, statically type-check Edge Functions and smoke-check `/` and `/go`.
- [ ] V7.4 Close only after all B2.6 migration, RLS, Realtime, Storage, cron, and function checks have evidence. **Owner: user**
- [x] V7.5a Add and run mocked Playwright checks for lifecycle states, polling recovery/dedupe, link rotation, account-deletion local-state cleanup, chat XSS/rate-limit feedback, gallery URL refresh, broadcaster retention choices, and viewer/broadcaster security headers.
- [ ] V7.5b Close backend, live-client, and low-end-device verification.
- [ ] V7.5b.1 **Owner: user** Run `backend_contract_probe.mjs` and the 200+ viewer load probe; record latency and failure results.
- [ ] V7.5b.2 **Owner: user** Verify real-backend reconnect/backfill, chat moderation, gallery updates, and token refresh on Android and Web.
- [ ] V7.5b.3 **Owner: user** Review screen-off tracking and tracker startup/stop on a physical low-end Android device; record battery and lifecycle behavior.
- [x] V7.5b.4 Add and run Compose assertions for 1-hour, 24-hour, and default 7-day replay choices plus immediate-delete confirmation on Pixel Fold / Android 17.

Prior observations: `:feature:route:compileDebugKotlin` passes, and Android 17 AVD walkthroughs visually confirmed the driving-profile suitability warning and tracker startup. A 768 MB profile stalled with system-server ANRs; a 1.5 GB profile exercised route comparison and tracker start/stop after one recoverable System UI ANR. This emulator has no host KVM and is not a physical low-end device. Android route candidates still use OSRM `/driving` for every sport. Mobile Lighthouse was run against the local production build with mocked Supabase: home 96/100 performance, 100 accessibility, 100 best practices, 100 SEO; viewer 94 performance, 100 accessibility, 96 best practices, 50 SEO (expected from `noindex`).
- [ ] V7.6 Close field and production-readiness gates.
- [ ] V7.6a **Owner: user** Run a one-hour field activity with intermittent coverage, airplane-mode interruption, screen-off, and recovery; confirm ordered point delivery.
- [ ] V7.6b **Owner: user** Compare one-hour adaptive-sampling battery use across two budget phones and capture low-battery behavior.
- [ ] V7.6c **Owner: user** Complete the staging/production privacy, Play Console, provider, monitoring, and abuse-response checks listed in X6.1d.

Current verification (2026-11-28): Android `:app:compileDebugKotlin`, `:app:testDebugUnitTest`, and `:app:compileDebugAndroidTestKotlin` pass. All 17 connected instrumentation tests pass on the Medium Phone API 37 AVD / Android 17, including Room migration/data preservation, plan-beacon resumption, account deletion, privacy-zone exclusion from beacon upload, gallery visibility, viewer URL policy, and retention choices with immediate-delete confirmation. The Compose retention tests explicitly use `UnconfinedTestDispatcher` so their initial content is available before semantics queries. Unit coverage verifies location redaction across Sentry event fields, including decimal and exponent-form coordinates in either latitude-longitude or GeoJSON longitude-latitude order. Android upload retries honor `Retry-After`, permanent client errors no longer strand batches, delayed privacy uploads resume at the correct time, and paused beacon resumption schedules an immediate drain. The packaged Debug APK has 13 DEX files and none contains Paystack secret or Supabase service-role markers; its merged manifest keeps location foreground-service permissions, excludes background-location and activity-recognition permissions, disables Sentry PII/screenshot/view-hierarchy/traces, and backup rules exclude beacon tokens and account sessions.

Web `npm test` passes across all 8 test files; strict app TypeScript and Edge stub checks pass; `npm run build` succeeds; and `npm run test:e2e` passes all 22 serial Playwright scenarios, including account-deletion local state/queue cleanup, owner-authorized sequence recovery, viewer/broadcaster security headers, and the 1-hour, 24-hour, 7-day, and immediate-delete retention flows. The Edge check uses included stubs and does not validate actual Supabase types or SQL behavior. A production build with a fake `SUPABASE_SERVICE_ROLE_KEY` sentinel was scanned under `.next/static`; no client asset contained it.

The staging load and backend contract probes pass `node --check`; neither has been run against a live service. No Supabase migration has been applied. Backend migration, RLS, Realtime, Storage, cron, and staging probe execution remain owner-run gates.

- [x] C2.9 Adapt Web snapshot, live-state, and gallery reads to Revision 2 RPC and Edge Function responses.
- [x] C2.10 Preserve allowlisted PostgREST chat error codes in Android and keep API errors out of invalid-history parsing.
- [x] C2.11 Recover broadcaster sequences through owner-authorized `beacon-state` instead of direct beacon table reads; cover Web resume behavior.
- [x] C2.12 Paginate owner media cleanup during account deletion so PostgREST row limits cannot leave private files behind.
- [x] C2.13 Attempt Android cleanup after remote deletion across cancellation or store errors; clear the Web owner queue after backend success and reset shared account state. Verify the Android repository deletion path with instrumentation.

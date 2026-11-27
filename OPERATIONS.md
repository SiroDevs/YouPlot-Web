# YouPlot Live operations and launch checklist

This project contains the Next.js viewer and broadcaster plus the Supabase migrations and Edge Functions in `supabase/`. Local build success does not mean the cloud backend or production deployment has been verified.

## Configuration

Set the following in the web hosting environment:

- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` for browser reads and Edge Function calls.
- `SUPABASE_SERVICE_ROLE_KEY` as a server-only runtime secret for signed gallery reads. Never expose it in client code, logs, or a `NEXT_PUBLIC_` variable.
- `NEXT_PUBLIC_APP_URL` to the canonical HTTPS web origin.
- `NEXT_PUBLIC_MAP_STYLE_URL` and `NEXT_PUBLIC_MAP_ALLOWED_ORIGINS` for the selected tile provider and its required style, tile, glyph, and sprite origins.
- `NEXT_PUBLIC_ABUSE_CONTACT` to the public address that owns safety and abuse reports.

Configure these Supabase Edge Function secrets:

- `WEB_APP_ORIGIN`: exact canonical web origin, with no trailing slash.
- `BEACON_RATE_LIMIT_SALT`: long random secret used to hash create request identifiers.
- `BEACON_PURGE_SECRET`: long random secret shared only with the scheduled purge request.

Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to hosted Edge Functions. For local functions, provide the local values through an ignored `supabase/.env` file. Keep all secrets out of Git and build output.

## Before a staging or production deploy

1. Choose and configure the web host, canonical HTTPS domain, Supabase project, map tile provider, and routing/geocoding provider. Confirm sport profile support, tile attribution, and privacy terms before launch.
2. Install the Supabase CLI and a Docker-compatible runtime, then run the repository migrations against a clean local stack. Serve every Edge Function locally and exercise its validation and error paths.
3. Review every table, RPC, Storage bucket, Realtime policy, and Edge Function with anonymous and authenticated clients. Confirm base tables and chat reports are not directly readable, viewer links cannot publish, and private media requires signed access.
4. In Supabase Auth, enable anonymous sign-in and disable public Realtime channels. Review anonymous auth and Realtime limits for expected viewer traffic.
5. Configure Edge Function secrets, the cron Vault values `beacon_purge_url` and `beacon_purge_secret`, then deploy migrations and functions to staging. Verify the nightly purge run history.
6. Exercise a staging Android broadcaster, browser broadcaster, viewer, chat report, owner moderation, photo upload, signed photo read, offline recovery, end/replay, and retention deletion.
7. Check CSP origins, browser location permission, noindex/referrer behavior, service-role isolation, backup recovery, alert routing, and log redaction before a public launch.

## Abuse and safety response

Viewers can report chat messages as abuse, spam, or unsafe. Reports are stored in `public.beacon_chat_reports`; access is restricted to the service role. Until an operator console exists, a designated operator must review reports through the trusted Supabase dashboard or another service-role-only workflow. To apply a global chat block, add the viewer UUID to `beacon_global_blocked_viewers`; delete that row to unblock. Never expose service-role access to a browser or Android client.

The web viewer also shows the configured support contact. The team must assign a person to monitor that address and define response, escalation, and retention procedures before sharing public beacon links. The product has no operator console or automatic report triage. The global block list is available only through the trusted Supabase dashboard.

The web low-battery notice requires the public snapshot and backfill RPCs, and private Realtime point projection, to include the optional integer `battery` field from `beacon_points`. Older points may omit it. The viewer validates values from 0 to 100 and warns below 15%; add and security-review those projections in Supabase before relying on the warning.

The Android broadcaster sends a validated `expires_in_hours` value (1–168) to `beacon-create`. The current Edge Function ignores it and always creates a 24-hour beacon, so the selected Android expiry will not take effect until the owner updates and verifies the function. Android currently creates one beacon per activity; one stable link across a multi-day plan needs a backend lifecycle contract and matching Android work.

## Current verification and remaining launch decisions

- `npm run build`, `npm test`, and `npm run test:e2e` pass. Node test suites cover rotated-link validation, offline queue-key persistence, and optional battery DTO validation; twelve Chromium E2E cases cover lifecycle states, polling recovery/deduplication, low-battery warning thresholds, browser link rotation, chat XSS/rate-limit feedback, and signed gallery URL recovery. E2E uses a mocked Supabase API, not a deployed project. Localhost smoke checks rendered `/` and `/go`. Static Edge Function TypeScript checking passed with a temporary Deno globals shim; Deno runtime tests have not run.
- `./gradlew :app:testDebugUnitTest` passes. Unit coverage includes publisher cadence rescheduling and upload-repository 50-point batching, privacy-delay waiting, 429 retry preservation, and unique route-order waypoint IDs for legacy route data and restored tracker progress. `./gradlew :app:connectedDebugAndroidTest` passes three Room tests on Pixel Fold / Android 17: v1→v7 data preservation; monotonic sequence assignment across 51 points, cutoff filtering, retrieval capped at 50 and pending count; plus dashboard projection and remote-revoke retry while preserving activity points.
- `./gradlew :feature:tracker:compileDebugKotlin` and `./gradlew :app:assembleDebug` pass after adding fixed localized `RemoteInput` quick replies to a companion beacon notification and an in-app explanation before combined fine+coarse location and Android 13+ notification prompts. The activity notification keeps Pause/Resume/Stop; the beacon notification keeps Share/Stop sharing/Reply within Android's three-action limit. Start is gated on both permissions, with retry actions on ready and active tracker screens. Manual Android 17 AVD verification passed for the pre-prompt explanation, precise while-in-use location, notification grant, tracker start, and stop; live sharing remained off. Activity notification Resume, Pause, and Stop actions were also exercised; the notification changed to the matching state, then cleared on Stop. That walkthrough exposed duplicate waypoint IDs from legacy route JSON; route and restored-activity converters now normalize IDs from stable route order, and the tracker list also keys rows by route order.
- Android foreground sampling now requests location every 5 seconds while moving, 10 seconds while walking slowly, 30 seconds while stationary, and 15 seconds below 15% battery. The foreground publisher batches uploads every 10/15/30 seconds across the same movement bands, or every 30 seconds below 15% battery. Network-constrained WorkManager jobs use matching initial delays for recovery after process stop; Android may defer that fallback, while the foreground loop owns the live cadence. Policy boundaries and virtual-time publisher cadence rescheduling have unit coverage. The tracker includes a localized battery-reliability guide linking to Android battery-optimization and app-info settings; OEM-specific controls vary, and the app does not request direct exemption. A 768 MB Android 17 AVD boot attempt stalled with system-server ANRs. A 1.5 GB profile (guest `MemTotal` 1,495,932 kB) booted; route comparison and tracker start/stop worked after an initial System UI ANR recovered with Wait. The emulator lacks host KVM and this does not replace a physical low-end-device review.
- Android route plotting currently calls the public OSRM `/driving` endpoint for all sports. The owner chose to keep the existing endpoint for now; route selection warns users to verify suitability for their activity. The route module compiles with the warning, and an Android 17 AVD walkthrough visually confirmed it on the route-candidate panel. The elevation heading is localized. A Compose UI assertion still cannot run because Espresso fails before the assertion on Android 17 with `NoSuchMethodException: android.hardware.input.InputManager.getInstance`. Do not represent the current routes as walking, cycling, or hiking-specific.
- Mobile Lighthouse 12.8.2 on the production Next.js app with a mocked Supabase API scored the home page 96 performance, 100 accessibility, 100 best practices, and 100 SEO (1.5 s LCP). A representative viewer scored 94 performance, 100 accessibility, 96 best practices, and 50 SEO (2.5 s LCP); the SEO score is expected because shared viewer links intentionally send `noindex, nofollow`. The mock has no Realtime WebSocket server, so the viewer audit reports a 404 handshake and exercises polling fallback instead.
- Supabase CLI and Deno are not installed in the current environment, and Docker socket access is denied. Migrations, Edge Functions, RLS, Realtime policies, Storage cleanup, cron, idempotency, malformed-input, and viewer-load probes have not run against a local or remote Supabase instance.
- Mocked Playwright coverage passes for viewer states and selected reconnect/chat/gallery flows. Real backend behavior, physical low-end-device review, field/battery duration tests, and OEM background-service checks remain unverified.
- No production Supabase project or web domain is linked to this repository.
- Production map provider, legal/privacy review, hosting, alerting, backup recovery, Play Console location foreground service declarations, and the abuse response owner remain launch tasks.

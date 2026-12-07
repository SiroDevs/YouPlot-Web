# YouPlot-Web

Next.js App Router project for the YouPlot Live Beacon viewer. The code follows the layered src organization used by MwalimuLabs: app routes, application services and DTOs, domain, infrastructure, hooks, components, server, and shared libraries.

## Local setup

1. Copy .env.example to .env.local and set the Supabase URL and publishable key, AUTH_JWT_SECRET (the Supabase JWT secret), and the Gmail sender (GMAIL_USER, GMAIL_APP_PASSWORD).
2. Set NEXT_PUBLIC_MAP_STYLE_URL to a style URL from your chosen tile provider. The provider must allow this app's domains and supply its own tile credentials and attribution requirements. Add any other style, tile, or glyph origins to NEXT_PUBLIC_MAP_ALLOWED_ORIGINS as comma-separated origins so the viewer Content Security Policy can allow them.
3. Install dependencies with npm install.
4. Start Next.js with npm run dev.

Set NEXT_PUBLIC_ABUSE_CONTACT to the public support address that should receive safety and abuse reports. Keep SUPABASE_SERVICE_ROLE_KEY in the server runtime only.

Supabase migrations and Edge Functions live in supabase/. Start a local Supabase stack with the Supabase CLI after installing a Docker-compatible runtime. No remote Supabase project is linked by this repository yet. Before deploying, enable anonymous sign-ins, turn off the Supabase Email and Google providers (accounts use emailed codes handled by this app), and disable public Realtime channel access in the project settings.

The viewer is capability-link based. Beacon pages stay noindex, use no-referrer, and load no third-party analytics. They include a generic Open Graph route graphic without live location. Never put a Supabase service-role key in a NEXT_PUBLIC_ variable or browser code. Map tiles load from the configured provider, so choose a provider whose privacy, usage, and attribution terms fit your deployment.

See OPERATIONS.md for the deployment, security review, report handling, monitoring, and launch checklist.

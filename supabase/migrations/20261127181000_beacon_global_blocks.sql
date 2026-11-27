create table public.beacon_global_blocked_viewers (
  viewer_id uuid primary key references auth.users(id) on delete cascade,
  reason text check (char_length(reason) <= 500),
  source_report_id uuid references public.beacon_chat_reports(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.beacon_global_blocked_viewers enable row level security;
revoke all on table public.beacon_global_blocked_viewers from anon, authenticated;
grant all on table public.beacon_global_blocked_viewers to service_role;

-- History lists sort by completed_at / started_at (supabase/functions/api/routes.ts). Tiny tables; applied to production 2026-12-22 with the owner's approval.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
create index if not exists task_completions_recent on public.task_completions (user_id, completed_at desc);
create index if not exists focus_sessions_recent on public.focus_sessions (user_id, started_at desc);

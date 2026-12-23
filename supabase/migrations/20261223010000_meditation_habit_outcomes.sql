-- Additive and safe to run again. The foreign key briefly locks public.users: give up rather than block the app.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Keep outcomes even if the user deletes a log or a focus row. Only account deletion cascades.
create table if not exists public.meditation_habit_outcomes (
  user_id uuid not null references public.users(id) on delete cascade,
  session_id uuid not null,
  habit_id uuid not null,
  log_date date not null,
  result text not null check (result in ('applied','skipped','review')),
  log_created_at timestamptz,
  credited_count integer,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (user_id, session_id)
);
alter table public.meditation_habit_outcomes enable row level security;
revoke all on public.meditation_habit_outcomes from public, anon, authenticated;
create index if not exists meditation_habit_day on public.meditation_habit_outcomes (user_id, habit_id, log_date)
  where result = 'applied';

create or replace function public.settle_meditation_habit(
  p_session uuid, p_habit uuid, p_date date, p_hour integer, p_zone text,
  p_observed integer, p_created timestamptz, p_eligible boolean
) returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  f public.focus_sessions;
  h public.habits;
  l public.habit_logs;
  prior public.meditation_habit_outcomes;
  outcome text := 'review';
  local_start timestamp;
  goal integer;
begin
  if uid is null or p_session::text !~ '^4d4544..-....-8...-[89ab]' then return 'review'; end if;
  -- Serialize duplicate deliveries even if the retry presents different observations.
  select * into f from public.focus_sessions where user_id = uid and id = p_session for update;
  if not found or f.habit_id is distinct from p_habit or p_habit is null or f.status <> 'completed'
    or f.ended_at - f.started_at not between interval '1 minute' and make_interval(secs => f.planned_seconds)
    or f.planned_seconds > 10800 then return 'review'; end if;
  select * into prior from public.meditation_habit_outcomes where user_id = uid and session_id = p_session;
  if found then
    return case when prior.habit_id = p_habit and prior.log_date = p_date then prior.result else 'review' end;
  end if;

  -- Lock even an absent day without blocking normal manual log edits on other days.
  perform pg_advisory_xact_lock(hashtext(uid::text), hashtext(p_habit::text || '/' || p_date::text));
  select * into h from public.habits where user_id = uid and id = p_habit for share;
  if not found or h.timezone is distinct from p_zone or p_hour is null or p_hour not between 0 and 5
    or p_observed is null or p_observed not between 0 and 99 or (p_observed = 0) <> (p_created is null)
    then return 'review'; end if;
  local_start := f.started_at at time zone h.timezone;
  if p_date is distinct from (local_start - make_interval(hours => p_hour))::date then return 'review'; end if;
  goal := case when h.cadence = 'weekly' then 1 else h.target_count end;
  select * into l from public.habit_logs
    where user_id = uid and habit_id = p_habit and log_date = p_date for update;

  if p_eligible is not true or h.archived_at is not null or h.start_date > p_date
    or l.status <> 'completed' or l.count >= goal or p_observed >= goal then
    outcome := 'skipped';
  elsif l.habit_id is null then
    -- An observed row disappeared, or an earlier offline credit was cleared after this start.
    if p_observed = 0 and not exists (
      select 1 from public.meditation_habit_outcomes where user_id = uid and habit_id = p_habit
        and log_date = p_date and result = 'applied' and recorded_at >= f.started_at
    ) then
      insert into public.habit_logs(user_id,habit_id,log_date,status,count)
        values (uid,p_habit,p_date,'completed',1) on conflict do nothing returning * into l;
      if found then outcome := 'applied'; end if;
    end if;
  elsif (p_created is null or p_created = l.created_at) and l.count >= p_observed then
    -- Accept stale evidence only when distinct meditation credits explain the entire gap.
    if l.count = p_observed or l.count - p_observed = (
      select count(distinct credited_count) from public.meditation_habit_outcomes
        where user_id = uid and habit_id = p_habit and log_date = p_date and result = 'applied'
          and log_created_at = l.created_at and credited_count between p_observed + 1 and l.count
    ) then
      update public.habit_logs set count = count + 1
        where user_id = uid and habit_id = p_habit and log_date = p_date returning * into l;
      outcome := 'applied';
    end if;
  end if;
  insert into public.meditation_habit_outcomes(user_id,session_id,habit_id,log_date,result,log_created_at,credited_count)
    values (uid,p_session,p_habit,p_date,outcome,l.created_at,l.count);
  return outcome;
end;
$$;
revoke all on function public.settle_meditation_habit(uuid,uuid,date,integer,text,integer,timestamptz,boolean)
  from public, anon, authenticated;
grant execute on function public.settle_meditation_habit(uuid,uuid,date,integer,text,integer,timestamptz,boolean)
  to authenticated;

-- Rollback after stopping settlement and preserving outcomes for any pending retries:
-- drop function public.settle_meditation_habit(uuid,uuid,date,integer,text,integer,timestamptz,boolean);
-- drop table public.meditation_habit_outcomes;

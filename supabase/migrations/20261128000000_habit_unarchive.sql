-- Restoring an archived habit sends archived_at = null; only changing the date of an archived habit is refused.
create or replace function public.protect_habit_schedule() returns trigger language plpgsql set search_path = '' as $$
begin
  if row(new.cadence, new.target_count, new.timezone, new.start_date)
    is distinct from row(old.cadence, old.target_count, old.timezone, old.start_date)
    or (old.archived_at is not null and new.archived_at is not null and new.archived_at <> old.archived_at) then
    raise exception 'Habit schedule or archive date is immutable' using errcode = '23514';
  end if;
  if old.archived_at is null and new.archived_at is not null then
    new.archived_at := statement_timestamp();
  end if;
  return new;
end;
$$;
revoke all on function public.protect_habit_schedule() from public, anon, authenticated;

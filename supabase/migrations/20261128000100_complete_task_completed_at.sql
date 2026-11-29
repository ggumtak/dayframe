-- An offline completion can carry the time it happened. It is kept between 30 days ago and now; without it the
-- statement time is used as before. The old four-argument function is renamed out of the way (not overloaded, and
-- not dropped) so PostgREST's named-argument calls stay unambiguous; callers that omit p_completed_at are unaffected.
alter function public.complete_task(uuid, uuid, timestamptz, timestamptz) rename to complete_task_v1_retired;
revoke all on function public.complete_task_v1_retired(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;

create function public.complete_task(
  p_task uuid, p_request uuid, p_revision timestamptz, p_next_due timestamptz default null,
  p_completed_at timestamptz default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  task_row public.tasks;
  previous public.task_completions;
  done_at timestamptz := least(statement_timestamp(),
    greatest(coalesce(p_completed_at, statement_timestamp()), statement_timestamp() - interval '30 days'));
  outcome jsonb;
begin
  if caller is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text || ':' || p_request::text, 0));
  select * into previous from public.task_completions where user_id = caller and request_id = p_request;
  if found then
    if previous.task_id <> p_task then
      raise exception 'Request ID already used' using errcode = '23505';
    end if;
    return previous.result;
  end if;
  select * into task_row from public.tasks where id = p_task and user_id = caller for update;
  if not found then raise exception 'Task is unavailable' using errcode = 'PT404'; end if;
  if task_row.updated_at is distinct from p_revision or task_row.completed_at is not null then
    raise exception 'Task revision changed or the task is already completed' using errcode = 'PT409';
  end if;

  if (task_row.recurrence_rule is null) <> (p_next_due is null)
    or (task_row.recurrence_mode = 'completion' and p_next_due <= done_at - interval '30 seconds')
    or (task_row.recurrence_mode <> 'completion' and p_next_due <= greatest(task_row.due_at, done_at - interval '30 seconds'))
  then
    raise exception 'Invalid next occurrence' using errcode = '23514';
  end if;

  update public.tasks
  set due_at = coalesce(p_next_due, due_at),
      recurrence_anchor_at = case
        when p_next_due is not null and task_row.recurrence_mode = 'completion' then p_next_due
        else recurrence_anchor_at
      end,
      completed_at = case when p_next_due is null then done_at end,
      occurrence_at = null
  where id = p_task and user_id = caller
  returning jsonb_build_object('task', to_jsonb(tasks), 'completed_at', done_at,
    'occurrence_due_at', task_row.due_at) into outcome;
  insert into public.task_completions (user_id, request_id, task_id, due_at, completed_at, result)
  values (caller, p_request, p_task, task_row.due_at, done_at, outcome);
  return outcome;
end;
$$;
revoke all on function public.complete_task(uuid, uuid, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.complete_task(uuid, uuid, timestamptz, timestamptz, timestamptz) to authenticated;

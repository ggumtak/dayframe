set local lock_timeout = '2s';
-- Independent single-step snapshots, mirrored by account sync like workout recovery.
-- Keep the original REST operations intact for phones and older edge bundles.
create or replace function public.dayframe_mcp_change(
  operation text, expected bigint default null, habit uuid default null, day date default null
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  slot text;
  rev bigint;
  snapshot jsonb;
  affected integer;
begin
  if owner_id is null or operation is null or operation not in ('overdue','clear','undo_overdue','undo_clear') then
    raise exception 'Invalid operation' using errcode = '22023';
  end if;
  slot := case when operation in ('overdue','undo_overdue') then 'dayframe-overdue-previous-v1'
               else 'dayframe-cleared-previous-v1' end;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  select revision, payload into rev, snapshot from public.dayframe_account_records
    where user_id = owner_id and record_key = slot for update;

  if operation = 'overdue' then
    -- Same selection and wall time as reschedule_overdue. Save the trigger's
    -- post-write timestamp, so even a later edit to one task blocks the whole undo.
    with prior as materialized (
      select id, due_at from public.tasks where user_id = owner_id and completed_at is null
        and due_at < date_trunc('day', statement_timestamp(), timezone)
      order by id for update
    ), moved as (
      update public.tasks t set due_at = (
        (statement_timestamp() at time zone t.timezone)::date +
        case when t.all_day then time '00:00'
          else coalesce(t.recurrence_local_time, (t.due_at at time zone t.timezone)::time) end
      ) at time zone t.timezone
      from prior p where t.user_id = owner_id and t.id = p.id
      returning t.id, p.due_at as original, t.updated_at as stamp
    ), numbered as (
      select moved as item, row_number() over () as n from moved
    ) select count(*), jsonb_build_object('version',1,'tasks',jsonb_agg(item) filter (where n <= 4000))
        into affected, snapshot from numbered;
    if affected = 0 then return 0; end if;
    -- Preserve the shipped move even for exceptional batches too big for old phone sync.
    if affected > 4000 or length(snapshot::text) > 400000 then
      snapshot := null;
      affected := -affected;
    end if;
  elsif operation = 'clear' then
    delete from public.habit_logs l using public.habits h
      where l.user_id = owner_id and l.habit_id = habit and l.log_date = day
        and h.user_id = owner_id and h.id = l.habit_id
      returning jsonb_build_object('version',1,'habit_id',l.habit_id,'name',h.name,'born',h.created_at,
        'log_date',l.log_date,'status',l.status,'count',l.count,'created_at',l.created_at) into snapshot;
    if not found then return 0; end if;
    affected := 1;
  else
    if rev is null or expected is distinct from rev or snapshot->'version' is distinct from '1'::jsonb then
      raise sqlstate 'PT409' using message = 'Refresh before restoring';
    end if;
    if operation = 'undo_overdue' then
      update public.tasks t set due_at = x.original
        from jsonb_to_recordset(snapshot->'tasks') as x(id uuid, original timestamptz, stamp timestamptz)
        where t.user_id = owner_id and t.id = x.id and t.updated_at = x.stamp
          and t.completed_at is null and x.original is not null;
      get diagnostics affected = row_count;
      if affected = 0 or affected <> jsonb_array_length(snapshot->'tasks') then
        raise sqlstate 'PT409' using message = 'Task changed';
      end if;
    else
      insert into public.habit_logs (user_id,habit_id,log_date,status,count,created_at)
        select owner_id,h.id,(snapshot->>'log_date')::date,snapshot->>'status',
          (snapshot->>'count')::integer,(snapshot->>'created_at')::timestamptz
        from public.habits h where h.user_id = owner_id and h.id = (snapshot->>'habit_id')::uuid
          and h.created_at = (snapshot->>'born')::timestamptz
        on conflict do nothing;
      if not found then raise sqlstate 'PT409' using message = 'Habit or log changed'; end if;
      affected := 1;
    end if;
    snapshot := null;
  end if;
  -- Keep the revision after consumption to prevent an old preview from matching again.
  if rev is null then
    insert into public.dayframe_account_records (user_id, record_key, revision, payload)
      values (owner_id, slot, 1, snapshot) on conflict do nothing;
  else
    update public.dayframe_account_records set revision = rev + 1, payload = snapshot
      where user_id = owner_id and record_key = slot and revision = rev;
  end if;
  if not found then raise sqlstate 'PT409' using message = 'Recovery record changed'; end if;
  return affected;
end;
$$;
revoke all on function public.dayframe_mcp_change(text,bigint,uuid,date) from public, anon, service_role;
grant execute on function public.dayframe_mcp_change(text,bigint,uuid,date) to authenticated;

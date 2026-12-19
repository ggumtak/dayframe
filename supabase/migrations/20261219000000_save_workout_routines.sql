-- Workout v1 accepts no metadata on the page. Keep one previous page under
-- a separate owner-only key, outside the app's routine and monthly keys.
create function public.dayframe_save_workout_routines(expected bigint, page jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  routines constant text := 'dayframe-workout-v1';
  backup constant text := 'dayframe-workout-previous-v1';
  current_revision bigint;
  previous_page jsonb;
  backup_revision bigint;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  -- The exchange compares each key independently. Hold its account lock
  -- across both checks so a losing writer cannot rotate the backup alone.
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  select revision, payload into current_revision, previous_page
    from public.dayframe_account_records where user_id = owner_id and record_key = routines;
  if expected is distinct from coalesce(current_revision, 0) then
    raise sqlstate 'PT409' using message = 'Workout routines changed';
  end if;
  select revision into backup_revision from public.dayframe_account_records
    where user_id = owner_id and record_key = backup;
  perform public.dayframe_exchange_records('{}', jsonb_build_array(
    jsonb_build_object('key', routines, 'revision', expected, 'value', page),
    jsonb_build_object('key', backup, 'revision', coalesce(backup_revision, 0),
      'value', jsonb_build_object('version', 1, 'revision', expected,
        'previous', coalesce(previous_page, '{"version":1,"rows":[]}'::jsonb)))
  ));
  -- The exchange result is paginated and may omit both keys.
  return expected + 1;
end;
$$;
revoke all on function public.dayframe_save_workout_routines(bigint,jsonb) from public, anon;
grant execute on function public.dayframe_save_workout_routines(bigint,jsonb) to authenticated;

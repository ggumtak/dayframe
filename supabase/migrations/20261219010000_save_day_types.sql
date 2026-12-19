set local lock_timeout = '2s';
-- A normal exchange can accept some keys and reject others. Serialize with
-- that exchange, then fail the whole transaction on any lost comparison.
create or replace function public.dayframe_save_day_types(updates jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  keys constant text[] := array['dayframe-day-type-v1','dayframe-habit-meta-v1','dayframe-day-previous-v1'];
  item jsonb;
  expected bigint;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if jsonb_typeof(updates) is distinct from 'array' or jsonb_array_length(updates) is distinct from 3 then raise exception 'Invalid day batch'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  for i in 1..3 loop
    item := updates -> (i - 1);
    expected := (item->>'revision')::bigint;
    if item->>'key' is distinct from keys[i] or jsonb_typeof(item->'value') is distinct from 'object'
       or expected is null or expected < 0 then raise exception 'Invalid day change'; end if;
    if expected = 0 then
      insert into public.dayframe_account_records values (owner_id,keys[i],1,item->'value')
        on conflict do nothing;
    else
      update public.dayframe_account_records set revision = expected + 1, payload = item->'value'
        where user_id = owner_id and record_key = keys[i] and revision = expected;
    end if;
    if not found then raise sqlstate 'PT409' using message = 'Day assignments changed'; end if;
  end loop;
  return true;
end;
$$;
revoke all on function public.dayframe_save_day_types(jsonb) from public, anon, service_role;
grant execute on function public.dayframe_save_day_types(jsonb) to authenticated;

-- A paged exchange may omit a successful save, or return another writer's
-- identical value. Return the revision only for the writer who actually won.
create or replace function public.dayframe_save_weekly_memo(record_name text, expected bigint, memo jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if record_name is null or record_name !~ '^dayframe-mistake-weekly-memos-v1/[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or extract(isodow from right(record_name, 10)::date) <> 6 or expected is null or expected < 0
    or jsonb_typeof(memo->'content') is distinct from 'string' or length(btrim(memo->>'content')) not between 1 and 4000 then
    raise exception 'Invalid memo';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  if expected = 0 then
    insert into public.dayframe_account_records (user_id, record_key, revision, payload)
    values (owner_id, record_name, 1, memo) on conflict do nothing;
  else
    update public.dayframe_account_records set revision = expected + 1, payload = memo
      where user_id = owner_id and record_key = record_name and revision = expected;
  end if;
  if not found then raise sqlstate 'PT409' using message = 'Memo changed'; end if;
  return expected + 1;
end;
$$;
revoke all on function public.dayframe_save_weekly_memo(text,bigint,jsonb) from public, anon, service_role;
grant execute on function public.dayframe_save_weekly_memo(text,bigint,jsonb) to authenticated;

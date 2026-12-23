-- 집중/체크만. Additive only: two functions, one view, one partial index. No table, column or row changes, and the
-- deployed API and apps do not touch any of it. Deploy order: this, then the api function, then the app.
-- Rollback, once no deployed api or app needs it (tasks, tags and links stay as they are):
--   drop function public.create_tasks_with_kind(jsonb);
--   drop view public.tasks_with_kind;
--   drop index public.tags_check_only_owner;
--   drop function public.is_check_only_tag(text);
-- The view lists the columns `tasks` has now. A later migration that adds a column must recreate it.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Match JS trim (ECMAScript WhiteSpace + LineTerminator), NFC and ASCII case.
-- NFC also maps the Kelvin sign to K. Leave existing spellings and links intact.
create or replace function public.is_check_only_tag(value text)
returns boolean language sql immutable strict parallel safe security invoker set search_path = '' as $$
  select lower(pg_catalog.normalize(btrim(value,
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'),
    'NFC') collate "C") = '__df_checkonly'
$$;
revoke all on function public.is_check_only_tag(text) from public, anon, authenticated;
-- Every role that writes tags evaluates the index predicate below.
grant execute on function public.is_check_only_tag(text) to authenticated, service_role;

-- Nonunique so an account with several legacy variants remains readable.
create index if not exists tags_check_only_owner on public.tags(user_id,id)
  where public.is_check_only_tag(name);

-- Compute the marker IDs once. Keep the membership probe correlated to the page's
-- task IDs instead of hashing the account's full task_tags history for each page.
create or replace view public.tasks_with_kind with (security_invoker = true) as
select t.*, case when exists (
  select from public.task_tags l
  where (l.user_id,l.task_id) = (t.user_id,t.id)
    and l.tag_id = any(array(select g.id from public.tags g
      where g.user_id = auth.uid() and public.is_check_only_tag(g.name)))
  offset 0
) then 'check' else 'focus' end as kind
from public.tasks t;
revoke all on public.tasks_with_kind from public, anon, authenticated;
grant select on public.tasks_with_kind to authenticated;

-- Single creates and parent-first backup batches share this insert-only transaction.
-- A duplicate task raises 23505 before any link can be added. RLS and task triggers
-- apply as for a normal INSERT. Never accept the owner from the payload.
create or replace function public.create_tasks_with_kind(p_tasks jsonb)
returns setof public.tasks language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  src public.tasks;
  saved public.tasks;
  reserved uuid;
begin
  if jsonb_array_length(p_tasks) not between 1 and 50 then
    raise exception 'Invalid batch' using errcode = '23514';
  end if;
  for item in select value from jsonb_array_elements(p_tasks) loop
    if (item->>'kind' in ('focus','check')) is not true then
      raise exception 'Invalid kind' using errcode = '23514';
    end if;
    src := jsonb_populate_record(null::public.tasks, item);
    insert into public.tasks (id, project_id, section_id, parent_task_id, title, notes, priority,
      position, due_at, all_day, timezone, recurrence_rule, recurrence_mode, recurrence_local_time,
      duration_minutes, completed_at, created_at)
    values (coalesce(src.id,gen_random_uuid()), src.project_id, src.section_id, src.parent_task_id,
      src.title, src.notes, coalesce(src.priority,4), coalesce(src.position,0), src.due_at,
      coalesce(src.all_day,false), coalesce(src.timezone,'UTC'), src.recurrence_rule,
      coalesce(src.recurrence_mode,'schedule'), src.recurrence_local_time, src.duration_minutes,
      src.completed_at, coalesce(src.created_at,now()))
    returning * into saved;
    if item->>'kind' = 'check' then
      if reserved is null then
        select id into reserved from public.tags
          where user_id = auth.uid() and public.is_check_only_tag(name)
          order by id limit 1 for share;
        if reserved is null then
          insert into public.tags(name) values ('__df_checkonly')
            on conflict (user_id,lower(name)) do nothing returning id into reserved;
          if reserved is null then
            select id into strict reserved from public.tags
              where user_id = auth.uid() and public.is_check_only_tag(name)
              order by id limit 1 for share;
          end if;
        end if;
      end if;
      insert into public.task_tags(task_id,tag_id) values (saved.id,reserved);
    end if;
    return next saved;
  end loop;
end;
$$;
revoke all on function public.create_tasks_with_kind(jsonb) from public, anon, authenticated;
grant execute on function public.create_tasks_with_kind(jsonb) to authenticated;

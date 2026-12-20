-- Opt-in read. The kind and the task always come from the same MVCC snapshot.
create or replace view public.tasks_with_kind with (security_invoker = true) as
select t.*, case when exists (
  select from public.task_tags l join public.tags g on (g.user_id,g.id) = (l.user_id,l.tag_id)
  where (l.user_id,l.task_id) = (t.user_id,t.id)
    and lower(btrim(g.name)) = '__df_checkonly'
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
        insert into public.tags(name) values ('__df_checkonly')
          on conflict (user_id,lower(name)) do nothing returning id into reserved;
        if reserved is null then
          select id into strict reserved from public.tags
            where user_id = auth.uid() and lower(name) = '__df_checkonly' for key share;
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

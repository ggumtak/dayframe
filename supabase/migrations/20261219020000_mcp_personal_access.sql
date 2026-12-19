-- Constant default is metadata-only on supported PostgreSQL. Fail fast behind a busy table.
set local lock_timeout = '2s';
-- Earlier connection URLs must not silently acquire access to personal writing.
alter table public.mcp_connections add column if not exists personal_records boolean not null default false;
grant select (personal_records), update (personal_records) on public.mcp_connections to authenticated;

create or replace function public.dayframe_personal_access(connection_id uuid, enabled boolean default null)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare result boolean;
begin
  if enabled is null then
    select personal_records into strict result from public.mcp_connections
      where user_id = auth.uid() and id = connection_id;
  else
    update public.mcp_connections set personal_records = enabled
      where user_id = auth.uid() and id = connection_id returning personal_records into strict result;
  end if;
  return result;
end;
$$;
revoke all on function public.dayframe_personal_access(uuid,boolean) from public, anon, service_role;
grant execute on function public.dayframe_personal_access(uuid,boolean) to authenticated;

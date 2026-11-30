-- Private account records. Separate rows for diary days keep routine writes small.
create table public.dayframe_account_records (
  user_id uuid not null references auth.users(id) on delete cascade,
  record_key text not null check (length(record_key) between 1 and 128),
  revision bigint not null check (revision > 0),
  payload jsonb,
  primary key (user_id, record_key)
);
alter table public.dayframe_account_records enable row level security;
revoke all on public.dayframe_account_records from public, anon, authenticated;
grant select, insert, update on public.dayframe_account_records to authenticated;
create policy own_account_records on public.dayframe_account_records for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- A stale expected revision is a pull, never an overwrite. The app writes through this exchange.
-- SQL NULL is a versioned tombstone. Keeping it stops older replicas resurrecting deleted days.
create function public.dayframe_exchange_records(known jsonb, changes jsonb)
returns table (record_key text, revision bigint, payload jsonb)
language plpgsql security invoker set search_path = '' as $$
declare owner_id uuid := auth.uid(); item jsonb; k text; expected bigint;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if jsonb_typeof(known) is distinct from 'object' or jsonb_typeof(changes) is distinct from 'array' or jsonb_array_length(changes) > 24 then
    raise exception 'Invalid record batch';
  end if;
  if jsonb_array_length(changes) > 0 then
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  end if;
  for item in select value from jsonb_array_elements(changes) loop
    k := item->>'key'; expected := (item->>'revision')::bigint;
    if not item ? 'value' or k is null or k !~ '^dayframe-[a-z0-9-]+(/[0-9]{4}-[0-9]{2}-[0-9]{2})?$' or expected is null or expected < 0 then
      raise exception 'Invalid record';
    end if;
    if expected = 0 then
      insert into public.dayframe_account_records values (owner_id,k,1,nullif(item->'value','null'::jsonb))
        on conflict on constraint dayframe_account_records_pkey do nothing;
    else
      update public.dayframe_account_records r set revision=r.revision+1, payload=nullif(item->'value','null'::jsonb)
        where r.user_id=owner_id and r.record_key=k and r.revision=expected;
    end if;
  end loop;
  return query select r.record_key,r.revision,r.payload from public.dayframe_account_records r
    where r.user_id=owner_id and r.revision <> coalesce((known->>r.record_key)::bigint,0)
    order by r.record_key limit 48;
end;
$$;
revoke all on function public.dayframe_exchange_records(jsonb,jsonb) from public, anon;
grant execute on function public.dayframe_exchange_records(jsonb,jsonb) to authenticated;

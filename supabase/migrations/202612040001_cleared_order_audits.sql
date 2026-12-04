begin;

create table public.cleared_order_audits (
  cafe_id text not null references public.cafes(id) on delete cascade,
  id text not null check (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (cafe_id, id)
);
alter table public.cleared_order_audits enable row level security;
create policy tenant_read on public.cleared_order_audits for select to authenticated using (public.is_cafe_member(cafe_id));
create policy tenant_insert on public.cleared_order_audits for insert to authenticated with check (public.is_cafe_member(cafe_id));
create policy tenant_update on public.cleared_order_audits for update to authenticated using (public.is_cafe_member(cafe_id)) with check (public.is_cafe_member(cafe_id));
create policy tenant_delete on public.cleared_order_audits for delete to authenticated using (public.is_cafe_member(cafe_id));
grant select,insert,update,delete on public.cleared_order_audits to authenticated;
alter publication supabase_realtime add table public.cleared_order_audits;
create trigger validate_record before insert or update on public.cleared_order_audits for each row execute function public.validate_record();

-- Pending is a valid bill state: unpaid bills must sync so they can be settled later.
create or replace function public.validate_record() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and (new.cafe_id<>old.cafe_id or new.id<>old.id) then raise exception 'Record identity cannot change'; end if;
  new.data := new.data || jsonb_build_object('id',new.id,'cafeId',new.cafe_id);
  new.updated_at := now();
  if tg_table_name='menu_items' then
    if coalesce(length(new.data->>'name'),0) not between 1 and 100 or
      jsonb_typeof(new.data->'price') is distinct from 'number' or (new.data->>'price')::numeric < 0 then
      raise exception 'Menu items require a name and nonnegative price';
    end if;
  elsif tg_table_name='bills' then
    if jsonb_typeof(new.data->'items') is distinct from 'array' or
      jsonb_typeof(new.data->'grandTotal') is distinct from 'number' or
      (new.data->>'grandTotal')::numeric < 0 or coalesce(length(new.data->>'billNumber'),0)=0 or
      coalesce(new.data->>'status','') not in ('paid','pending','void') then raise exception 'Invalid bill'; end if;
    if jsonb_array_length(new.data->'items')=0 then raise exception 'Bill must contain items'; end if;
    if not public.is_cafe_owner(new.cafe_id) then
      if tg_op='INSERT' and new.data->>'cashierId' is distinct from auth.uid()::text then raise exception 'Invalid cashier'; end if;
      if tg_op='UPDATE' and (old.data->>'cashierId' is distinct from new.data->>'cashierId' or
        (old.data->>'status'='void' and (new.data - array['syncedAt','isSynced']) is distinct from (old.data - array['syncedAt','isSynced']))) then raise exception 'Bill change requires owner'; end if;
    end if;
  elsif tg_table_name='ledger_entries' then
    if jsonb_typeof(new.data->'amount') is distinct from 'number' or (new.data->>'amount')::numeric <= 0 or
      coalesce(new.data->>'kind','') not in ('expenditure','withdrawal','cc_topup') or
      coalesce(new.data->>'paymentMode','') not in ('cash','upi','credit_card','personal') then raise exception 'Invalid ledger entry'; end if;
  end if;
  return new;
end $$;

create or replace function public.write_records(operations jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare op jsonb; t text; payload jsonb; changed integer; existing_data jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if jsonb_typeof(operations)<>'array' or jsonb_array_length(operations)>500 then raise exception 'Invalid batch'; end if;
  for op in select value from jsonb_array_elements(operations) loop
    t:=op->>'table'; payload:=op->'data';
    if t not in ('cafes','menu_items','bills','ledger_entries','cafe_settings','active_tables','cleared_order_audits','inventory_items','recipes','inventory_movements') then
      raise exception 'Invalid table';
    end if;
    if op->>'action'='delete' then
      execute format('delete from public.%I where id=$1 %s',t,case when t='cafes' then '' else 'and cafe_id=$2' end)
        using op->>'id',op->>'cafe_id';
    elsif op->>'action'='update' then
      execute format('update public.%I set data=data || $1 where id=$2 %s',t,case when t='cafes' then '' else 'and cafe_id=$3' end)
        using payload,op->>'id',op->>'cafe_id';
      get diagnostics changed=row_count;
      if changed=0 then raise exception 'Record not found or access denied'; end if;
    elsif op->>'action'='set' then
      execute format('select data from public.%I where id=$1 %s for update',t,
        case when t='cafes' then '' else 'and cafe_id=$2' end)
        into existing_data using op->>'id',op->>'cafe_id';
      if existing_data is not null then
        if coalesce((op->>'merge')::boolean,false) then payload:=existing_data || payload; end if;
        execute format('update public.%I set data=$1 where id=$2 %s',t,
          case when t='cafes' then '' else 'and cafe_id=$3' end)
          using payload,op->>'id',op->>'cafe_id';
        get diagnostics changed=row_count;
        if changed=0 then raise exception 'Update denied'; end if;
      elsif t='cafes' then
        execute 'insert into public.cafes as existing(id,data) values($1,$2)
          on conflict(id) do update set data=case when $3 then existing.data || excluded.data else excluded.data end'
          using op->>'id',payload,coalesce((op->>'merge')::boolean,false);
      else
        execute format('insert into public.%I as existing(cafe_id,id,data) values($1,$2,$3)
          on conflict(cafe_id,id) do update set data=case when $4 then existing.data || excluded.data else excluded.data end',t)
          using op->>'cafe_id',op->>'id',payload,coalesce((op->>'merge')::boolean,false);
      end if;
    else raise exception 'Invalid write action'; end if;
  end loop;
end $$;
revoke all on function public.write_records(jsonb) from public, anon;
grant execute on function public.write_records(jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

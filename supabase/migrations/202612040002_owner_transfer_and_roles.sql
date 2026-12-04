begin;

create or replace function public.validate_cafe() returns trigger
language plpgsql set search_path='' as $$
declare normalized_members jsonb;
begin
  if new.data ?| array['isAdmin','admin','role'] then raise exception 'Invalid cafe fields'; end if;
  if jsonb_typeof(new.data->'memberUids') is distinct from 'array' or
    not (new.data->'memberUids' ? (new.data->>'ownerId')) then
    raise exception 'Owner must remain a cafe member';
  end if;
  if jsonb_typeof(new.data->'members') is distinct from 'array' then
    new.data := jsonb_set(new.data,'{members}','[]'::jsonb,true);
  end if;

  if tg_op='UPDATE' then
    if new.id<>old.id then raise exception 'Cafe identity cannot be changed'; end if;
    if current_user='authenticated' and old.owner_id<>auth.uid() and
      new.data->>'ownerId' is distinct from old.data->>'ownerId' then
      raise exception 'Only the current owner can transfer ownership';
    end if;
    -- The join RPC runs as the database owner. Regular staff can only sync Sheets metadata.
    if current_user='authenticated' and old.owner_id<>auth.uid() and
      (new.data - array['googleSpreadsheetId','googleSpreadsheetUrl','googleSheetTitle','lastSheetSyncedAt','initialExpensesSeededAt','updatedAt'])
      is distinct from
      (old.data - array['googleSpreadsheetId','googleSpreadsheetUrl','googleSheetTitle','lastSheetSyncedAt','initialExpensesSeededAt','updatedAt']) then
      raise exception 'Only the owner can change cafe settings or membership';
    end if;
  end if;

  -- Keep legacy cashier rows usable while enforcing the three supported roles.
  -- The ownerId is the single authoritative owner; role edits cannot leave zero owners.
  select coalesce(jsonb_agg(
    case
      when entry->>'uid'=new.data->>'ownerId' then jsonb_set(entry,'{role}','"owner"'::jsonb,true)
      when entry->>'role'='owner' then jsonb_set(entry,'{role}','"manager"'::jsonb,true)
      when coalesce(entry->>'role','') not in ('manager','staff') then jsonb_set(entry,'{role}','"staff"'::jsonb,true)
      else entry
    end
  ),'[]'::jsonb) into normalized_members
  from jsonb_array_elements(new.data->'members') as members(entry);
  if not exists (
    select 1 from jsonb_array_elements(normalized_members) as members(entry)
    where entry->>'uid'=new.data->>'ownerId'
  ) then
    normalized_members := normalized_members || jsonb_build_array(jsonb_build_object(
      'uid',new.data->>'ownerId',
      'email',coalesce(new.data->>'ownerEmail',''),
      'name',coalesce(new.data->>'ownerEmail','Owner'),
      'role','owner',
      'joinedAt',coalesce(new.data->>'createdAt',now()::text)
    ));
  end if;
  new.data := jsonb_set(new.data,'{members}',normalized_members,true);

  if not exists (
    select 1 from jsonb_array_elements(new.data->'members') as members(entry)
    where entry->>'uid'=new.data->>'ownerId' and entry->>'role'='owner'
  ) then raise exception 'Cafe must have at least one owner in its member list'; end if;

  new.data := new.data || jsonb_build_object('id',new.id);
  new.updated_at := now();
  return new;
end $$;

-- Normalize existing cafes and repair legacy role data while ensuring every cafe
-- has an owner record before the application starts enforcing ownership changes.
update public.cafes set data=data;

notify pgrst,'reload schema';
commit;

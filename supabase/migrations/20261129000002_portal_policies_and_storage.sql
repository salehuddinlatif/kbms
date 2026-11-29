-- Extra read policies needed by the portals + private evidence storage.

-- B / C: see own stock location (needed by stock views). Other orgs' locations stay hidden.
create policy locations_own on locations for select to authenticated using (org_id = my_org());

-- C: see allocations against own invoices (so balances show correctly)
create policy alloc_retailer on payment_allocations for select to authenticated
  using (has_any_role('retailer_user') and invoice_id in (select id from invoices where retailer_id = my_org()));

-- B: see own voucher lines and own invoice lines (payment advice, payments page)
create policy voucher_lines_supplier on voucher_lines for select to authenticated
  using (has_any_role('supplier_user') and voucher_id in
         (select id from payment_vouchers where supplier_id = my_org() and status in ('approved','paid')));
create policy sup_inv_lines_supplier on supplier_invoice_lines for select to authenticated
  using (has_any_role('supplier_user') and supplier_invoice_id in (select id from supplier_invoices where supplier_id = my_org()));

-- Only the owner may create or change owner/admin accounts
create or replace function profiles_privilege_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;            -- service role / SQL console
  if new.role in ('owner','admin') and not has_any_role('owner') then
    raise exception 'KBMS: only the owner can create or change owner/admin accounts';
  end if;
  if tg_op = 'UPDATE' and old.role in ('owner','admin') and not has_any_role('owner') then
    raise exception 'KBMS: only the owner can change owner/admin accounts';
  end if;
  if tg_op = 'UPDATE' and new.id = auth.uid() and (new.role <> old.role or not new.is_active) then
    raise exception 'KBMS: you cannot change your own role or deactivate yourself';
  end if;
  return new;
end $$;
create trigger profiles_privilege_guard before insert or update on profiles
  for each row execute function profiles_privilege_guard();

-- Private bucket for receipt photos, payment proofs and bank slips.
-- Files live under "<org_id>/..." ; each org uploads to its own folder, brand staff can read all.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('evidence', 'evidence', false, 8388608)
    on conflict (id) do nothing;

    execute $p$create policy evidence_upload_own_org on storage.objects for insert to authenticated
      with check (bucket_id = 'evidence' and (storage.foldername(name))[1] = public.my_org()::text)$p$;
    execute $p$create policy evidence_read on storage.objects for select to authenticated
      using (bucket_id = 'evidence' and ((storage.foldername(name))[1] = public.my_org()::text or public.is_a_staff()))$p$;
  end if;
end $$;

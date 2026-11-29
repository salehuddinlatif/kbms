-- Security hardening after Supabase advisor review.

-- Internal / trigger functions: never callable over the API
revoke execute on function
  apply_stock_movement(), audit_trigger(), org_create_location(), so_lines_guard(), sales_orders_guard(),
  profiles_privilege_guard(), profiles_role_guard(), block_mutation(), touch_updated_at(),
  emit_event(text, text, text, uuid, jsonb, text[]),
  register_document(text, text, text, uuid, uuid, uuid[]),
  next_doc_no(text), current_supplier_cost(uuid, uuid, date), current_retailer_price(uuid, uuid, date),
  system_location(text), require_role(app_role[])
  from authenticated, anon, public;

-- Exposure: staff, or a retailer asking about itself
create or replace function retailer_exposure(p_retailer uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when not (is_a_staff() or p_retailer = my_org()) then null else
    coalesce((select sum(outstanding) from v_invoice_balance where retailer_id = p_retailer),0)
  + coalesce((select sum((sl.qty - sl.qty_received_ok - sl.qty_damaged - sl.qty_missing) * sl.unit_price)
                from so_lines sl join sales_orders so on so.id = sl.so_id
               where so.retailer_id = p_retailer and so.order_type = 'outright'
                 and so.status in ('approved','partially_shipped','shipped','partially_received')),0)
  + coalesce((select sum(b.qty * current_retailer_price(p_retailer, b.sku_id))
                from stock_balances b join locations l on l.id = b.location_id
               where l.org_id = p_retailer and b.owner = 'brand' and b.stock_status = 'available'),0)
  end
$$;

-- Fixed search_path on remaining functions
alter function profiles_role_guard() set search_path = public;
alter function setting_num(text, numeric) set search_path = public;
alter function block_mutation() set search_path = public;
alter function touch_updated_at() set search_path = public;

-- doc_sequences is written only by next_doc_no(); explicit deny-all policy for clarity
create policy no_client_access on doc_sequences for select to authenticated using (false);

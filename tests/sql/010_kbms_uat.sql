-- KBMS v0.2 local UAT — A (brand owner) / B (supplier) / C (retailer) model
-- Run on a scratch database after 000_supabase_stub.sql + 001_kbms_phase1_schema.sql
\set ON_ERROR_STOP 1
create schema t;
grant usage on schema t to authenticated, anon;
create function t.expect_fail(p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_like || '%' then raise exception 'Expected error like "%", got: %', p_like, sqlerrm; end if;
    raise notice 'PASS (blocked): %', sqlerrm; return;
  end;
  raise exception 'Expected failure but succeeded: %', p_sql;
end $$;
create function t.check(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin if not coalesce(p_ok,false) then raise exception 'FAIL: %', p_msg; end if; raise notice 'PASS: %', p_msg; end $$;
create function t.as_user(p_uid text) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_uid, false) $$;
grant execute on all functions in schema t to authenticated, anon;

-- ---------------- seed (superuser) ----------------
insert into price_lists(id, code, name) values ('90000000-0000-0000-0000-000000000001','STD','Standard retailer');
insert into organizations(id, org_type, code, name) values
 ('a0000000-0000-0000-0000-000000000001','brand_owner','A','Brand A Sdn Bhd');
insert into organizations(id, org_type, code, name, address) values
 ('b0000000-0000-0000-0000-000000000001','supplier','B1','Kilang Satu','Kilang 1, Johor'),
 ('b0000000-0000-0000-0000-000000000002','supplier','B2','Kilang Dua','Kilang 2, Perak');
insert into organizations(id, org_type, code, name, phone, address, price_list_id, allowed_models, credit_limit, payment_terms_days) values
 ('c0000000-0000-0000-0000-000000000001','retailer','C1','Kedai Satu','0111','No 1, Jalan Satu, KL','90000000-0000-0000-0000-000000000001','{outright}',500,30),
 ('c0000000-0000-0000-0000-000000000002','retailer','C2','Kedai Dua','0222','No 2, Jalan Dua, Melaka','90000000-0000-0000-0000-000000000001','{outright,consignment}',null,14);
insert into auth.users select ('00000000-0000-0000-0000-0000000000' || x)::uuid from unnest(array['01','02','03','04','11','12','21','22']) x;
insert into profiles(id, org_id, full_name, role) values
 ('00000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','owner'),
 ('00000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Ops A','sales_ops'),
 ('00000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','Finance A','finance'),
 ('00000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001','Finance A2','finance'),
 ('00000000-0000-0000-0000-000000000011','b0000000-0000-0000-0000-000000000001','User B1','supplier_user'),
 ('00000000-0000-0000-0000-000000000012','b0000000-0000-0000-0000-000000000002','User B2','supplier_user'),
 ('00000000-0000-0000-0000-000000000021','c0000000-0000-0000-0000-000000000001','User C1','retailer_user'),
 ('00000000-0000-0000-0000-000000000022','c0000000-0000-0000-0000-000000000002','User C2','retailer_user');
select t.expect_fail($$insert into auth.users values ('00000000-0000-0000-0000-000000000099');
  insert into profiles(id, org_id, full_name, role) values ('00000000-0000-0000-0000-000000000099','c0000000-0000-0000-0000-000000000001','x','owner')$$,
  'not allowed for retailer');
insert into skus(id, sku_code, name, status) values
 ('10000000-0000-0000-0000-000000000001','KP-ORI-80','Kerepek Pisang Original 80g','active'),
 ('10000000-0000-0000-0000-000000000002','KP-PDS-80','Kerepek Pisang Pedas 80g','active');
insert into supplier_prices(supplier_id, sku_id, unit_cost, effective_from, status) values
 ('b0000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',2.50,'2026-01-01','approved'),
 ('b0000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',2.80,'2026-01-01','approved');
insert into retailer_prices(price_list_id, sku_id, unit_price, effective_from) values
 ('90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',4.00,'2026-01-01'),
 ('90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',4.50,'2026-01-01');

set role authenticated;

-- ======== 1. B updates stock (so A knows availability) ========
select t.as_user('00000000-0000-0000-0000-000000000011');
select supplier_stock_in('e0000000-0000-0000-0000-000000000001', format('[
  {"sku_id":"10000000-0000-0000-0000-000000000001","batch_no":"B1-ORI-01","expiry_date":"%s","qty":100},
  {"sku_id":"10000000-0000-0000-0000-000000000002","batch_no":"B1-PDS-01","expiry_date":"%s","qty":40}]',
  current_date + 180, current_date + 180)::jsonb);
select supplier_stock_in('e0000000-0000-0000-0000-000000000001', '[]');   -- double tap
select t.check((select sum(qty) from stock_balances) = 140, 'B stock-in recorded once (140 packs)');
select t.check((select count(*) from organizations) = 1, 'B sees only its own organisation');
select t.check((select count(*) from retailer_prices) = 0, 'B cannot see retailer prices');

select t.as_user('00000000-0000-0000-0000-000000000012');
select t.check((select count(*) from stock_balances) = 0, 'B2 cannot see B1 stock');

-- ======== 2. C places order ========
select t.as_user('00000000-0000-0000-0000-000000000021');
insert into sales_orders(id, retailer_id, order_type) values
 ('50000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000002','outright');  -- tries other retailer id
select t.check((select retailer_id from sales_orders where id='50000000-0000-0000-0000-000000000001') = 'c0000000-0000-0000-0000-000000000001',
               'retailer_id forced to own org');
insert into so_lines(so_id, line_no, sku_id, qty, unit_price) values
 ('50000000-0000-0000-0000-000000000001',1,'10000000-0000-0000-0000-000000000001',30,0.01),
 ('50000000-0000-0000-0000-000000000001',2,'10000000-0000-0000-0000-000000000002',50,0.01);
select t.check((select sum(qty*unit_price) from so_lines) = 345.00, 'price taken from price list, not from client (RM345)');
select t.check((select count(*) from organizations) = 1, 'C sees only its own organisation (no suppliers)');
select t.check((select count(*) from supplier_prices) = 0 and (select count(*) from batches) = 0, 'C cannot see supplier cost or batches');
select submit_so('50000000-0000-0000-0000-000000000001');
select t.expect_fail($$update so_lines set qty = 999$$, 'locked');
select t.expect_fail($$select approve_so('50000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000001')$$, 'permission denied');
select t.check((select count(*) from purchase_orders) = 0, 'C cannot see POs');

select t.as_user('00000000-0000-0000-0000-000000000022');
select t.check((select count(*) from sales_orders) = 0, 'C2 cannot see C1 orders');

-- ======== 3. A approves -> PO to B (stock check) ========
select t.as_user('00000000-0000-0000-0000-000000000002');
select t.expect_fail($$select approve_so('50000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000001')$$, 'stock insufficient');
select t.as_user('00000000-0000-0000-0000-000000000011');
select supplier_stock_in('e0000000-0000-0000-0000-000000000002', format('[
  {"sku_id":"10000000-0000-0000-0000-000000000002","batch_no":"B1-PDS-02","expiry_date":"%s","qty":20}]', current_date + 200)::jsonb);
select t.as_user('00000000-0000-0000-0000-000000000002');
select t.check(approve_so('50000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000001') like 'PO-%', 'SO approved, PO issued to B1');
select approve_so('50000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000001');  -- retry
select t.check((select count(*) from purchase_orders) = 1, 'approve retry does not create a second PO');
select t.check((select qty_atp from v_supplier_atp where sku_id='10000000-0000-0000-0000-000000000001') = 70, 'B1 ORI available-to-promise now 70');

-- ======== 4. B ships by courier ========
select t.as_user('00000000-0000-0000-0000-000000000012');
select t.check((select count(*) from purchase_orders) = 0, 'B2 cannot see B1 PO');
select t.as_user('00000000-0000-0000-0000-000000000011');
select t.check((select ship_to_address from purchase_orders) = 'No 1, Jalan Satu, KL', 'B sees ship-to address');
select t.check((select count(*) from so_lines) = 0 and (select count(*) from sales_orders) = 0, 'B cannot see C order or C prices');
select supplier_acknowledge_po((select id from purchase_orders));
select t.expect_fail($$select supplier_ship('e1000000-0000-0000-0000-000000000009', (select id from purchase_orders), 'J&T', 'JT999',
  (select jsonb_agg(jsonb_build_object('po_line_id', pl.id, 'batch_id', b.id, 'qty', 31)) from po_lines pl join batches b on b.sku_id = pl.sku_id
    where pl.line_no = 1))$$, 'more than ordered');
select supplier_ship('e1000000-0000-0000-0000-000000000001', (select id from purchase_orders), 'J&T', 'JT001',
  (select jsonb_agg(x) from (
     select jsonb_build_object('po_line_id', pl.id, 'batch_id', (select id from batches where batch_no='B1-ORI-01'), 'qty', 30) x from po_lines pl where line_no=1
     union all
     select jsonb_build_object('po_line_id', pl.id, 'batch_id', (select id from batches where batch_no='B1-PDS-01'), 'qty', 40) from po_lines pl where line_no=2) q));
select supplier_ship('e1000000-0000-0000-0000-000000000001', null, 'x', 'x', '[]');   -- retry with same request id
select t.check((select count(*) from shipments) = 1, 'shipment recorded once');
select t.check((select qty from stock_balances where batch_id=(select id from batches where batch_no='B1-ORI-01')) = 70, 'B1 ORI stock 100 -> 70 after ship');

-- ======== 5. C sees delivery (no supplier info) and confirms receipt ========
select t.as_user('00000000-0000-0000-0000-000000000021');
select t.check((select tracking_no from v_my_shipments) = 'JT001', 'C sees courier tracking');
select t.check((select count(*) from shipments) = 0, 'C cannot read raw shipment table');
select t.check((select count(*) from v_my_shipment_lines) = 2, 'C sees delivery lines with batch/expiry');
select t.check((select count(*) from documents where doc_type='PO') = 0 and (select count(*) from documents where doc_type='DO') = 1,
               'C can open DO but not the supplier PO');
select t.expect_fail($$select confirm_receipt((select shipment_id from v_my_shipments),
   (select jsonb_agg(jsonb_build_object('shipment_line_id', shipment_line_id, 'qty_ok', qty_shipped + 1)) from v_my_shipment_lines))$$, 'cannot exceed');
select t.check(confirm_receipt((select shipment_id from v_my_shipments),
   (select jsonb_agg(jsonb_build_object('shipment_line_id', shipment_line_id,
                     'qty_ok', case when sku_code='KP-ORI-80' then 28 else 40 end,
                     'qty_damaged', case when sku_code='KP-ORI-80' then 2 else 0 end)) from v_my_shipment_lines),
   'photo/c1-receipt.jpg') like 'INV-%', 'receipt confirmed, outright invoice issued');
select confirm_receipt((select shipment_id from v_my_shipments), '[]');   -- retry
select t.check((select count(*) from invoices) = 1 and (select total from invoices) = 292.00, 'one invoice for accepted qty only (28x4.00 + 40x4.50 = RM292)');
select t.check((select sum(qty) from stock_balances where owner='retailer' and stock_status='available') = 68, 'C sees its own received stock (68)');
select t.check((select status from sales_orders) = 'partially_shipped' or (select status from sales_orders) = 'partially_received', 'order still open (10 PDS outstanding)');

-- ======== 6. B ships the balance, C confirms ========
select t.as_user('00000000-0000-0000-0000-000000000011');
select supplier_ship('e1000000-0000-0000-0000-000000000002', (select id from purchase_orders), 'PosLaju', 'PL002',
  (select jsonb_agg(jsonb_build_object('po_line_id', id, 'batch_id', (select id from batches where batch_no='B1-PDS-02'), 'qty', 10)) from po_lines where line_no=2));
select t.as_user('00000000-0000-0000-0000-000000000021');
select confirm_receipt((select shipment_id from v_my_shipments where tracking_no='PL002'),
   (select jsonb_agg(jsonb_build_object('shipment_line_id', l.shipment_line_id, 'qty_ok', 10))
      from v_my_shipment_lines l join v_my_shipments s using (shipment_id) where s.tracking_no='PL002'));
select t.check((select status from sales_orders) = 'received', 'order fully received');
select t.check((select count(*) from invoices) = 2, 'second invoice for second delivery');

-- ======== 7. Credit limit (C1 limit RM500, unpaid RM337) ========
insert into sales_orders(id, retailer_id) values ('50000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000001');
insert into so_lines(so_id, line_no, sku_id, qty) values ('50000000-0000-0000-0000-000000000002',1,'10000000-0000-0000-0000-000000000001',50);
select submit_so('50000000-0000-0000-0000-000000000002');
select t.as_user('00000000-0000-0000-0000-000000000002');
select t.expect_fail($$select approve_so('50000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000001')$$, 'credit limit exceeded');
select t.expect_fail($$select approve_so('50000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000001', true)$$, 'credit limit exceeded');
select reject_so('50000000-0000-0000-0000-000000000002', 'Credit limit — please settle INV first');

-- ======== 8. Consignment (C2) ========
select t.as_user('00000000-0000-0000-0000-000000000022');
insert into sales_orders(id, retailer_id, order_type) values ('50000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000002','consignment');
insert into so_lines(so_id, line_no, sku_id, qty) values ('50000000-0000-0000-0000-000000000003',1,'10000000-0000-0000-0000-000000000001',20);
select submit_so('50000000-0000-0000-0000-000000000003');
select t.as_user('00000000-0000-0000-0000-000000000002');
select approve_so('50000000-0000-0000-0000-000000000003','b0000000-0000-0000-0000-000000000001');
select t.as_user('00000000-0000-0000-0000-000000000011');
select supplier_ship('e1000000-0000-0000-0000-000000000003', (select id from purchase_orders where so_id='50000000-0000-0000-0000-000000000003'), 'J&T', 'JT003',
  (select jsonb_agg(jsonb_build_object('po_line_id', pl.id, 'batch_id', (select id from batches where batch_no='B1-ORI-01'), 'qty', 20))
     from po_lines pl join purchase_orders po on po.id = pl.po_id where po.so_id='50000000-0000-0000-0000-000000000003'));
select t.as_user('00000000-0000-0000-0000-000000000022');
select t.check(confirm_receipt((select shipment_id from v_my_shipments),
   (select jsonb_agg(jsonb_build_object('shipment_line_id', shipment_line_id, 'qty_ok', 20)) from v_my_shipment_lines)) is null,
   'consignment receipt creates no invoice');
select t.check((select sum(qty) from stock_balances where owner='brand' and stock_status='available') = 20, 'consignment stock at C2 owned by A');
select submit_sellout('e2000000-0000-0000-0000-000000000001', current_date, '[{"sku_id":"10000000-0000-0000-0000-000000000001","qty_sold":15}]');
select t.as_user('00000000-0000-0000-0000-000000000002');
select t.check(verify_sellout((select id from sellout_reports)) like 'INV-%', 'sell-out verified, invoice issued');
select t.check((select total from invoices where invoice_type='consignment_sellout') = 60.00, 'consignment invoice 15 x RM4.00');
select t.as_user('00000000-0000-0000-0000-000000000022');
select submit_sellout('e2000000-0000-0000-0000-000000000002', current_date, '[{"sku_id":"10000000-0000-0000-0000-000000000001","qty_sold":10}]');
select t.as_user('00000000-0000-0000-0000-000000000002');
select t.expect_fail($$select verify_sellout((select id from sellout_reports where status='submitted'))$$, 'exceeds consignment stock');

-- ======== 9. C pays A ========
select t.as_user('00000000-0000-0000-0000-000000000021');
select submit_retailer_payment('e3000000-0000-0000-0000-000000000001', 292, current_date, 'DuitNow 123', 'proof/c1.jpg');
select t.as_user('00000000-0000-0000-0000-000000000003');
select t.expect_fail(format($$select verify_retailer_payment((select id from retailer_payments), '[{"invoice_id":"%s","amount":300}]')$$,
  (select id from invoices where total = 292)), 'exceeds invoice outstanding');
select verify_retailer_payment((select id from retailer_payments), format('[{"invoice_id":"%s","amount":292}]', (select id from invoices where total = 292))::jsonb);
select t.check((select outstanding from v_invoice_balance where total = 292) = 0, 'invoice settled');

-- ======== 10. A pays B (four-way match on C-accepted qty) ========
insert into supplier_invoices(id, supplier_id, invoice_no, invoice_date, total_amount) values
 ('70000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000001','B1-INV-01', current_date, 215);
insert into supplier_invoice_lines(id, supplier_invoice_id, po_line_id, qty_invoiced, unit_price)
select '71000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000001', pl.id, 30, 2.50
  from po_lines pl join purchase_orders po on po.id = pl.po_id where po.so_id='50000000-0000-0000-0000-000000000001' and pl.line_no=1;
insert into supplier_invoice_lines(id, supplier_invoice_id, po_line_id, qty_invoiced, unit_price)
select '71000000-0000-0000-0000-000000000002','70000000-0000-0000-0000-000000000001', pl.id, 50, 2.80
  from po_lines pl join purchase_orders po on po.id = pl.po_id where po.so_id='50000000-0000-0000-0000-000000000001' and pl.line_no=2;
select t.check((select match_status from v_four_way_match m join po_lines pl on pl.id=m.po_line_id
                join purchase_orders po on po.id=pl.po_id where po.so_id='50000000-0000-0000-0000-000000000001' and pl.line_no=1) = 'qty_exceeds_accepted',
               'B invoiced 30 but C accepted 28 (2 damaged) -> held');
select create_voucher('b0000000-0000-0000-0000-000000000001', '[{"supplier_invoice_line_id":"71000000-0000-0000-0000-000000000002","amount":140}]') as pv \gset
select create_voucher('b0000000-0000-0000-0000-000000000001', '[{"supplier_invoice_line_id":"71000000-0000-0000-0000-000000000002","amount":140}]') as pv_dup \gset
select create_voucher('b0000000-0000-0000-0000-000000000001', '[{"supplier_invoice_line_id":"71000000-0000-0000-0000-000000000001","amount":70}]') as pv_disp \gset
select t.expect_fail(format($$select approve_voucher(%L)$$, :'pv'), 'maker cannot approve');
select t.as_user('00000000-0000-0000-0000-000000000004');
select approve_voucher(:'pv');
select t.expect_fail(format($$select approve_voucher(%L)$$, :'pv_dup'), 'duplicate/over payment blocked');
select t.expect_fail(format($$select approve_voucher(%L)$$, :'pv_disp'), 'not matched');
select record_supplier_payment(:'pv', 'MBB-777', current_date, 140, 'bank/slip.pdf');
select t.as_user('00000000-0000-0000-0000-000000000011');
select t.check((select count(*) from supplier_payments) = 1, 'B can see its payment');
select t.check((select count(*) from documents where doc_type = 'PA') = 1, 'B can open payment advice');
select t.check((select count(*) from invoices) = 0, 'B cannot see A-to-C invoices');

-- ======== 11. Integrity ========
select t.expect_fail($$insert into stock_movements(event_id,line_ref,movement_type,batch_id,sku_id,qty,to_location,to_status,to_owner,source_table,source_id)
  values (gen_random_uuid(),'x','adjustment',gen_random_uuid(),gen_random_uuid(),1,gen_random_uuid(),'available','supplier','x',gen_random_uuid())$$, 'permission denied');
select t.expect_fail($$select supplier_stock_count('e4000000-0000-0000-0000-000000000001', (select id from batches where batch_no='B1-ORI-01'), 10, null)$$, 'reason required');
reset role; set role anon;
select t.expect_fail($$select * from sales_orders$$, 'permission denied');
reset role;
select t.check((select count(*) from stock_balances where qty < 0) = 0, 'no negative stock anywhere');
select t.check((select count(*) from audit_log) > 0, 'audit trail populated');
\echo ALL_TESTS_PASSED

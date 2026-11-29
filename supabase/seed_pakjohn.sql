-- PakJohn data from "Cadangan Kerjasama Konsainan" (PakJohn x Nasi Lemak 90 An). Idempotent.
-- A = PakJohn (distributed by Delta Agro Ventures). Supplier cost per pack is NOT in the poster: fill in Setup.

update organizations set name = 'PakJohn', legal_name = 'Delta Agro Ventures',
  address = 'Bandar Springhill, Port Dickson, Negeri Sembilan', whatsapp_no = '018-378 7000', phone = '018-378 7000'
where org_type = 'brand_owner';

insert into skus (sku_code, name, pack_weight_g, base_uom, status) values
  ('PJ-TDK-250', 'PakJohn Kerepek Pisang Tanduk 250g', 250, 'pack', 'active'),
  ('PJ-NGK-200', 'PakJohn Kerepek Pisang Nangka 200g', 200, 'pack', 'active')
on conflict (sku_code) do update set name = excluded.name, pack_weight_g = excluded.pack_weight_g, status = 'active';

-- Demo SKUs from the first seed are retired (kept for history of existing orders).
update skus set status = 'inactive' where sku_code in ('KP-ORI-80', 'KP-PDS-80');

insert into consignment_programmes (code, name, rrp, notes) values
  ('PJ-KONSAINAN-2026', 'PakJohn Konsainan 2026', 15.00,
   'Tiada modal stok. Komisen progresif (marginal) + trade offer bulanan ikut jumlah pek dijual sebulan.')
on conflict (code) do update set name = excluded.name, rrp = excluded.rrp, notes = excluded.notes;

delete from commission_tiers where programme_id = (select id from consignment_programmes where code = 'PJ-KONSAINAN-2026');
insert into commission_tiers (programme_id, from_qty, to_qty, rate)
select id, v.f, v.t, v.r from consignment_programmes, (values (1, 400, 0.15), (401, 600, 0.20), (601, 1000, 0.25)) v(f, t, r)
where code = 'PJ-KONSAINAN-2026';

delete from trade_offer_tiers where programme_id = (select id from consignment_programmes where code = 'PJ-KONSAINAN-2026');
insert into trade_offer_tiers (programme_id, min_qty, max_qty, free_packs)
select id, v.a, v.b, v.f from consignment_programmes, (values (400, 599, 10), (600, 999, 20), (1000, null::int, 40)) v(a, b, f)
where code = 'PJ-KONSAINAN-2026';

-- Consignment price list: retailer sells at RM15; A bills sold packs at RM15 and the commission is settled monthly.
insert into price_lists (code, name) values ('PJ-KONS', 'PakJohn Konsainan (RRP RM15)') on conflict (code) do nothing;
insert into retailer_prices (price_list_id, sku_id, unit_price, rrp, effective_from)
select pl.id, s.id, 15.00, 15.00, current_date
from price_lists pl, skus s
where pl.code = 'PJ-KONS' and s.sku_code in ('PJ-TDK-250', 'PJ-NGK-200')
  and not exists (select 1 from retailer_prices rp where rp.price_list_id = pl.id and rp.sku_id = s.id);

-- The demo retailer becomes Nasi Lemak 90 An on the consignment programme.
update organizations set name = 'Nasi Lemak 90 An',
  price_list_id = (select id from price_lists where code = 'PJ-KONS'),
  consignment_programme_id = (select id from consignment_programmes where code = 'PJ-KONSAINAN-2026')
where code = 'C-DEMO';

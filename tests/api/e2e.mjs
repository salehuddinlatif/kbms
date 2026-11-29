// API-level end-to-end test: exercises the same queries/RPCs the Next.js pages and server actions use,
// through PostgREST with per-user JWTs (stand-in for Supabase Auth sessions).
import { createRequire } from "module";
import crypto from "crypto";
import { execSync } from "child_process";
const require = createRequire(new URL("../../package.json", import.meta.url));
const { PostgrestClient } = require("@supabase/postgrest-js");

const SECRET = process.argv[2];
const jwt = (sub) => {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = b({ alg: "HS256", typ: "JWT" });
  const p = b({ sub, role: "authenticated", aud: "authenticated", exp: 2000000000 });
  return `${h}.${p}.${crypto.createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url")}`;
};
const as = (sub) => new PostgrestClient("http://127.0.0.1:3001", { headers: { Authorization: `Bearer ${jwt(sub)}` } });
const sql = (q) => execSync(`psql -h localhost -p 5544 -U postgres -d supa -tAq -c "${q.replace(/"/g, '\\"')}"`).toString().trim();

let pass = 0;
const ok = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } pass++; console.log("PASS:", msg); };
const must = async (p, msg) => { const r = await p; if (r.error) { console.error("FAIL:", msg, r.error); process.exit(1); } pass++; console.log("PASS:", msg); return r.data; };
const blocked = async (p, like, msg) => { const r = await p; ok(r.error && (r.error.message || "").toLowerCase().includes(like.toLowerCase()), `${msg} → ${r.error?.message}`); };

const OWNER = "00000000-0000-0000-0000-000000000001", OPS = "00000000-0000-0000-0000-000000000002",
  FIN = "00000000-0000-0000-0000-000000000003", FIN2 = "00000000-0000-0000-0000-000000000004";
const owner = as(OWNER), ops = as(OPS), fin = as(FIN), fin2 = as(FIN2);
const today = new Date().toISOString().slice(0, 10);
const plus = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);

// ---------- Setup (owner, as /a/setup does) ----------
const std = (await must(owner.from("price_lists").select("id").eq("code", "STD").single(), "owner reads price list")).id;
await must(owner.from("organizations").insert({ org_type: "supplier", code: "B-01", name: "Kilang Satu", address: "Johor" }), "createOrg supplier");
await must(owner.from("organizations").insert({ org_type: "retailer", code: "C-KL01", name: "Kedai Satu", phone: "0111", address: "No 1, Jalan Satu, KL", price_list_id: std, allowed_models: ["outright"], credit_limit: 1000, payment_terms_days: 30 }), "createOrg retailer C1");
await must(owner.from("organizations").insert({ org_type: "retailer", code: "C-MLK01", name: "Kedai Dua", phone: "0222", address: "Melaka", price_list_id: std, allowed_models: ["outright", "consignment"] }), "createOrg retailer C2");
await must(owner.from("skus").insert([{ sku_code: "KP-ORI-80", name: "Kerepek Original 80g", status: "active" }, { sku_code: "KP-PDS-80", name: "Kerepek Pedas 80g", status: "active" }]), "createSku x2");
const orgs = await must(owner.from("organizations").select("id, code"), "list orgs");
const id = (c) => orgs.find((o) => o.code === c).id;
const skus = await must(owner.from("skus").select("id, sku_code"), "list skus");
const sk = (c) => skus.find((s) => s.sku_code === c).id;
// setPrice action: close open price then insert
for (const [c, cost, price] of [["KP-ORI-80", 2.5, 4], ["KP-PDS-80", 2.8, 4.5]]) {
  await must(owner.from("supplier_prices").update({ effective_to: today }).eq("supplier_id", id("B-01")).eq("sku_id", sk(c)).is("effective_to", null).lt("effective_from", today), "setPrice close (supplier)");
  await must(owner.from("supplier_prices").insert({ supplier_id: id("B-01"), sku_id: sk(c), effective_from: today, unit_cost: cost, status: "approved" }), `supplier cost ${c}`);
  await must(owner.from("retailer_prices").insert({ price_list_id: std, sku_id: sk(c), effective_from: today, unit_price: price, rrp: price * 1.5 }), `retailer price ${c}`);
}
// users for B and C (auth user created by admin API in the app; here directly), profile via owner session like createUser does
const B1 = "00000000-0000-0000-0000-000000000011", C1 = "00000000-0000-0000-0000-000000000021", C2 = "00000000-0000-0000-0000-000000000022", ADM = "00000000-0000-0000-0000-000000000005";
sql(`insert into auth.users (id, email, aud, role) values ('${B1}','b1@test','authenticated','authenticated'),('${C1}','c1@test','authenticated','authenticated'),('${C2}','c2@test','authenticated','authenticated'),('${ADM}','adm@test','authenticated','authenticated')`);
await must(owner.from("profiles").insert({ id: B1, org_id: id("B-01"), full_name: "Pak Kilang", role: "supplier_user" }), "profile B1");
await must(owner.from("profiles").insert({ id: C1, org_id: id("C-KL01"), full_name: "Kedai Satu", role: "retailer_user" }), "profile C1");
await must(owner.from("profiles").insert({ id: C2, org_id: id("C-MLK01"), full_name: "Kedai Dua", role: "retailer_user" }), "profile C2");
await must(owner.from("profiles").insert({ id: ADM, org_id: id("HQ"), full_name: "Admin", role: "admin" }), "owner creates admin");
await blocked(owner.from("profiles").insert({ id: crypto.randomUUID(), org_id: id("C-KL01"), full_name: "x", role: "owner" }), "not allowed", "wrong role for org blocked");
const adm = as(ADM);
sql(`insert into auth.users (id, email, aud, role) values ('00000000-0000-0000-0000-000000000006','x@test','authenticated','authenticated')`);
await blocked(adm.from("profiles").insert({ id: "00000000-0000-0000-0000-000000000006", org_id: id("HQ"), full_name: "x", role: "owner" }), "only the owner", "admin cannot create owner");
await blocked(adm.from("profiles").update({ role: "finance" }).eq("id", OWNER), "only the owner", "admin cannot change owner");
const b1 = as(B1), c1 = as(C1), c2 = as(C2);

// ---------- Session lookup (lib/session.ts) ----------
for (const [cl, uid, t] of [[b1, B1, "supplier"], [c1, C1, "retailer"], [ops, OPS, "brand_owner"]]) {
  const p = await must(cl.from("profiles").select("full_name, role, org_id, is_active").eq("id", uid).maybeSingle(), `session profile ${t}`);
  const o = await must(cl.from("organizations").select("name, org_type, allowed_models").eq("id", p.org_id).maybeSingle(), `session org ${t}`);
  ok(o.org_type === t, `session org type ${t}`);
}

// ---------- B: stock (/b) ----------
await must(b1.rpc("supplier_stock_in", { p_request_id: crypto.randomUUID(), p_lines: [
  { sku_id: sk("KP-ORI-80"), batch_no: "B-ORI-1", mfg_date: null, expiry_date: plus(180), qty: 100 },
  { sku_id: sk("KP-PDS-80"), batch_no: "B-PDS-1", mfg_date: today, expiry_date: plus(20), qty: 60 }] }), "B stock in");
await must(b1.from("skus").select("id, sku_code, name").order("name"), "B /b skus");
const bb = await must(b1.from("batches").select("id, sku_id, batch_no, expiry_date, recalled"), "B /b batches");
await must(b1.from("stock_balances").select("batch_id, sku_id, qty, stock_status, owner, updated_at").eq("stock_status", "available").eq("owner", "supplier"), "B /b balances");
const batp = await must(b1.from("v_supplier_atp").select("*").eq("supplier_id", id("B-01")), "B /b ATP");
ok(batp.length === 2, "B sees ATP for 2 SKUs");
await must(b1.from("stock_movements").select("created_at").order("created_at", { ascending: false }).limit(1), "B last update");
await must(b1.rpc("supplier_stock_count", { p_request_id: crypto.randomUUID(), p_batch: bb.find((b) => b.batch_no === "B-ORI-1").id, p_counted: 95, p_reason: "5 pecah" }), "B stock count");

// ---------- C: order (/c) ----------
const cat = await must(c1.from("skus").select("id, sku_code, name, pack_weight_g, packs_per_carton, min_order_qty").order("name"), "C catalogue");
const cprices = await must(c1.from("retailer_prices").select("sku_id, unit_price, rrp, effective_from, effective_to"), "C prices");
ok(cat.length === 2 && cprices.length === 2, "C sees catalogue and own prices");
ok((await c1.from("supplier_prices").select("*")).data.length === 0, "C cannot see supplier cost");
ok((await c1.from("organizations").select("*")).data.length === 1, "C sees only own org");
const so = await must(c1.from("sales_orders").insert({ retailer_id: id("C-KL01"), order_type: "outright", retailer_notes: "Sebelum Jumaat" }).select("id").single(), "C placeOrder insert");
await must(c1.from("so_lines").insert([{ so_id: so.id, line_no: 1, sku_id: sk("KP-ORI-80"), qty: 30 }, { so_id: so.id, line_no: 2, sku_id: sk("KP-PDS-80"), qty: 20 }]), "C so_lines insert");
const soNo = await must(c1.rpc("submit_so", { p_so: so.id }), "C submit_so");
ok(/^SO-/.test(soNo), `SO number ${soNo}`);
const cso = await must(c1.from("sales_orders").select("id, so_no, order_type, status, created_at, retailer_notes, reject_reason, ship_to_name, ship_to_address, so_lines(id, line_no, qty, unit_price, qty_shipped, qty_received_ok, qty_damaged, qty_missing, skus(name, sku_code))").eq("id", so.id).maybeSingle(), "C order detail query");
ok(cso.so_lines.length === 2 && cso.so_lines[0].skus?.name, "C order lines with product names");
await must(c1.from("sales_orders").select("id, so_no, order_type, status, created_at, so_lines(qty, unit_price)").order("created_at", { ascending: false }).limit(100), "C my orders query");

// ---------- A: overview + approve (/a, /a/orders/[id]) ----------
await must(ops.from("sales_orders").select("id", { count: "exact", head: true }).eq("status", "submitted"), "A overview count");
await must(ops.from("shipment_lines").select("id, qty_damaged, qty_missing, shipments(do_no, received_at, purchase_orders(so_id, sales_orders(so_no)))").or("qty_damaged.gt.0,qty_missing.gt.0").limit(20), "A overview exceptions query");
await must(ops.from("sales_orders").select("id, so_no, status, order_type, created_at, organizations!sales_orders_retailer_id_fkey(name)").neq("status", "draft").order("created_at", { ascending: false }).limit(8), "A latest orders query");
await must(ops.from("sales_orders").select("id, so_no, status, order_type, placed_via, created_at, organizations!sales_orders_retailer_id_fkey(name), so_lines(qty, unit_price)").neq("status", "draft").in("status", ["shipped", "partially_shipped"]), "A orders list query");
const aso = await must(ops.from("sales_orders").select("*, organizations!sales_orders_retailer_id_fkey(id, name, code, credit_limit, allowed_models), profiles!sales_orders_placed_by_fkey(full_name), so_lines(id, line_no, sku_id, qty, unit_price, qty_shipped, qty_received_ok, qty_damaged, qty_missing, skus(name, sku_code))").eq("id", so.id).maybeSingle(), "A order detail query");
ok(aso.organizations.name === "Kedai Satu" && aso.profiles.full_name === "Kedai Satu", "A detail shows retailer + placed by");
await must(ops.from("v_supplier_atp").select("*").in("sku_id", aso.so_lines.map((l) => l.sku_id)), "A ATP query");
const exp = await must(ops.rpc("retailer_exposure", { p_retailer: id("C-KL01") }), "A exposure rpc");
ok(Number(exp) === 0, "exposure 0 before approval");
await must(ops.from("purchase_orders").select("id, po_no, status, supplier_id, organizations(name)").eq("so_id", so.id).maybeSingle(), "A PO lookup");
await blocked(c1.rpc("approve_so", { p_so: so.id, p_supplier: id("B-01"), p_credit_override: false }), "permission", "C cannot approve");
const poNo = await must(ops.rpc("approve_so", { p_so: so.id, p_supplier: id("B-01"), p_credit_override: false }), "A approve_so");

// ---------- B: ship (/b/orders/[id]) ----------
const bpos = await must(b1.from("purchase_orders").select("id, po_no, status, issued_at, ship_to_name, ship_to_address, po_lines(qty_ordered, qty_shipped)").order("issued_at", { ascending: false }), "B PO list");
ok(bpos.length === 1 && bpos[0].po_no === poNo, "B sees PO " + poNo);
const bpo = await must(b1.from("purchase_orders").select("id, po_no, status, issued_at, acknowledged_at, ship_to_name, ship_to_phone, ship_to_address, po_lines(id, line_no, sku_id, qty_ordered, qty_shipped, qty_accepted, qty_damaged, qty_missing, skus(name, sku_code))").eq("id", bpos[0].id).maybeSingle(), "B PO detail query");
ok((await b1.from("sales_orders").select("*")).data.length === 0 && (await b1.from("so_lines").select("*")).data.length === 0, "B cannot see C's order/prices");
await must(b1.rpc("supplier_acknowledge_po", { p_po: bpo.id }), "B acknowledge");
const pl = (c) => bpo.po_lines.find((l) => l.skus.sku_code === c);
const bat = (n) => bb.find((b) => b.batch_no === n).id;
const reqId = crypto.randomUUID();
const doNo = await must(b1.rpc("supplier_ship", { p_request_id: reqId, p_po: bpo.id, p_courier: "J&T", p_tracking: "JT0001", p_lines: [
  { po_line_id: pl("KP-ORI-80").id, batch_id: bat("B-ORI-1"), qty: 30 }, { po_line_id: pl("KP-PDS-80").id, batch_id: bat("B-PDS-1"), qty: 20 }] }), "B ship");
await must(b1.rpc("supplier_ship", { p_request_id: reqId, p_po: bpo.id, p_courier: "J&T", p_tracking: "JT0001", p_lines: [] }), "B ship double-submit is harmless");
const bships = await must(b1.from("shipments").select("id, do_no, courier_name, tracking_no, shipped_at, status, received_at").eq("po_id", bpo.id), "B shipments");
ok(bships.length === 1, "one shipment only");
// DO doc as B
const bdo = await must(b1.from("shipments").select("do_no, courier_name, tracking_no, shipped_at, purchase_orders(ship_to_name, ship_to_address, ship_to_phone, so_id), shipment_lines(qty, batches(batch_no, expiry_date), po_lines(skus(name, sku_code)))").eq("id", bships[0].id).maybeSingle(), "B DO doc query");
ok(bdo.shipment_lines.length === 2 && bdo.shipment_lines[0].po_lines.skus.name, "B DO has lines");
await must(b1.from("purchase_orders").select("po_no, issued_at, supplier_id, ship_to_name, ship_to_phone, ship_to_address, organizations(name, address), po_lines(line_no, qty_ordered, unit_cost, skus(name, sku_code))").eq("id", bpo.id).maybeSingle(), "B PO doc query");

// ---------- C: see delivery, confirm (/c/orders/[id]) ----------
const cships = await must(c1.from("v_my_shipments").select("*").eq("so_id", so.id).order("shipped_at"), "C shipments view");
ok(cships.length === 1 && cships[0].tracking_no === "JT0001" && !("supplier_id" in cships[0]), "C sees tracking, no supplier field");
ok((await c1.from("shipments").select("*")).data.length === 0, "C cannot read raw shipments");
const cls = await must(c1.from("v_my_shipment_lines").select("*").in("shipment_id", [cships[0].shipment_id]), "C shipment lines");
const cdoc = await must(c1.from("sales_orders").select("ship_to_name, ship_to_address, ship_to_phone").eq("id", so.id).single(), "C DO doc ship-to");
ok(!!cdoc.ship_to_name, "C DO doc works");
const invNo = await must(c1.rpc("confirm_receipt", { p_shipment: cships[0].shipment_id, p_evidence: "c1/receipts/x.jpg", p_lines: cls.map((l) => ({
  shipment_line_id: l.shipment_line_id, qty_ok: l.sku_code === "KP-ORI-80" ? 28 : 20, qty_damaged: l.sku_code === "KP-ORI-80" ? 2 : 0 })) }), "C confirm receipt");
ok(/^INV-/.test(invNo), "invoice issued " + invNo);
const cinv = await must(c1.from("invoices").select("id, invoice_no, total, source_id").eq("source_table", "shipments").in("source_id", [cships[0].shipment_id]), "C invoice lookup");
ok(Number(cinv[0].total) === 202, "invoice = 28×4 + 20×4.5 = RM202");
const cdocinv = await must(c1.from("invoices").select("invoice_no, invoice_type, invoice_date, due_date, total, retailer_id, invoice_lines(qty, unit_price, amount, skus(name, sku_code))").eq("id", cinv[0].id).maybeSingle(), "C invoice doc query");
ok(cdocinv.invoice_lines.length === 2, "invoice doc lines");
await must(c1.from("organizations").select("name, legal_name, address, phone").eq("id", id("C-KL01")).maybeSingle(), "C invoice bill-to");
const cbal = await must(c1.from("v_invoice_balance").select("invoice_id, outstanding"), "C balances");
ok(Number(cbal[0].outstanding) === 202, "C outstanding 202");

// ---------- C pays, A finance verifies (/c/pay, /a/billing) ----------
await must(c1.rpc("submit_retailer_payment", { p_request_id: crypto.randomUUID(), p_amount: 202, p_paid_on: today, p_reference: "DuitNow 1", p_evidence: `${id("C-KL01")}/payments/x.jpg` }), "C submit payment");
await must(c1.from("retailer_payments").select("id, amount, paid_on, reference, status, created_at"), "C payments list");
const pend = await must(fin.from("retailer_payments").select("id, retailer_id, amount, paid_on, reference, evidence_path, status, created_at").order("created_at", { ascending: false }).limit(50), "A billing payments");
await must(fin.from("invoices").select("id, invoice_no, retailer_id, invoice_type, invoice_date, due_date, total").eq("status", "issued").order("invoice_date"), "A billing invoices");
await must(fin.from("sellout_reports").select("id, retailer_id, period_end, status, submitted_at, sellout_lines(sku_id, qty_sold)").eq("status", "submitted"), "A billing sellouts");
await blocked(ops.rpc("verify_retailer_payment", { p_payment: pend[0].id, p_alloc: [{ invoice_id: cinv[0].id, amount: 202 }] }), "permission", "sales_ops cannot verify payments");
await must(fin.rpc("verify_retailer_payment", { p_payment: pend[0].id, p_alloc: [{ invoice_id: cinv[0].id, amount: 202 }] }), "finance verifies payment");
ok(Number((await c1.from("v_invoice_balance").select("outstanding")).data[0].outstanding) === 0, "C sees invoice paid");

// ---------- Consignment (C2) ----------
const so2 = await must(c2.from("sales_orders").insert({ retailer_id: id("C-MLK01"), order_type: "consignment" }).select("id").single(), "C2 consignment order");
await must(c2.from("so_lines").insert([{ so_id: so2.id, line_no: 1, sku_id: sk("KP-ORI-80"), qty: 20 }]), "C2 lines");
await must(c2.rpc("submit_so", { p_so: so2.id }), "C2 submit");
await must(ops.rpc("approve_so", { p_so: so2.id, p_supplier: id("B-01"), p_credit_override: false }), "A approves consignment");
const po2 = (await b1.from("purchase_orders").select("id, po_lines(id)").eq("status", "issued")).data[0];
await must(b1.rpc("supplier_ship", { p_request_id: crypto.randomUUID(), p_po: po2.id, p_courier: "PosLaju", p_tracking: "PL0002", p_lines: [{ po_line_id: po2.po_lines[0].id, batch_id: bat("B-ORI-1"), qty: 20 }] }), "B ships consignment");
const s2 = (await c2.from("v_my_shipments").select("*")).data[0];
const l2 = (await c2.from("v_my_shipment_lines").select("*").eq("shipment_id", s2.shipment_id)).data;
const r2 = await must(c2.rpc("confirm_receipt", { p_shipment: s2.shipment_id, p_evidence: null, p_lines: l2.map((l) => ({ shipment_line_id: l.shipment_line_id, qty_ok: 20, qty_damaged: 0 })) }), "C2 confirms");
ok(r2 === null, "no invoice for consignment receipt");
const cbals = await must(c2.from("stock_balances").select("sku_id, qty, owner, stock_status").eq("owner", "brand").eq("stock_status", "available"), "C2 consignment stock");
ok(Number(cbals[0].qty) === 20, "C2 holds 20 consignment packs");
await must(c2.rpc("submit_sellout", { p_request_id: crypto.randomUUID(), p_period_end: today, p_lines: [{ sku_id: sk("KP-ORI-80"), qty_sold: 12 }] }), "C2 reports sell-out");
const rep = (await ops.from("sellout_reports").select("id").eq("status", "submitted")).data[0];
const inv2 = await must(ops.rpc("verify_sellout", { p_report: rep.id }), "A verifies sell-out");
ok(/^INV-/.test(inv2), "consignment invoice " + inv2);

// ---------- A stock page ----------
await must(ops.from("v_stock_on_hand").select("*").in("location_type", ["retailer_store", "supplier_store", "in_transit", "loss"]), "A stock on hand view");
await must(ops.from("locations").select("id, org_id"), "A locations");

// ---------- Supplier payment (/a/supplier-pay) ----------
const match = await must(fin.from("v_four_way_match").select("*").gt("qty_do", 0), "A four-way match");
await must(fin.from("supplier_invoice_lines").select("id, po_line_id, qty_invoiced, supplier_invoices!inner(invoice_no, status)").eq("supplier_invoices.status", "recorded"), "A invoice lines inner join");
const m1 = match.filter((m) => m.po_no === poNo);
const sinv = await must(fin.from("supplier_invoices").insert({ supplier_id: id("B-01"), invoice_no: "KS-001", invoice_date: today, total_amount: 131 }).select("id").single(), "record supplier invoice");
await must(fin.from("supplier_invoice_lines").insert(m1.map((m) => ({ supplier_invoice_id: sinv.id, po_line_id: m.po_line_id, qty_invoiced: Number(m.qty_do), unit_price: Number(m.po_unit_cost) }))), "supplier invoice lines");
const match2 = (await fin.from("v_four_way_match").select("*").eq("po_no", poNo)).data;
const ori = match2.find((m) => m.sku_id === sk("KP-ORI-80")), pds = match2.find((m) => m.sku_id === sk("KP-PDS-80"));
ok(ori.match_status === "qty_exceeds_accepted" && pds.match_status === "matched", "ORI held (2 damaged), PDS matched");
const il = (await fin.from("supplier_invoice_lines").select("id, po_line_id")).data.find((x) => x.po_line_id === pds.po_line_id);
await must(fin.rpc("create_voucher", { p_supplier: id("B-01"), p_lines: [{ supplier_invoice_line_id: il.id, amount: Number(pds.payable_remaining) }] }), "create voucher");
const pvs = await must(fin.from("payment_vouchers").select("id, pv_no, supplier_id, status, created_by, created_at, approved_at, voucher_lines(amount), profiles!payment_vouchers_created_by_fkey(full_name)").order("created_at", { ascending: false }), "vouchers query");
await blocked(fin.rpc("approve_voucher", { p_voucher: pvs[0].id }), "maker cannot", "maker cannot approve own voucher");
await must(fin2.rpc("approve_voucher", { p_voucher: pvs[0].id }), "second finance approves");
await must(fin2.rpc("record_supplier_payment", { p_voucher: pvs[0].id, p_bank_ref: "MBB-1", p_paid_on: today, p_amount: 56, p_evidence: "hq/slip.pdf" }), "record bank payment RM56");

// ---------- B payments page + PA doc ----------
const bpv = await must(b1.from("payment_vouchers").select("id, pv_no, status, approved_at, voucher_lines(amount)"), "B vouchers");
ok(bpv.length === 1 && bpv[0].voucher_lines.length === 1, "B sees voucher with lines");
const bpay = await must(b1.from("supplier_payments").select("id, voucher_id, bank_ref, paid_on, amount"), "B payments");
await must(b1.from("documents").select("id, doc_no, source_id").eq("doc_type", "PA"), "B PA docs");
const pa = await must(b1.from("supplier_payments").select("id, bank_ref, paid_on, amount, payment_vouchers(pv_no, supplier_id, organizations(name), voucher_lines(amount, po_lines(purchase_orders(po_no), skus(name)), supplier_invoice_lines(supplier_invoices(invoice_no))))").eq("id", bpay[0].id).maybeSingle(), "B payment advice doc query");
ok(pa.payment_vouchers.voucher_lines[0].supplier_invoice_lines.supplier_invoices.invoice_no === "KS-001", "PA shows supplier invoice no");
ok((await b1.from("invoices").select("*")).data.length === 0, "B cannot see retailer invoices");

// ---------- Setup page queries ----------
await must(owner.from("profiles").select("id, full_name, role, org_id, is_active, phone").order("full_name"), "setup users");
await must(owner.from("organizations").update({ credit_limit: 500 }).eq("id", id("C-KL01")), "updateRetailer");
await must(owner.from("profiles").update({ is_active: false }).eq("id", C2), "deactivate user");
ok((await c2.from("sales_orders").select("*")).data.length === 0, "deactivated retailer sees nothing");

console.log(`\nALL ${pass} API CHECKS PASSED`);

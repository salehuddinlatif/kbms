"use server";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { can, requireSession } from "@/lib/session";
import { back, cleanError, num, str } from "@/lib/actions";
import { uploadEvidence } from "@/lib/upload";

// ---------------- Orders ----------------
export async function approveOrder(form: FormData) {
  await requireSession("a");
  const id = str(form, "so_id");
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("approve_so", {
    p_so: id,
    p_supplier: str(form, "supplier_id"),
    p_credit_override: form.get("credit_override") === "on",
  });
  if (error) back(`/a/orders/${id}`, { err: cleanError(error) });
  back(`/a/orders/${id}`, { msg: `Approved. ${data} sent to supplier.` });
}

export async function rejectOrder(form: FormData) {
  await requireSession("a");
  const id = str(form, "so_id");
  const reason = str(form, "reason");
  if (!reason) back(`/a/orders/${id}`, { err: "Give the retailer a reason." });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("reject_so", { p_so: id, p_reason: reason });
  if (error) back(`/a/orders/${id}`, { err: cleanError(error) });
  back(`/a/orders/${id}`, { msg: "Order rejected. The retailer can see the reason." });
}

export async function createOrderOnBehalf(form: FormData) {
  await requireSession("a");
  const sb = await supabaseServer();
  const retailer = str(form, "retailer_id");
  const lines = [...form.keys()]
    .filter((k) => k.startsWith("qty_"))
    .map((k) => ({ sku_id: k.slice(4), qty: num(form, k) }))
    .filter((l) => l.qty > 0);
  if (!retailer || !lines.length) back("/a/orders/new", { err: "Choose a retailer and at least one product." });
  const { data: so, error } = await sb
    .from("sales_orders")
    .insert({ retailer_id: retailer, order_type: str(form, "order_type"), placed_via: "whatsapp_by_staff", retailer_notes: str(form, "notes") || null })
    .select("id")
    .single();
  if (error) back("/a/orders/new", { err: cleanError(error) });
  const { error: e2 } = await sb.from("so_lines").insert(lines.map((l, i) => ({ so_id: so!.id, line_no: i + 1, ...l })));
  if (e2) back(`/a/orders/${so!.id}`, { err: cleanError(e2) });
  const { error: e3 } = await sb.rpc("submit_so", { p_so: so!.id });
  if (e3) back(`/a/orders/${so!.id}`, { err: "Saved as draft: " + cleanError(e3) });
  back(`/a/orders/${so!.id}`, { msg: "Order created. Another staff member must approve it (maker-checker)." });
}

export async function confirmOnBehalf(form: FormData) {
  const s = await requireSession("a");
  const so = str(form, "so_id");
  let evidence: string | null = null;
  try {
    evidence = await uploadEvidence(form.get("evidence"), s.orgId, "receipts");
  } catch (e) {
    back(`/a/orders/${so}`, { err: cleanError(e) });
  }
  const note = str(form, "evidence_note");
  if (!evidence && !note) back(`/a/orders/${so}`, { err: "Attach evidence (courier POD or retailer's message) or describe it." });
  const ids = form.getAll("line_id").map(String);
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("confirm_receipt", {
    p_shipment: str(form, "shipment_id"),
    p_lines: ids.map((id) => ({ shipment_line_id: id, qty_ok: num(form, `ok_${id}`), qty_damaged: num(form, `dmg_${id}`) })),
    p_evidence: evidence ?? `note: ${note}`,
  });
  if (error) back(`/a/orders/${so}`, { err: cleanError(error) });
  back(`/a/orders/${so}`, { msg: data ? `Receipt confirmed. Invoice ${data} issued.` : "Receipt confirmed." });
}

// ---------------- Billing ----------------
export async function verifySellout(form: FormData) {
  await requireSession("a");
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("verify_sellout", { p_report: str(form, "report_id") });
  if (error) back("/a/billing", { err: cleanError(error) });
  back("/a/billing", { msg: `Sales verified. Invoice ${data} issued.` });
}

export async function verifyPayment(form: FormData) {
  const s = await requireSession("a");
  if (!can.finance(s)) back("/a/billing", { err: "Only finance or the owner can verify payments." });
  const alloc = form
    .getAll("invoice_id")
    .map(String)
    .map((id) => ({ invoice_id: id, amount: num(form, `alloc_${id}`) }))
    .filter((a) => a.amount > 0);
  const sb = await supabaseServer();
  const { error } = await sb.rpc("verify_retailer_payment", { p_payment: str(form, "payment_id"), p_alloc: alloc });
  if (error) back("/a/billing", { err: cleanError(error) });
  back("/a/billing", { msg: "Payment verified and allocated." });
}

// ---------------- Supplier payments ----------------
export async function recordSupplierInvoice(form: FormData) {
  await requireSession("a", ["owner", "finance"]);
  const sb = await supabaseServer();
  const ids = form.getAll("po_line_id").map(String);
  const lines = ids
    .map((id) => ({ po_line_id: id, qty_invoiced: num(form, `iq_${id}`), unit_price: num(form, `ip_${id}`) }))
    .filter((l) => l.qty_invoiced > 0);
  if (!lines.length) back("/a/supplier-pay", { err: "Enter invoiced quantity for at least one line." });
  const total = lines.reduce((a, l) => a + Math.round(l.qty_invoiced * l.unit_price * 100) / 100, 0);
  const { data: inv, error } = await sb
    .from("supplier_invoices")
    .insert({ supplier_id: str(form, "supplier_id"), invoice_no: str(form, "invoice_no"), invoice_date: str(form, "invoice_date"), total_amount: total })
    .select("id")
    .single();
  if (error) back("/a/supplier-pay", { err: cleanError(error) });
  const { error: e2 } = await sb.from("supplier_invoice_lines").insert(lines.map((l) => ({ ...l, supplier_invoice_id: inv!.id })));
  if (e2) {
    await sb.from("supplier_invoices").delete().eq("id", inv!.id);
    back("/a/supplier-pay", { err: cleanError(e2) });
  }
  back("/a/supplier-pay", { msg: "Supplier invoice recorded." });
}

export async function createVoucher(form: FormData) {
  await requireSession("a", ["owner", "finance"]);
  const picks = form.getAll("pick").map(String); // "<invoice_line_id>|<amount>|<supplier_id>"
  if (!picks.length) back("/a/supplier-pay", { err: "Select at least one matched line." });
  const suppliers = new Set(picks.map((p) => p.split("|")[2]));
  if (suppliers.size > 1) back("/a/supplier-pay", { err: "One voucher per supplier. Select lines from one supplier only." });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("create_voucher", {
    p_supplier: [...suppliers][0],
    p_lines: picks.map((p) => ({ supplier_invoice_line_id: p.split("|")[0], amount: Number(p.split("|")[1]) })),
  });
  if (error) back("/a/supplier-pay", { err: cleanError(error) });
  back("/a/supplier-pay", { msg: "Voucher created. A different finance user or the owner must approve it." });
}

export async function approveVoucher(form: FormData) {
  await requireSession("a", ["owner", "finance"]);
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("approve_voucher", { p_voucher: str(form, "voucher_id") });
  if (error) back("/a/supplier-pay", { err: cleanError(error) });
  back("/a/supplier-pay", { msg: `Voucher ${data} approved. Make the bank transfer, then record it here.` });
}

export async function recordSupplierPayment(form: FormData) {
  const s = await requireSession("a", ["owner", "finance"]);
  let evidence: string | null = null;
  try {
    evidence = await uploadEvidence(form.get("slip"), s.orgId, "supplier-payments");
  } catch (e) {
    back("/a/supplier-pay", { err: cleanError(e) });
  }
  if (!evidence) back("/a/supplier-pay", { err: "Attach the bank slip." });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("record_supplier_payment", {
    p_voucher: str(form, "voucher_id"),
    p_bank_ref: str(form, "bank_ref"),
    p_paid_on: str(form, "paid_on"),
    p_amount: num(form, "amount"),
    p_evidence: evidence,
  });
  if (error) back("/a/supplier-pay", { err: cleanError(error) });
  back("/a/supplier-pay", { msg: "Payment recorded. Payment advice is available to the supplier." });
}

// ---------------- Setup ----------------
async function setupGuard() {
  const s = await requireSession("a");
  if (!can.setup(s)) back("/a", { err: "Only the owner or an admin can change setup." });
  return s;
}

export async function createOrg(form: FormData) {
  await setupGuard();
  const sb = await supabaseServer();
  const type = str(form, "org_type");
  const row: Record<string, unknown> = {
    org_type: type,
    code: str(form, "code").toUpperCase(),
    name: str(form, "name"),
    legal_name: str(form, "legal_name") || null,
    phone: str(form, "phone") || null,
    whatsapp_no: str(form, "phone") || null,
    address: str(form, "address") || null,
  };
  if (type === "retailer") {
    row.price_list_id = str(form, "price_list_id") || null;
    row.allowed_models = form.getAll("models").map(String).length ? form.getAll("models").map(String) : ["outright"];
    row.credit_limit = str(form, "credit_limit") ? num(form, "credit_limit") : null;
    row.payment_terms_days = str(form, "terms") ? num(form, "terms") : null;
  }
  const { error } = await sb.from("organizations").insert(row);
  if (error) back("/a/setup", { err: cleanError(error) });
  back("/a/setup", { msg: `${row.name} added.` });
}

export async function updateRetailer(form: FormData) {
  await setupGuard();
  const sb = await supabaseServer();
  const { error } = await sb
    .from("organizations")
    .update({
      price_list_id: str(form, "price_list_id") || null,
      allowed_models: form.getAll("models").map(String).length ? form.getAll("models").map(String) : ["outright"],
      credit_limit: str(form, "credit_limit") ? num(form, "credit_limit") : null,
      payment_terms_days: str(form, "terms") ? num(form, "terms") : null,
      status: str(form, "status"),
    })
    .eq("id", str(form, "org_id"));
  if (error) back("/a/setup", { err: cleanError(error) });
  back("/a/setup", { msg: "Retailer updated." });
}

export async function createUser(form: FormData) {
  await setupGuard();
  const email = str(form, "email").toLowerCase();
  const password = str(form, "password");
  if (password.length < 10) back("/a/setup", { err: "Temporary password must be at least 10 characters." });
  const caller = await requireSession("a");
  if (["owner", "admin"].includes(str(form, "role")) && caller.role !== "owner") back("/a/setup", { err: "Only the owner can create owner or admin accounts." });
  const admin = supabaseAdmin();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) back("/a/setup", { err: cleanError(error) });
  // Insert profile through the caller's own session so RLS + role/org checks apply.
  const sb = await supabaseServer();
  const { error: e2 } = await sb
    .from("profiles")
    .insert({ id: data.user!.id, org_id: str(form, "org_id"), full_name: str(form, "full_name"), role: str(form, "role"), phone: str(form, "phone") || null });
  if (e2) {
    await admin.auth.admin.deleteUser(data.user!.id);
    back("/a/setup", { err: cleanError(e2) });
  }
  back("/a/setup", { msg: `User ${email} created. Share the temporary password privately and ask them to change it.` });
}

export async function setUserActive(form: FormData) {
  await setupGuard();
  const sb = await supabaseServer();
  const { error } = await sb.from("profiles").update({ is_active: form.get("active") === "true" }).eq("id", str(form, "user_id"));
  if (error) back("/a/setup", { err: cleanError(error) });
  back("/a/setup", { msg: "User updated." });
}

export async function createSku(form: FormData) {
  await setupGuard();
  const sb = await supabaseServer();
  const { error } = await sb.from("skus").insert({
    sku_code: str(form, "sku_code").toUpperCase(),
    name: str(form, "name"),
    pack_weight_g: str(form, "weight") ? num(form, "weight") : null,
    shelf_life_days: str(form, "shelf_life") ? num(form, "shelf_life") : null,
    packs_per_carton: str(form, "per_carton") ? num(form, "per_carton") : null,
    barcode: str(form, "barcode") || null,
    status: "active",
  });
  if (error) back("/a/setup", { err: cleanError(error) });
  back("/a/setup", { msg: "Product added." });
}

export async function createPriceList(form: FormData) {
  await setupGuard();
  const sb = await supabaseServer();
  const { error } = await sb.from("price_lists").insert({ code: str(form, "code").toUpperCase(), name: str(form, "name") });
  if (error) back("/a/setup", { err: cleanError(error) });
  back("/a/setup", { msg: "Price list added." });
}

/** New price from a date. Closes the currently open price (same key) the day before. */
export async function setPrice(form: FormData) {
  await setupGuard();
  const sb = await supabaseServer();
  const kind = str(form, "kind");
  const from = str(form, "effective_from");
  const sku = str(form, "sku_id");
  const table = kind === "supplier" ? "supplier_prices" : "retailer_prices";
  const keyCol = kind === "supplier" ? "supplier_id" : "price_list_id";
  const key = str(form, "key_id");
  const { error: e1 } = await sb.from(table).update({ effective_to: from }).eq(keyCol, key).eq("sku_id", sku).is("effective_to", null).lt("effective_from", from);
  if (e1) back("/a/setup", { err: cleanError(e1) });
  const row: Record<string, unknown> = { [keyCol]: key, sku_id: sku, effective_from: from };
  if (kind === "supplier") Object.assign(row, { unit_cost: num(form, "price"), status: "approved" });
  else Object.assign(row, { unit_price: num(form, "price"), rrp: str(form, "rrp") ? num(form, "rrp") : null });
  const { error } = await sb.from(table).insert(row);
  if (error) back("/a/setup", { err: cleanError(error) });
  back("/a/setup", { msg: "Price saved." });
}

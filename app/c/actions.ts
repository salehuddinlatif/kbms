"use server";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { back, cleanError, num, str } from "@/lib/actions";
import { uploadEvidence } from "@/lib/upload";

export async function placeOrder(form: FormData) {
  const s = await requireSession("c");
  const sb = await supabaseServer();
  const lines = [...form.keys()]
    .filter((k) => k.startsWith("qty_"))
    .map((k) => ({ sku_id: k.slice(4), qty: num(form, k) }))
    .filter((l) => l.qty > 0);
  if (!lines.length) back("/c", { err: "Enter a quantity for at least one product." });
  const orderType = str(form, "order_type") || "outright";

  const { data: so, error } = await sb
    .from("sales_orders")
    .insert({ retailer_id: s.orgId, order_type: orderType, retailer_notes: str(form, "notes") || null })
    .select("id")
    .single();
  if (error) back("/c", { err: cleanError(error) });

  const { error: e2 } = await sb
    .from("so_lines")
    .insert(lines.map((l, i) => ({ so_id: so!.id, line_no: i + 1, sku_id: l.sku_id, qty: l.qty })));
  if (e2) back(`/c/orders/${so!.id}`, { err: cleanError(e2) });

  const { data: no, error: e3 } = await sb.rpc("submit_so", { p_so: so!.id });
  if (e3) back(`/c/orders/${so!.id}`, { err: "Saved as draft: " + cleanError(e3) });
  back(`/c/orders/${so!.id}`, { msg: `Order ${no} submitted. We will confirm it shortly.` });
}

export async function submitDraft(form: FormData) {
  await requireSession("c");
  const id = str(form, "so_id");
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("submit_so", { p_so: id });
  if (error) back(`/c/orders/${id}`, { err: cleanError(error) });
  back(`/c/orders/${id}`, { msg: `Order ${data} submitted.` });
}

export async function confirmReceipt(form: FormData) {
  const s = await requireSession("c");
  const sb = await supabaseServer();
  const shipment = str(form, "shipment_id");
  const so = str(form, "so_id");
  const ids = form.getAll("line_id").map(String);
  const lines = ids.map((id) => ({
    shipment_line_id: id,
    qty_ok: num(form, `ok_${id}`),
    qty_damaged: num(form, `dmg_${id}`),
  }));
  let evidence: string | null = null;
  try {
    evidence = await uploadEvidence(form.get("photo"), s.orgId, "receipts");
  } catch (e) {
    back(`/c/orders/${so}`, { err: cleanError(e) });
  }
  const { data, error } = await sb.rpc("confirm_receipt", { p_shipment: shipment, p_lines: lines, p_evidence: evidence });
  if (error) back(`/c/orders/${so}`, { err: cleanError(error) });
  back(`/c/orders/${so}`, { msg: data ? `Receipt confirmed. Invoice ${data} issued.` : "Receipt confirmed. Thank you." });
}

export async function submitPayment(form: FormData) {
  const s = await requireSession("c");
  const sb = await supabaseServer();
  let evidence: string | null = null;
  try {
    evidence = await uploadEvidence(form.get("proof"), s.orgId, "payments");
  } catch (e) {
    back("/c/pay", { err: cleanError(e) });
  }
  if (!evidence) back("/c/pay", { err: "Please attach the payment proof (screenshot or PDF)." });
  const { error } = await sb.rpc("submit_retailer_payment", {
    p_request_id: str(form, "request_id"),
    p_amount: num(form, "amount"),
    p_paid_on: str(form, "paid_on"),
    p_reference: str(form, "reference") || null,
    p_evidence: evidence,
  });
  if (error) back("/c/pay", { err: cleanError(error) });
  back("/c/pay", { msg: "Payment submitted. It will show as paid once verified." });
}

export async function submitSellout(form: FormData) {
  await requireSession("c");
  const sb = await supabaseServer();
  const lines = [...form.keys()]
    .filter((k) => k.startsWith("sold_"))
    .map((k) => ({ sku_id: k.slice(5), qty_sold: num(form, k) }))
    .filter((l) => l.qty_sold > 0);
  if (!lines.length) back("/c/consignment", { err: "Enter sold quantity for at least one product." });
  const { error } = await sb.rpc("submit_sellout", {
    p_request_id: str(form, "request_id"),
    p_period_end: str(form, "period_end"),
    p_lines: lines,
  });
  if (error) back("/c/consignment", { err: cleanError(error) });
  back("/c/consignment", { msg: "Sales report submitted for verification." });
}

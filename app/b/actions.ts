"use server";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { back, cleanError, num, str } from "@/lib/actions";

export async function stockIn(form: FormData) {
  await requireSession("b");
  const rows = [0, 1, 2, 3, 4]
    .map((i) => ({
      sku_id: str(form, `sku_${i}`),
      batch_no: str(form, `batch_${i}`),
      mfg_date: str(form, `mfg_${i}`) || null,
      expiry_date: str(form, `exp_${i}`),
      qty: num(form, `qty_${i}`),
    }))
    .filter((r) => r.sku_id && r.qty > 0);
  if (!rows.length) back("/b", { err: "Fill in at least one row." });
  if (rows.some((r) => !r.batch_no || !r.expiry_date)) back("/b", { err: "Batch number and expiry date are required." });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("supplier_stock_in", { p_request_id: str(form, "request_id"), p_lines: rows });
  if (error) back("/b", { err: cleanError(error) });
  back("/b", { msg: "Stock added." });
}

export async function stockCount(form: FormData) {
  await requireSession("b");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("supplier_stock_count", {
    p_request_id: str(form, "request_id"),
    p_batch: str(form, "batch_id"),
    p_counted: num(form, "counted"),
    p_reason: str(form, "reason") || null,
  });
  if (error) back("/b", { err: cleanError(error) });
  back("/b", { msg: "Stock count saved." });
}

export async function acknowledgePo(form: FormData) {
  await requireSession("b");
  const id = str(form, "po_id");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("supplier_acknowledge_po", { p_po: id });
  if (error) back(`/b/orders/${id}`, { err: cleanError(error) });
  back(`/b/orders/${id}`, { msg: "Order acknowledged." });
}

export async function ship(form: FormData) {
  await requireSession("b");
  const id = str(form, "po_id");
  const lines = form
    .getAll("line_id")
    .map(String)
    .map((l) => ({ po_line_id: l, batch_id: str(form, `batch_${l}`), qty: num(form, `qty_${l}`) }))
    .filter((l) => l.qty > 0);
  if (!lines.length) back(`/b/orders/${id}`, { err: "Enter the quantity you are shipping." });
  if (lines.some((l) => !l.batch_id)) back(`/b/orders/${id}`, { err: "Choose a batch for every line you ship." });
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("supplier_ship", {
    p_request_id: str(form, "request_id"),
    p_po: id,
    p_courier: str(form, "courier"),
    p_tracking: str(form, "tracking"),
    p_lines: lines,
  });
  if (error) back(`/b/orders/${id}`, { err: cleanError(error) });
  back(`/b/orders/${id}`, { msg: `Shipment recorded. Print DO ${data} and put it in the parcel.` });
}

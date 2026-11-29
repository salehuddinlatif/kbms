import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { can, requireSession } from "@/lib/session";
import { Badge, Button, Card, Field, inputCls, Note, PageTitle, Table, Td } from "@/components/ui";
import { date, dateTime, qty, rm } from "@/lib/format";
import { approveOrder, confirmOnBehalf, rejectOrder } from "../../actions";

type Line = { id: string; line_no: number; sku_id: string; qty: number; unit_price: number; qty_shipped: number; qty_received_ok: number; qty_damaged: number; qty_missing: number; skus: { name: string; sku_code: string } | null };

export default async function StaffOrder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requireSession("a");
  const sb = await supabaseServer();
  const { data: so } = await sb
    .from("sales_orders")
    .select("*, organizations!sales_orders_retailer_id_fkey(id, name, code, credit_limit, allowed_models), profiles!sales_orders_placed_by_fkey(full_name), so_lines(id, line_no, sku_id, qty, unit_price, qty_shipped, qty_received_ok, qty_damaged, qty_missing, skus(name, sku_code))")
    .eq("id", id)
    .maybeSingle();
  if (!so) notFound();
  const lines = (so.so_lines as unknown as Line[]).sort((a, b) => a.line_no - b.line_no);
  const retailer = so.organizations as unknown as { id: string; name: string; code: string; credit_limit: number | null };
  const total = lines.reduce((a, l) => a + l.qty * l.unit_price, 0);

  const [{ data: suppliers }, { data: atp }, { data: exposure }, { data: po }] = await Promise.all([
    sb.from("organizations").select("id, name").eq("org_type", "supplier").eq("status", "active").order("name"),
    sb.from("v_supplier_atp").select("*").in("sku_id", lines.map((l) => l.sku_id)),
    sb.rpc("retailer_exposure", { p_retailer: retailer.id }),
    sb.from("purchase_orders").select("id, po_no, status, supplier_id, organizations(name)").eq("so_id", id).maybeSingle(),
  ]);
  const { data: ships } = po
    ? await sb.from("shipments").select("id, do_no, courier_name, tracking_no, shipped_at, status, received_at, received_on_behalf, receipt_evidence, shipment_lines(id, qty, qty_ok, qty_damaged, qty_missing, batches(batch_no, expiry_date), po_lines(skus(name)))").eq("po_id", po.id).order("shipped_at")
    : { data: null };
  const { data: invs } = ships?.length
    ? await sb.from("invoices").select("id, invoice_no, total, source_id").eq("source_table", "shipments").in("source_id", ships.map((x) => x.id))
    : { data: null };

  const atpFor = (sup: string, sku: string) => Number(atp?.find((a) => a.supplier_id === sup && a.sku_id === sku)?.qty_atp ?? 0);
  const fits = (sup: string) => lines.every((l) => atpFor(sup, l.sku_id) >= l.qty);
  const overLimit = so.order_type === "outright" && retailer.credit_limit != null && Number(exposure ?? 0) + total > Number(retailer.credit_limit);
  const selfPlaced = so.placed_by === s.userId;

  return (
    <>
      <PageTitle
        title={`Order ${so.so_no ?? "(draft)"}`}
        sub={<>{retailer.name} · {dateTime(so.submitted_at ?? so.created_at)} · <Badge v={so.order_type} /> · <Badge v={so.status} /> · placed by {(so.profiles as unknown as { full_name: string })?.full_name} ({so.placed_via === "portal" ? "portal" : "staff"})</>}
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Items" className="lg:col-span-2">
          <Table head={["Product", "Qty", "Price", "Amount", "Shipped", "OK", "Dmg/Miss"]}>
            {lines.map((l) => (
              <tr key={l.id}>
                <Td>{l.skus?.name}</Td><Td>{qty(l.qty)}</Td><Td>{rm(l.unit_price)}</Td><Td>{rm(l.qty * l.unit_price)}</Td>
                <Td>{qty(l.qty_shipped)}</Td><Td>{qty(l.qty_received_ok)}</Td>
                <Td className={l.qty_damaged + l.qty_missing > 0 ? "text-rose-700" : ""}>{qty(l.qty_damaged)} / {qty(l.qty_missing)}</Td>
              </tr>
            ))}
            <tr><Td /><Td /><Td className="font-medium">Total</Td><Td className="font-medium">{rm(total)}</Td><Td /><Td /><Td /></tr>
          </Table>
        </Card>
        <Card title="Retailer">
          <div className="space-y-1 text-sm">
            <div className="font-medium">{retailer.name} ({retailer.code})</div>
            <div>Credit limit: {retailer.credit_limit == null ? "none" : rm(retailer.credit_limit)}</div>
            <div>Current exposure: {rm(exposure as number)}</div>
            <div className="pt-2 text-stone-500">Ship to: {so.ship_to_name}, {so.ship_to_address} {so.ship_to_phone}</div>
            {so.retailer_notes && <div className="text-stone-500">Note: {so.retailer_notes}</div>}
            {so.reject_reason && <div className="text-rose-700">Rejected: {so.reject_reason}</div>}
          </div>
        </Card>
      </div>

      {so.status === "submitted" && can.approveOrders(s) && (
        <Card title="Approve" className="mt-4">
          {selfPlaced && <div className="mb-3"><Note>You keyed in this order, so another staff member must approve it.</Note></div>}
          <form action={approveOrder} className="space-y-3">
            <input type="hidden" name="so_id" value={so.id} />
            <Table head={["Supplier", ...lines.map((l) => l.skus?.sku_code ?? ""), ""]}>
              {suppliers?.map((sup) => (
                <tr key={sup.id}>
                  <Td><label className="flex items-center gap-2"><input type="radio" name="supplier_id" value={sup.id} defaultChecked={fits(sup.id)} required />{sup.name}</label></Td>
                  {lines.map((l) => (
                    <Td key={l.id} className={atpFor(sup.id, l.sku_id) >= l.qty ? "text-emerald-700" : "text-rose-700"}>{qty(atpFor(sup.id, l.sku_id))}</Td>
                  ))}
                  <Td>{fits(sup.id) ? <Badge v="matched" /> : <span className="text-xs text-rose-700">short</span>}</Td>
                </tr>
              ))}
            </Table>
            <p className="text-xs text-stone-500">Numbers are each supplier&apos;s free stock (on hand less already promised).</p>
            {overLimit && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                Exposure {rm(exposure as number)} + this order {rm(total)} is over the credit limit.
                {s.role === "owner" ? (
                  <label className="mt-2 flex items-center gap-2"><input type="checkbox" name="credit_override" /> Owner override: approve anyway</label>
                ) : " Only the owner can override."}
              </div>
            )}
            <Button>Approve and send PO</Button>
          </form>
          <form action={rejectOrder} className="mt-4 flex flex-wrap items-end gap-2 border-t border-stone-100 pt-4">
            <input type="hidden" name="so_id" value={so.id} />
            <div className="min-w-64 flex-1"><Field label="Reject with reason"><input name="reason" className={inputCls} placeholder="Shown to the retailer" /></Field></div>
            <Button variant="danger">Reject</Button>
          </form>
        </Card>
      )}

      {po && (
        <Card title={<>PO {po.po_no} → {(po.organizations as unknown as { name: string })?.name} · <Badge v={po.status} /></>} className="mt-4"
          action={<Link className="text-sm text-[var(--brand)]" href={`/doc/po/${po.id}`}>View PO</Link>}>
          {!ships?.length && <Note>Waiting for the supplier to ship.</Note>}
          <div className="space-y-4">
            {ships?.map((sh) => {
              type SL = { id: string; qty: number; qty_ok: number | null; qty_damaged: number | null; qty_missing: number | null; batches: { batch_no: string; expiry_date: string }; po_lines: { skus: { name: string } } };
              const sl = sh.shipment_lines as unknown as SL[];
              const inv = invs?.find((i) => i.source_id === sh.id);
              return (
                <div key={sh.id} className="rounded-lg border border-stone-200 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div>
                      <span className="font-medium">DO {sh.do_no}</span> · {sh.courier_name} <span className="font-mono">{sh.tracking_no}</span> · shipped {dateTime(sh.shipped_at)} · <Badge v={sh.status} />
                      {sh.received_at && <> · received {dateTime(sh.received_at)}{sh.received_on_behalf && " (on behalf)"}</>}
                      {sh.receipt_evidence && !sh.receipt_evidence.startsWith("note:") && <> · <Link className="text-[var(--brand)]" href={`/evidence?path=${encodeURIComponent(sh.receipt_evidence)}`}>evidence</Link></>}
                      {sh.receipt_evidence?.startsWith("note:") && <span className="text-stone-500"> · {sh.receipt_evidence}</span>}
                    </div>
                    <div className="flex gap-3">
                      <Link className="text-[var(--brand)]" href={`/doc/do/${sh.id}`}>DO</Link>
                      {inv && <Link className="text-[var(--brand)]" href={`/doc/inv/${inv.id}`}>Invoice {inv.invoice_no}</Link>}
                    </div>
                  </div>
                  {sh.status === "in_transit" && can.approveOrders(s) ? (
                    <form action={confirmOnBehalf} className="space-y-3">
                      <input type="hidden" name="shipment_id" value={sh.id} />
                      <input type="hidden" name="so_id" value={so.id} />
                      <Table head={["Product", "Batch", "Shipped", "OK", "Damaged"]}>
                        {sl.map((l) => (
                          <tr key={l.id}>
                            <Td>{l.po_lines.skus.name}</Td><Td>{l.batches.batch_no}<div className="text-xs text-stone-500">exp {date(l.batches.expiry_date)}</div></Td><Td>{qty(l.qty)}</Td>
                            <Td><input type="hidden" name="line_id" value={l.id} /><input name={`ok_${l.id}`} type="number" min={0} defaultValue={l.qty} className={`${inputCls} w-24`} /></Td>
                            <Td><input name={`dmg_${l.id}`} type="number" min={0} defaultValue={0} className={`${inputCls} w-24`} /></Td>
                          </tr>
                        ))}
                      </Table>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Evidence file (courier POD / retailer WhatsApp screenshot)"><input name="evidence" type="file" accept="image/*,application/pdf" className="text-sm" /></Field>
                        <Field label="or describe the evidence"><input name="evidence_note" className={inputCls} placeholder="e.g. J&T POD signed 29/11 by En. Ali" /></Field>
                      </div>
                      <Button variant="ghost">Confirm receipt on retailer&apos;s behalf</Button>
                    </form>
                  ) : (
                    <Table head={["Product", "Batch", "Shipped", "OK", "Damaged", "Missing"]}>
                      {sl.map((l) => (
                        <tr key={l.id}><Td>{l.po_lines.skus.name}</Td><Td>{l.batches.batch_no}</Td><Td>{qty(l.qty)}</Td><Td>{qty(l.qty_ok)}</Td><Td>{qty(l.qty_damaged)}</Td><Td>{qty(l.qty_missing)}</Td></tr>
                      ))}
                    </Table>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </>
  );
}

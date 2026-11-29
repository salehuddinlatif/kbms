import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Button, Card, Field, inputCls, Note, PageTitle, Table, Td } from "@/components/ui";
import { date, dateTime, qty, rm } from "@/lib/format";
import { confirmReceipt, submitDraft } from "../../actions";

type Line = { id: string; line_no: number; qty: number; unit_price: number; qty_shipped: number; qty_received_ok: number; qty_damaged: number; qty_missing: number; skus: { name: string; sku_code: string } | null };

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession("c");
  const sb = await supabaseServer();
  const { data: so } = await sb
    .from("sales_orders")
    .select("id, so_no, order_type, status, created_at, retailer_notes, reject_reason, ship_to_name, ship_to_address, so_lines(id, line_no, qty, unit_price, qty_shipped, qty_received_ok, qty_damaged, qty_missing, skus(name, sku_code))")
    .eq("id", id)
    .maybeSingle();
  if (!so) notFound();
  const lines = (so.so_lines as unknown as Line[]).sort((a, b) => a.line_no - b.line_no);
  const { data: ships } = await sb.from("v_my_shipments").select("*").eq("so_id", id).order("shipped_at");
  const shipIds = (ships ?? []).map((x) => x.shipment_id);
  const { data: shipLines } = shipIds.length
    ? await sb.from("v_my_shipment_lines").select("*").in("shipment_id", shipIds)
    : { data: [] as Record<string, never>[] };
  const { data: invs } = shipIds.length
    ? await sb.from("invoices").select("id, invoice_no, total, source_id").eq("source_table", "shipments").in("source_id", shipIds)
    : { data: [] as { id: string; invoice_no: string; total: number; source_id: string }[] };
  const total = lines.reduce((a, l) => a + l.qty * (l.unit_price ?? 0), 0);

  return (
    <>
      <PageTitle
        title={`Order ${so.so_no ?? "(draft)"}`}
        sub={<>{date(so.created_at)} · <Badge v={so.order_type} /> · <Badge v={so.status} /></>}
      />
      {so.status === "rejected" && <div className="mb-4"><Note>Not approved: {so.reject_reason}</Note></div>}
      {so.status === "draft" && (
        <form action={submitDraft} className="mb-4">
          <input type="hidden" name="so_id" value={so.id} />
          <Button>Submit this order</Button>
        </form>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Items" className="lg:col-span-2">
          <Table head={["Product", "Ordered", "Price", "Shipped", "Received", "Amount"]}>
            {lines.map((l) => (
              <tr key={l.id}>
                <Td>{l.skus?.name}<div className="text-xs text-stone-500">{l.skus?.sku_code}</div></Td>
                <Td>{qty(l.qty)}</Td>
                <Td>{rm(l.unit_price)}</Td>
                <Td>{qty(l.qty_shipped)}</Td>
                <Td>
                  {qty(l.qty_received_ok)}
                  {(l.qty_damaged > 0 || l.qty_missing > 0) && (
                    <div className="text-xs text-rose-700">{l.qty_damaged > 0 && `${qty(l.qty_damaged)} damaged `}{l.qty_missing > 0 && `${qty(l.qty_missing)} missing`}</div>
                  )}
                </Td>
                <Td>{rm(l.qty * (l.unit_price ?? 0))}</Td>
              </tr>
            ))}
            <tr><Td /><Td /><Td /><Td /><Td className="font-medium">Total</Td><Td className="font-medium">{rm(total)}</Td></tr>
          </Table>
        </Card>
        <Card title="Deliver to">
          <div className="text-sm">
            <div className="font-medium">{so.ship_to_name}</div>
            <div className="whitespace-pre-line text-stone-600">{so.ship_to_address}</div>
            {so.retailer_notes && <div className="mt-3 text-stone-500">Note: {so.retailer_notes}</div>}
          </div>
        </Card>
      </div>

      <h2 className="mb-3 mt-6 text-base font-semibold">Deliveries</h2>
      {!ships?.length && <Note>No delivery yet. You will see the courier tracking number here once your order is shipped.</Note>}
      <div className="space-y-4">
        {ships?.map((sh) => {
          const sl = (shipLines ?? []).filter((x) => x.shipment_id === sh.shipment_id);
          const inv = invs?.find((i) => i.source_id === sh.shipment_id);
          return (
            <Card
              key={sh.shipment_id}
              title={<>DO {sh.do_no} · {sh.courier_name} <span className="font-mono">{sh.tracking_no}</span></>}
              action={<Link href={`/doc/do/${sh.shipment_id}`} className="text-sm text-[var(--brand)]">View DO</Link>}
            >
              <p className="mb-3 text-sm text-stone-500">
                Shipped {dateTime(sh.shipped_at)} · <Badge v={sh.status} />
                {sh.received_at && <> · received {dateTime(sh.received_at)}</>}
                {inv && <> · <Link className="text-[var(--brand)]" href={`/doc/inv/${inv.id}`}>Invoice {inv.invoice_no}</Link></>}
              </p>
              {sh.status === "in_transit" ? (
                <form action={confirmReceipt} className="space-y-3">
                  <input type="hidden" name="shipment_id" value={sh.shipment_id} />
                  <input type="hidden" name="so_id" value={so.id} />
                  <Table head={["Product", "Batch / expiry", "Shipped", "Received OK", "Damaged"]}>
                    {sl.map((l) => (
                      <tr key={l.shipment_line_id}>
                        <Td>{l.sku_name}</Td>
                        <Td>{l.batch_no}<div className="text-xs text-stone-500">exp {date(l.expiry_date)}</div></Td>
                        <Td>{qty(l.qty_shipped)}</Td>
                        <Td>
                          <input type="hidden" name="line_id" value={l.shipment_line_id} />
                          <input name={`ok_${l.shipment_line_id}`} type="number" min={0} max={l.qty_shipped} defaultValue={l.qty_shipped} className={`${inputCls} w-24`} />
                        </Td>
                        <Td><input name={`dmg_${l.shipment_line_id}`} type="number" min={0} defaultValue={0} className={`${inputCls} w-24`} /></Td>
                      </tr>
                    ))}
                  </Table>
                  <Note>Anything not counted as OK or damaged is recorded as missing.</Note>
                  <Field label="Photo of the parcel / items (recommended if anything is damaged or missing)">
                    <input name="photo" type="file" accept="image/*,application/pdf" className="text-sm" />
                  </Field>
                  <Button>Confirm received</Button>
                </form>
              ) : (
                <Table head={["Product", "Batch", "Shipped", "OK", "Damaged", "Missing"]}>
                  {sl.map((l) => (
                    <tr key={l.shipment_line_id}>
                      <Td>{l.sku_name}</Td><Td>{l.batch_no}</Td><Td>{qty(l.qty_shipped)}</Td>
                      <Td>{qty(l.qty_ok)}</Td><Td>{qty(l.qty_damaged)}</Td><Td>{qty(l.qty_missing)}</Td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}

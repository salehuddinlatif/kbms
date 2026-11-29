import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Button, Card, Field, inputCls, Note, PageTitle, Table, Td } from "@/components/ui";
import { date, dateTime, qty } from "@/lib/format";
import { acknowledgePo, ship } from "../../actions";

type PoLine = { id: string; line_no: number; sku_id: string; qty_ordered: number; qty_shipped: number; qty_accepted: number; qty_damaged: number; qty_missing: number; skus: { name: string; sku_code: string } | null };

export default async function SupplierPo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession("b");
  const sb = await supabaseServer();
  const { data: po } = await sb
    .from("purchase_orders")
    .select("id, po_no, status, issued_at, acknowledged_at, ship_to_name, ship_to_phone, ship_to_address, po_lines(id, line_no, sku_id, qty_ordered, qty_shipped, qty_accepted, qty_damaged, qty_missing, skus(name, sku_code))")
    .eq("id", id)
    .maybeSingle();
  if (!po) notFound();
  const lines = (po.po_lines as unknown as PoLine[]).sort((a, b) => a.line_no - b.line_no);
  const skuIds = lines.map((l) => l.sku_id);
  const [{ data: batches }, { data: bal }, { data: ships }] = await Promise.all([
    sb.from("batches").select("id, sku_id, batch_no, expiry_date, recalled").in("sku_id", skuIds).order("expiry_date"),
    sb.from("stock_balances").select("batch_id, qty").eq("stock_status", "available").eq("owner", "supplier"),
    sb.from("shipments").select("id, do_no, courier_name, tracking_no, shipped_at, status, received_at").eq("po_id", id).order("shipped_at"),
  ]);
  const avail = (bid: string) => Number(bal?.find((b) => b.batch_id === bid)?.qty ?? 0);
  const today = new Date().toISOString().slice(0, 10);
  const canShip = ["issued", "acknowledged", "partially_shipped", "partially_received"].includes(po.status);

  return (
    <>
      <PageTitle title={`PO ${po.po_no}`} sub={<>Issued {dateTime(po.issued_at)} · <Badge v={po.status} /></>}
        action={<Link href={`/doc/po/${po.id}`} className="text-sm text-[var(--brand)]">View PO</Link>} />
      {po.status === "issued" && (
        <form action={acknowledgePo} className="mb-4">
          <input type="hidden" name="po_id" value={po.id} />
          <Button variant="ghost">Acknowledge order</Button>
        </form>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Ship to" className="lg:order-2">
          <div className="text-sm">
            <div className="font-medium">{po.ship_to_name}</div>
            <div>{po.ship_to_phone}</div>
            <div className="whitespace-pre-line text-stone-600">{po.ship_to_address}</div>
          </div>
          <div className="mt-3"><Note>Use the brand&apos;s sender name. Do not include your own company details in the parcel.</Note></div>
        </Card>
        <Card title={canShip ? "Ship now" : "Items"} className="lg:col-span-2">
          <form action={ship} className="space-y-3">
            <input type="hidden" name="po_id" value={po.id} />
            <input type="hidden" name="request_id" value={crypto.randomUUID()} />
            <Table head={["Product", "Ordered", "Shipped", "Batch", "Ship qty"]}>
              {lines.map((l) => {
                const remaining = l.qty_ordered - l.qty_shipped;
                const opts = (batches ?? []).filter((b) => b.sku_id === l.sku_id && !b.recalled && b.expiry_date > today && avail(b.id) > 0);
                return (
                  <tr key={l.id}>
                    <Td>{l.skus?.name}<div className="text-xs text-stone-500">{l.skus?.sku_code}</div></Td>
                    <Td>{qty(l.qty_ordered)}</Td>
                    <Td>{qty(l.qty_shipped)}</Td>
                    <Td>
                      {canShip && remaining > 0 ? (
                        <select name={`batch_${l.id}`} className={inputCls} defaultValue={opts[0]?.id ?? ""}>
                          {!opts.length && <option value="">No stock</option>}
                          {opts.map((b) => <option key={b.id} value={b.id}>{b.batch_no} · exp {date(b.expiry_date)} · {qty(avail(b.id))}</option>)}
                        </select>
                      ) : <span className="text-stone-400">—</span>}
                    </Td>
                    <Td>
                      {canShip && remaining > 0 ? (
                        <>
                          <input type="hidden" name="line_id" value={l.id} />
                          <input name={`qty_${l.id}`} type="number" min={0} max={remaining} defaultValue={remaining} className={`${inputCls} w-24`} />
                        </>
                      ) : <span className="text-stone-400">done</span>}
                    </Td>
                  </tr>
                );
              })}
            </Table>
            {canShip && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Courier"><input name="courier" required placeholder="J&T, PosLaju, NinjaVan…" className={inputCls} /></Field>
                  <Field label="Tracking number"><input name="tracking" required className={inputCls} /></Field>
                </div>
                <Note>Shipping from two batches for one product? Ship one batch, then record the second as another shipment.</Note>
                <Button>Record shipment</Button>
              </>
            )}
          </form>
        </Card>
      </div>
      <h2 className="mb-3 mt-6 text-base font-semibold">Shipments</h2>
      <Card>
        <Table head={["DO", "Courier", "Tracking", "Shipped", "Status", ""]} empty={!ships?.length}>
          {ships?.map((s) => (
            <tr key={s.id}>
              <Td className="font-medium">{s.do_no}</Td><Td>{s.courier_name}</Td><Td className="font-mono text-xs">{s.tracking_no}</Td>
              <Td>{dateTime(s.shipped_at)}</Td><Td><Badge v={s.status} /></Td>
              <Td><Link className="text-[var(--brand)]" href={`/doc/do/${s.id}`}>Print DO</Link></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

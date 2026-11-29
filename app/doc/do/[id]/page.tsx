import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { getSession } from "@/lib/session";
import { DocPage, DocTable } from "@/components/doc";
import { date, dateTime, qty } from "@/lib/format";

export default async function DeliveryOrder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (!s) notFound();
  const sb = await supabaseServer();
  let head: { do_no: string; so_no: string; courier: string; tracking: string; shipped_at: string; to_name: string; to_addr: string; to_phone: string | null } | null = null;
  let lines: { name: string; code: string; batch: string; exp: string; qty: number }[] = [];

  if (s.orgType === "retailer") {
    const { data: sh } = await sb.from("v_my_shipments").select("*").eq("shipment_id", id).maybeSingle();
    if (!sh) notFound();
    const { data: so } = await sb.from("sales_orders").select("ship_to_name, ship_to_address, ship_to_phone").eq("id", sh.so_id).single();
    const { data: ls } = await sb.from("v_my_shipment_lines").select("*").eq("shipment_id", id);
    head = { do_no: sh.do_no, so_no: sh.so_no, courier: sh.courier_name, tracking: sh.tracking_no, shipped_at: sh.shipped_at, to_name: so?.ship_to_name, to_addr: so?.ship_to_address, to_phone: so?.ship_to_phone };
    lines = (ls ?? []).map((l) => ({ name: l.sku_name, code: l.sku_code, batch: l.batch_no, exp: l.expiry_date, qty: l.qty_shipped }));
  } else {
    const { data: sh } = await sb
      .from("shipments")
      .select("do_no, courier_name, tracking_no, shipped_at, purchase_orders(ship_to_name, ship_to_address, ship_to_phone, so_id), shipment_lines(qty, batches(batch_no, expiry_date), po_lines(skus(name, sku_code)))")
      .eq("id", id)
      .maybeSingle();
    if (!sh) notFound();
    const po = sh.purchase_orders as unknown as { ship_to_name: string; ship_to_address: string; ship_to_phone: string | null; so_id: string };
    // Retailer's order number: staff can read it; suppliers cannot (and don't need it)
    const { data: so } = await sb.from("sales_orders").select("so_no").eq("id", po.so_id).maybeSingle();
    head = { do_no: sh.do_no, so_no: so?.so_no ?? "", courier: sh.courier_name, tracking: sh.tracking_no, shipped_at: sh.shipped_at, to_name: po.ship_to_name, to_addr: po.ship_to_address, to_phone: po.ship_to_phone };
    type L = { qty: number; batches: { batch_no: string; expiry_date: string }; po_lines: { skus: { name: string; sku_code: string } } };
    lines = (sh.shipment_lines as unknown as L[]).map((l) => ({ name: l.po_lines.skus.name, code: l.po_lines.skus.sku_code, batch: l.batches.batch_no, exp: l.batches.expiry_date, qty: l.qty }));
  }

  return (
    <DocPage
      title="Delivery Order"
      number={head.do_no}
      to={<><div className="text-stone-500">Deliver to</div><div className="font-medium">{head.to_name}</div><div className="whitespace-pre-line">{head.to_addr}</div><div>{head.to_phone}</div></>}
      meta={[["Date", dateTime(head.shipped_at)], ...(head.so_no ? [["Your order", head.so_no] as [string, string]] : []), ["Courier", head.courier], ["Tracking", head.tracking]]}
      footer={<div className="grid grid-cols-2 gap-8 pt-10"><div className="border-t border-stone-400 pt-1">Received by (name, signature, date)</div><div className="border-t border-stone-400 pt-1">Remarks</div></div>}
    >
      <DocTable head={["#", "Product", "Batch", "Expiry", "Qty (packs)"]} rows={lines.map((l, i) => [i + 1, <>{l.name}<div className="text-xs text-stone-500">{l.code}</div></>, l.batch, date(l.exp), qty(l.qty)])} />
      <p className="mt-4 text-xs text-stone-500">Please check the parcel on arrival and confirm receipt in the retailer portal, noting any damaged or missing items.</p>
    </DocPage>
  );
}

import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { getSession } from "@/lib/session";
import { DocPage, DocTable } from "@/components/doc";
import { dateTime, qty, rm } from "@/lib/format";

export default async function PurchaseOrder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (!s || s.orgType === "retailer") notFound();
  const sb = await supabaseServer();
  const { data: po } = await sb
    .from("purchase_orders")
    .select("po_no, issued_at, supplier_id, ship_to_name, ship_to_phone, ship_to_address, organizations(name, address), po_lines(line_no, qty_ordered, unit_cost, skus(name, sku_code))")
    .eq("id", id)
    .maybeSingle();
  if (!po) notFound();
  type L = { line_no: number; qty_ordered: number; unit_cost: number; skus: { name: string; sku_code: string } };
  const lines = (po.po_lines as unknown as L[]).sort((a, b) => a.line_no - b.line_no);
  const sup = po.organizations as unknown as { name: string; address: string };
  const total = lines.reduce((a, l) => a + l.qty_ordered * l.unit_cost, 0);
  return (
    <DocPage
      title="Purchase Order"
      number={po.po_no}
      to={<><div className="text-stone-500">Supplier</div><div className="font-medium">{sup?.name}</div><div>{sup?.address}</div>
        <div className="mt-3 text-stone-500">Ship directly to</div><div className="font-medium">{po.ship_to_name}</div><div className="whitespace-pre-line">{po.ship_to_address}</div><div>{po.ship_to_phone}</div></>}
      meta={[["Issued", dateTime(po.issued_at)]]}
      footer="Ship by courier using the brand's sender name and packaging. Include the brand Delivery Order printed from the supplier portal. Do not include supplier details or prices in the parcel."
    >
      <DocTable head={["#", "Product", "Qty", "Unit cost", "Amount"]} rows={lines.map((l) => [l.line_no, <>{l.skus.name}<div className="text-xs text-stone-500">{l.skus.sku_code}</div></>, qty(l.qty_ordered), rm(l.unit_cost), rm(l.qty_ordered * l.unit_cost)])} />
      <div className="mt-4 text-right font-semibold">Total {rm(total)}</div>
    </DocPage>
  );
}

import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Card, PageTitle, Stat, Table, Td } from "@/components/ui";
import { dateTime, qty, rm } from "@/lib/format";

export default async function Overview() {
  const s = await requireSession("a");
  const sb = await supabaseServer();
  const [subm, transit, sell, pays, bal, exc, atp, recent, names, skuNames] = await Promise.all([
    sb.from("sales_orders").select("id", { count: "exact", head: true }).eq("status", "submitted"),
    sb.from("shipments").select("id", { count: "exact", head: true }).eq("status", "in_transit"),
    sb.from("sellout_reports").select("id", { count: "exact", head: true }).eq("status", "submitted"),
    sb.from("retailer_payments").select("id", { count: "exact", head: true }).eq("status", "submitted"),
    sb.from("v_invoice_balance").select("outstanding"),
    sb.from("shipment_lines").select("id, qty_damaged, qty_missing, shipments(do_no, received_at, purchase_orders(so_id, sales_orders(so_no)))").or("qty_damaged.gt.0,qty_missing.gt.0").limit(20),
    sb.from("v_supplier_atp").select("*").lt("qty_atp", 1),
    sb.from("sales_orders").select("id, so_no, status, order_type, created_at, organizations!sales_orders_retailer_id_fkey(name)").neq("status", "draft").order("created_at", { ascending: false }).limit(8),
    sb.from("organizations").select("id, name").eq("org_type", "supplier"),
    sb.from("skus").select("id, name"),
  ]);
  const nm = (id: string) => names.data?.find((x) => x.id === id)?.name ?? "—";
  const sk = (id: string) => skuNames.data?.find((x) => x.id === id)?.name ?? "—";
  const ar = (bal.data ?? []).reduce((a, b) => a + Number(b.outstanding), 0);
  type Exc = { id: string; qty_damaged: number; qty_missing: number; shipments: { do_no: string; received_at: string; purchase_orders: { so_id: string; sales_orders: { so_no: string } } } };
  return (
    <>
      <PageTitle title={`Hi, ${s.name.split(" ")[0]}`} sub="What needs attention today" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Orders to approve" value={subm.count ?? 0} href="/a/orders?status=submitted" />
        <Stat label="Parcels in transit" value={transit.count ?? 0} href="/a/orders?status=shipped" />
        <Stat label="Sales reports to verify" value={sell.count ?? 0} href="/a/billing" />
        <Stat label="Payments to verify" value={pays.count ?? 0} href="/a/billing" />
        <Stat label="Receivables" value={rm(ar)} href="/a/billing" />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Latest orders" action={<Link href="/a/orders" className="text-sm text-[var(--brand)]">All</Link>}>
          <Table head={["Order", "Retailer", "Type", "Status"]} empty={!recent.data?.length}>
            {recent.data?.map((o) => (
              <tr key={o.id}>
                <Td><Link className="font-medium text-[var(--brand)]" href={`/a/orders/${o.id}`}>{o.so_no}</Link><div className="text-xs text-stone-500">{dateTime(o.created_at)}</div></Td>
                <Td>{(o.organizations as unknown as { name: string })?.name}</Td>
                <Td><Badge v={o.order_type} /></Td>
                <Td><Badge v={o.status} /></Td>
              </tr>
            ))}
          </Table>
        </Card>
        <div className="space-y-4">
          <Card title="Delivery exceptions (damaged / missing)">
            <Table head={["Order", "DO", "Damaged", "Missing"]} empty={!exc.data?.length}>
              {(exc.data as unknown as Exc[] | null)?.map((e) => (
                <tr key={e.id}>
                  <Td><Link className="text-[var(--brand)]" href={`/a/orders/${e.shipments.purchase_orders.so_id}`}>{e.shipments.purchase_orders.sales_orders.so_no}</Link></Td>
                  <Td>{e.shipments.do_no}</Td><Td>{qty(e.qty_damaged)}</Td><Td>{qty(e.qty_missing)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Supplier stock running out">
            <Table head={["Supplier / product", "On hand", "Promised", "Free"]} empty={!atp.data?.length}>
              {atp.data?.map((a) => (
                <tr key={a.supplier_id + a.sku_id}>
                  <Td>{nm(a.supplier_id)}<div className="text-xs text-stone-500">{sk(a.sku_id)}</div></Td>
                  <Td>{qty(a.qty_on_hand)}</Td><Td>{qty(a.qty_committed)}</Td><Td className="text-rose-700">{qty(a.qty_atp)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      </div>
    </>
  );
}

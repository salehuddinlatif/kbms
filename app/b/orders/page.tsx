import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Card, PageTitle, Table, Td } from "@/components/ui";
import { dateTime, qty } from "@/lib/format";

export default async function SupplierOrders() {
  await requireSession("b");
  const sb = await supabaseServer();
  const { data } = await sb
    .from("purchase_orders")
    .select("id, po_no, status, issued_at, ship_to_name, ship_to_address, po_lines(qty_ordered, qty_shipped)")
    .order("issued_at", { ascending: false })
    .limit(200);
  const open = (data ?? []).filter((p) => ["issued", "acknowledged", "partially_shipped", "partially_received"].includes(p.status));
  const rest = (data ?? []).filter((p) => !open.includes(p));
  const row = (p: (typeof open)[number]) => {
    const rem = (p.po_lines as { qty_ordered: number; qty_shipped: number }[]).reduce((a, l) => a + l.qty_ordered - l.qty_shipped, 0);
    return (
      <tr key={p.id}>
        <Td><Link className="font-medium text-[var(--brand)]" href={`/b/orders/${p.id}`}>{p.po_no}</Link></Td>
        <Td>{dateTime(p.issued_at)}</Td>
        <Td>{p.ship_to_name}<div className="max-w-xs truncate text-xs text-stone-500">{p.ship_to_address}</div></Td>
        <Td>{qty(rem)}</Td>
        <Td><Badge v={p.status} /></Td>
      </tr>
    );
  };
  return (
    <>
      <PageTitle title="Orders to ship" sub="Ship using the brand's sender name and packaging. Put the printed DO in every parcel." />
      <Card title={`Open (${open.length})`}>
        <Table head={["PO", "Issued", "Ship to", "Packs left", "Status"]} empty={!open.length}>{open.map(row)}</Table>
      </Card>
      <Card title="Completed" className="mt-4">
        <Table head={["PO", "Issued", "Ship to", "Packs left", "Status"]} empty={!rest.length}>{rest.map(row)}</Table>
      </Card>
    </>
  );
}

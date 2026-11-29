import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Card, PageTitle, Table, Td } from "@/components/ui";
import { date, rm } from "@/lib/format";

export default async function MyOrders() {
  await requireSession("c");
  const sb = await supabaseServer();
  const { data } = await sb
    .from("sales_orders")
    .select("id, so_no, order_type, status, created_at, so_lines(qty, unit_price)")
    .order("created_at", { ascending: false })
    .limit(100);
  return (
    <>
      <PageTitle title="My orders" />
      <Card>
        <Table head={["Order", "Date", "Type", "Value", "Status"]} empty={!data?.length}>
          {data?.map((o) => (
            <tr key={o.id}>
              <Td><Link className="font-medium text-[var(--brand)]" href={`/c/orders/${o.id}`}>{o.so_no ?? "Draft"}</Link></Td>
              <Td>{date(o.created_at)}</Td>
              <Td><Badge v={o.order_type} /></Td>
              <Td>{rm(o.so_lines.reduce((a: number, l: { qty: number; unit_price: number }) => a + l.qty * (l.unit_price ?? 0), 0))}</Td>
              <Td><Badge v={o.status} /></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Card, LinkButton, PageTitle, Table, Td } from "@/components/ui";
import { dateTime, rm } from "@/lib/format";

const FILTERS = ["submitted", "approved", "shipped", "partially_received", "received", "rejected"];

export default async function Orders({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireSession("a");
  const { status } = await searchParams;
  const sb = await supabaseServer();
  let q = sb
    .from("sales_orders")
    .select("id, so_no, status, order_type, placed_via, created_at, organizations!sales_orders_retailer_id_fkey(name), so_lines(qty, unit_price)")
    .neq("status", "draft")
    .order("created_at", { ascending: false })
    .limit(200);
  if (status === "shipped") q = q.in("status", ["shipped", "partially_shipped"]);
  else if (status) q = q.eq("status", status);
  const { data } = await q;
  return (
    <>
      <PageTitle title="Orders" action={<LinkButton href="/a/orders/new">Key in order</LinkButton>} />
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <Link href="/a/orders" className={`rounded-full px-3 py-1 ${!status ? "bg-stone-800 text-white" : "bg-white border border-stone-200"}`}>All</Link>
        {FILTERS.map((f) => (
          <Link key={f} href={`/a/orders?status=${f}`} className={`rounded-full px-3 py-1 ${status === f ? "bg-stone-800 text-white" : "bg-white border border-stone-200"}`}>
            {f.replace("_", " ")}
          </Link>
        ))}
      </div>
      <Card>
        <Table head={["Order", "Retailer", "Type", "Value", "Via", "Status"]} empty={!data?.length}>
          {data?.map((o) => (
            <tr key={o.id}>
              <Td><Link className="font-medium text-[var(--brand)]" href={`/a/orders/${o.id}`}>{o.so_no}</Link><div className="text-xs text-stone-500">{dateTime(o.created_at)}</div></Td>
              <Td>{(o.organizations as unknown as { name: string })?.name}</Td>
              <Td><Badge v={o.order_type} /></Td>
              <Td>{rm((o.so_lines as { qty: number; unit_price: number }[]).reduce((a, l) => a + l.qty * l.unit_price, 0))}</Td>
              <Td className="text-xs text-stone-500">{o.placed_via === "portal" ? "Portal" : "Staff"}</Td>
              <Td><Badge v={o.status} /></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

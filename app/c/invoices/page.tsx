import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Card, PageTitle, Stat, Table, Td } from "@/components/ui";
import { date, rm } from "@/lib/format";

export default async function Invoices() {
  await requireSession("c");
  const sb = await supabaseServer();
  const [{ data: inv }, { data: bal }] = await Promise.all([
    sb.from("invoices").select("id, invoice_no, invoice_type, invoice_date, due_date, total, status").order("invoice_date", { ascending: false }),
    sb.from("v_invoice_balance").select("invoice_id, outstanding"),
  ]);
  const out = (id: string) => Number(bal?.find((b) => b.invoice_id === id)?.outstanding ?? 0);
  const totalOut = (inv ?? []).reduce((a, i) => a + out(i.id), 0);
  const today = new Date().toISOString().slice(0, 10);
  const overdue = (inv ?? []).filter((i) => out(i.id) > 0 && i.due_date && i.due_date < today).reduce((a, i) => a + out(i.id), 0);
  return (
    <>
      <PageTitle title="Invoices" />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:max-w-md">
        <Stat label="Outstanding" value={rm(totalOut)} href="/c/pay" />
        <Stat label="Overdue" value={rm(overdue)} />
      </div>
      <Card>
        <Table head={["Invoice", "Date", "Type", "Due", "Total", "Outstanding"]} empty={!inv?.length}>
          {inv?.map((i) => (
            <tr key={i.id}>
              <Td><Link className="font-medium text-[var(--brand)]" href={`/doc/inv/${i.id}`}>{i.invoice_no}</Link></Td>
              <Td>{date(i.invoice_date)}</Td>
              <Td><Badge v={i.invoice_type === "outright" ? "outright" : "consignment"} /></Td>
              <Td>{date(i.due_date)}</Td>
              <Td>{rm(i.total)}</Td>
              <Td className={out(i.id) > 0 ? "font-medium" : "text-stone-400"}>{out(i.id) > 0 ? rm(out(i.id)) : "Paid"}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

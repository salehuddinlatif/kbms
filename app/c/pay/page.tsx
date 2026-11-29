import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Button, Card, Field, inputCls, PageTitle, Table, Td } from "@/components/ui";
import { date, rm } from "@/lib/format";
import { submitPayment } from "../actions";

export default async function Pay() {
  await requireSession("c");
  const sb = await supabaseServer();
  const { data } = await sb.from("retailer_payments").select("id, amount, paid_on, reference, status, created_at").order("created_at", { ascending: false });
  return (
    <>
      <PageTitle title="Payments" sub="Paid by bank transfer or DuitNow? Upload the proof here." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Submit payment proof">
          <form action={submitPayment} className="space-y-3">
            <input type="hidden" name="request_id" value={crypto.randomUUID()} />
            <Field label="Amount paid (RM)"><input name="amount" type="number" step="0.01" min="0.01" required className={inputCls} /></Field>
            <Field label="Date paid"><input name="paid_on" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} className={inputCls} /></Field>
            <Field label="Bank reference (optional)"><input name="reference" className={inputCls} /></Field>
            <Field label="Proof (screenshot or PDF)"><input name="proof" type="file" required accept="image/*,application/pdf" className="text-sm" /></Field>
            <Button>Submit</Button>
          </form>
        </Card>
        <Card title="Submitted">
          <Table head={["Date", "Amount", "Reference", "Status"]} empty={!data?.length}>
            {data?.map((p) => (
              <tr key={p.id}><Td>{date(p.paid_on)}</Td><Td>{rm(p.amount)}</Td><Td>{p.reference ?? "—"}</Td><Td><Badge v={p.status} /></Td></tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}

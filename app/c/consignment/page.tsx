import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Button, Card, Field, inputCls, Note, PageTitle, Table, Td } from "@/components/ui";
import { date, qty } from "@/lib/format";
import { submitSellout } from "../actions";

export default async function Consignment() {
  await requireSession("c");
  const sb = await supabaseServer();
  const [{ data: bal }, { data: skus }, { data: reps }] = await Promise.all([
    sb.from("stock_balances").select("sku_id, qty, owner, stock_status").eq("owner", "brand").eq("stock_status", "available"),
    sb.from("skus").select("id, name, sku_code"),
    sb.from("sellout_reports").select("id, period_end, status, submitted_at, sellout_lines(sku_id, qty_sold)").order("submitted_at", { ascending: false }),
  ]);
  const bySku = new Map<string, number>();
  bal?.forEach((b) => bySku.set(b.sku_id, (bySku.get(b.sku_id) ?? 0) + Number(b.qty)));
  const rows = (skus ?? []).filter((k) => bySku.get(k.id));
  const pending = new Map<string, number>();
  reps?.filter((r) => r.status === "submitted").forEach((r) =>
    (r.sellout_lines as { sku_id: string; qty_sold: number }[]).forEach((l) => pending.set(l.sku_id, (pending.get(l.sku_id) ?? 0) + Number(l.qty_sold))),
  );
  return (
    <>
      <PageTitle title="Consignment" sub="Stock placed with you on consignment. Report what you have sold to be invoiced." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Report sales">
          <form action={submitSellout} className="space-y-3">
            <input type="hidden" name="request_id" value={crypto.randomUUID()} />
            <Table head={["Product", "On hand", "Pending report", "Sold"]} empty={!rows.length}>
              {rows.map((k) => (
                <tr key={k.id}>
                  <Td>{k.name}</Td>
                  <Td>{qty(bySku.get(k.id))}</Td>
                  <Td>{qty(pending.get(k.id) ?? 0)}</Td>
                  <Td><input name={`sold_${k.id}`} type="number" min={0} className={`${inputCls} w-24`} /></Td>
                </tr>
              ))}
            </Table>
            <Field label="Sales up to"><input name="period_end" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} className={inputCls} /></Field>
            <Note>We may verify with a stock count or visit before invoicing.</Note>
            <Button>Submit sales report</Button>
          </form>
        </Card>
        <Card title="Reports">
          <Table head={["Up to", "Packs", "Status"]} empty={!reps?.length}>
            {reps?.map((r) => (
              <tr key={r.id}>
                <Td>{date(r.period_end)}</Td>
                <Td>{qty((r.sellout_lines as { qty_sold: number }[]).reduce((a, l) => a + Number(l.qty_sold), 0))}</Td>
                <Td><Badge v={r.status} /></Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
